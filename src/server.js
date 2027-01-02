'use strict';
const http = require('node:http');
const { fromEnv } = require('./config');
const { State } = require('./state');
const { createClient, verifySignature } = require('./openwa');
const { handleEvent, intakeLead } = require('./handler');
const { maybeSendDigest } = require('./alerts');
const dealers = require('./dealers');
const boatlist = require('./boatlist');
const { maybeSendBoatList } = boatlist;
const { maybeSendDailyReport, sweepLeads, followUpLeads } = require('./report');
const { maybeSendShipments } = require('./shipments');
const { scanBacklog } = require('./backlog');
const { maybeSendStaffReports } = require('./staffreports');
const { maybeSendStaffUpdates } = require('./staffupdates');
const collections = require('./collections');
const { notifyStaff } = require('./notify');
const { scanPayments, maybeSendPaymentSummary } = require('./paymentlog');
const { retry } = require('./util');
const cloudCh = require('./cloud');
const { createHumanizer } = require('./humanize');
const { handleApp } = require('./app');
const directory = require('./directory');
const health = require('./health');
const { maybeWatchDaily, dailyJobs } = require('./watch');
const { createReader } = require('./llm');
const { maybeSendNews } = require('./news');

const MAX_BODY = 256 * 1024;
const MAX_LEAD_BODY = 32 * 1024;

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Build the request handler. Exported so tests can run it on a throwaway port. */
function createServer({ config, state, openwa, fetchImpl, log = console.log, cloud, giftingClient, gifting2Client, payClient, humanize, llm }) {
  const deps = { config, state, openwa, fetchImpl, log, llm: llm || null, cloud, giftingClient, gifting2Client, humanize: humanize !== undefined ? humanize : config.humanDelay ? createHumanizer() : null };

  return http.createServer(async (req, res) => {
    const send = (code, text) => {
      res.writeHead(code, { 'content-type': 'text/plain' });
      res.end(text);
    };

    if (req.method === 'GET' && req.url === '/healthz') return send(200, 'ok');

    // Team inbox web app
    if (req.url === '/app' || req.url.startsWith('/app/') || req.url.startsWith('/app?')) {
      if (await handleApp(req, res, { config, state, clients: { main: openwa, gifting: giftingClient, gifting2: gifting2Client, pay: payClient }, log })) return;
    }

    // Website enquiry form (server to server, e.g. a Netlify function). Off unless LEADS_SECRET is set.
    if (req.method === 'POST' && req.url === '/lead/website') {
      if (!config.leads || !config.leads.secret) return send(404, 'not found');
      let raw;
      try {
        raw = await readBody(req, MAX_LEAD_BODY);
      } catch (e) {
        return send(e.status || 400, 'bad request');
      }
      if (!verifySignature(raw, req.headers['x-lead-signature'], config.leads.secret)) return send(401, 'unauthorized');
      let input;
      try {
        input = JSON.parse(raw.toString('utf8'));
      } catch {
        return send(400, 'bad json');
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) return send(400, 'bad json');
      try {
        const out = await intakeLead(input, deps);
        res.writeHead(out.ok ? 200 : out.status || 400, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(out.ok ? { ok: true, ref: out.ref } : { ok: false, error: out.error }));
      } catch (e) {
        log(`[lead] error: ${e.message}`);
        return send(500, 'error');
      }
    }

    // Daily target numbers from the office job (server to server, signed). Off unless STAFF_UPDATE_SECRET is set.
    if (req.method === 'POST' && req.url === '/report/staff-updates') {
      if (!config.staffUpdates || !config.staffUpdates.secret) return send(404, 'not found');
      let raw;
      try {
        raw = await readBody(req, 200 * 1024);
      } catch (e) {
        return send(e.status || 400, 'bad request');
      }
      if (!verifySignature(raw, req.headers['x-update-signature'], config.staffUpdates.secret)) return send(401, 'unauthorized');
      let j;
      try {
        j = JSON.parse(raw.toString('utf8'));
      } catch {
        return send(400, 'bad json');
      }
      const shaped = (m) => m && typeof m.chat === 'string' && /@(c|g)\.us$/.test(m.chat) && typeof m.text === 'string' && m.text.length > 0;
      if (!j || !/^\d{4}-\d{2}-\d{2}$/.test(String(j.asOf || '')) || !Array.isArray(j.messages) || !j.messages.length || j.messages.length > 20 || !j.messages.every(shaped)) return send(400, 'bad update');
      // one number that is not on the allowed list must not stop everybody else's target: send the rest, and say who was left out
      const allow = config.staffUpdates.allow || [];
      const ok = j.messages.filter((m) => allow.includes(m.chat));
      const skipped = j.messages.filter((m) => !allow.includes(m.chat)).map((m) => String(m.key || 'someone').slice(0, 40));
      if (!ok.length) return send(400, 'bad update');
      const su = state.data.staffUpdate || (state.data.staffUpdate = { hash: null, asOf: null, date: null });
      // the office PC posts several times a day: a day that is done, or half sent, is never started again
      if (su.asOf === j.asOf || (su.progress && su.progress.asOf === j.asOf)) return send(200, 'ok');
      collections.learnBook(state, ok);
      su.pending = { asOf: j.asOf, skipped, messages: ok.map((m) => ({ key: String(m.key || '').slice(0, 40), chat: m.chat, session: m.session === 'pay' ? 'pay' : 'hub', text: m.text })) };
      state._save();
      return send(200, 'ok');
    }

    // Daily collection messages for the salespeople, posted by the office PC (signed). Sent from 10 AM, each to one person only.
    if (req.method === 'POST' && req.url === '/report/salesperson-messages') {
      if (!config.staffUpdates || !config.staffUpdates.secret) return send(404, 'not found');
      let raw;
      try {
        raw = await readBody(req, 300 * 1024);
      } catch (e) {
        return send(e.status || 400, 'bad request');
      }
      if (!verifySignature(raw, req.headers['x-update-signature'], config.staffUpdates.secret)) return send(401, 'unauthorized');
      let j;
      try {
        j = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
      } catch {
        return send(400, 'bad json');
      }
      const out = collections.accept(state, config, j);
      if (!out.ok) {
        log(`[collections] file refused: ${out.error}`);
        if (out.stale) notifyStaff(deps, 'The salesperson collection file was not from today, so nothing was sent. Please check the statements app refresh.').catch(() => {});
        return send(out.status, out.error);
      }
      return send(200, `ok ${out.count}${out.note ? ` (${out.note})` : ''}${out.missing.length ? ` skipped ${out.missing.length}` : ''}`);
    }

    // Signed calls from the office job (same secret as the daily target messages): directory of known parties, and send-now.
    if (req.method === 'POST' && (req.url === '/report/directory' || req.url === '/report/send-now' || req.url === '/report/boat-list' || req.url === '/report/dealer-broadcast' || req.url === '/report/dealer-status' || req.url === '/report/dealer-requeue' || req.url === '/report/jobs-status')) {
      if (!config.staffUpdates || !config.staffUpdates.secret) return send(404, 'not found');
      let raw;
      try {
        raw = await readBody(req, 600 * 1024);
      } catch (e) {
        return send(e.status || 400, 'bad request');
      }
      if (!verifySignature(raw, req.headers['x-update-signature'], config.staffUpdates.secret)) return send(401, 'unauthorized');
      let j;
      try {
        j = JSON.parse(raw.toString('utf8'));
      } catch {
        return send(400, 'bad json');
      }
      if (req.url === '/report/dealer-broadcast') {
        if (!j || !Array.isArray(j.dealers) || j.dealers.length > 400) return send(400, 'bad dealers');
        return send(200, `ok ${dealers.load(state, j.dealers)}`);
      }
      if (req.url === '/report/dealer-status') return send(200, JSON.stringify(dealers.status(state)));
      if (req.url === '/report/jobs-status') return send(200, JSON.stringify(dailyJobs(state)));
      if (req.url === '/report/dealer-requeue') return send(200, JSON.stringify({ requeued: dealers.requeueFailed(state), followUpsRepaired: dealers.repairFollowUps(state) }));
      if (req.url === '/report/boat-list') {
        if (!j || typeof j.text !== 'string' || j.text.length < 50 || j.text.length > 40000) return send(400, 'bad list');
        const n = boatlist.store(state, j.text);
        return send(200, `ok ${n}`);
      }
      if (req.url === '/report/directory') {
        if (!j || !Array.isArray(j.entries) || j.entries.length > 8000) return send(400, 'bad directory');
        const n = directory.load(state, j.entries);
        return send(200, `ok ${n}`);
      }
      const clientFor = { hub: openwa, pay: payClient, gifting: giftingClient, gifting2: gifting2Client };
      const okMsg = (m) => m && typeof m.chat === 'string' && /@(c|g)\.us$/.test(m.chat) && typeof m.text === 'string' && m.text.length > 0 && m.text.length <= 3800 && config.staffUpdates.allow && config.staffUpdates.allow.includes(m.chat) && clientFor[m.session || 'hub'];
      if (!j || !Array.isArray(j.messages) || !j.messages.length || j.messages.length > 10 || !j.messages.every(okMsg)) return send(400, 'bad messages');
      send(200, 'ok');
      (async () => {
        for (const m of j.messages) {
          try {
            await clientFor[m.session || 'hub'].sendText(m.chat, m.raw === true ? m.text : m.text.replace(/[–—]/g, ','));
          } catch (e) {
            log(`[send-now] failed: ${e.message}`);
          }
          await new Promise((r) => setTimeout(r, 4000));
        }
      })();
      return;
    }

    // WhatsApp Cloud API (second number). Meta checks the address once with a GET, then POSTs signed events.
    if (config.cloud && req.url.split('?')[0] === '/webhook/whatsapp-cloud') {
      if (req.method === 'GET') {
        const q = new URL(req.url, 'http://x').searchParams;
        if (q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === config.cloud.verifyToken) return send(200, q.get('hub.challenge') || '');
        return send(403, 'forbidden');
      }
      if (req.method !== 'POST') return send(404, 'not found');
      let rawC;
      try {
        rawC = await readBody(req, MAX_BODY);
      } catch (e) {
        return send(e.status || 400, 'bad request');
      }
      if (!cloudCh.verifyMetaSignature(rawC, req.headers['x-hub-signature-256'], config.cloud.appSecret)) return send(401, 'unauthorized');
      let bodyC;
      try {
        bodyC = JSON.parse(rawC.toString('utf8'));
      } catch {
        return send(400, 'bad json');
      }
      send(200, 'ok');
      const cloud = deps.cloud || cloudCh.createCloudClient({ ...config.cloud, fetchImpl });
      const cdeps = { ...deps, openwa: cloudCh.facade({ cloud, openwa, config }) };
      for (const ev of cloudCh.toEvents(bodyC)) {
        if (ev.cloudMessageId) cloud.markRead(ev.cloudMessageId);
        handleEvent(ev, cdeps).catch((e) => log(`[cloud] handler error: ${e.message}`));
      }
      return;
    }

    const isGifting = req.url === '/webhook/openwa-gifting' && config.gifting;
    const isGifting2 = req.url === '/webhook/openwa-gifting2' && config.gifting2;
    if (req.method !== 'POST' || (req.url !== '/webhook/openwa' && !isGifting && !isGifting2)) return send(404, 'not found');

    let raw;
    try {
      raw = await readBody(req, MAX_BODY);
    } catch (e) {
      return send(e.status || 400, 'bad request');
    }

    // Signature first: nothing is parsed or acted on unless it is genuinely from OpenWA.
    if (!verifySignature(raw, req.headers['x-openwa-signature'], config.webhookSecret)) {
      return send(401, 'unauthorized');
    }

    let payload;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return send(400, 'bad json');
    }

    // Answer OpenWA straight away (it retries on slow replies); work continues in the background.
    send(200, 'ok');
    if (isGifting) {
      // Customers are answered from the gifting number, alerts to our own staff keep coming from the main number.
      const gClient = giftingClient || createClient(config.gifting);
      const gdeps = { ...deps, channel: 'gifting', openwa: cloudCh.facade({ cloud: gClient, openwa, config }) };
      handleEvent(payload, gdeps).catch((e) => log(`[gifting] handler error: ${e.message}`));
      return;
    }
    if (isGifting2) {
      const g2 = gifting2Client || createClient(config.gifting2);
      const g2deps = { ...deps, channel: 'gifting', line: 'gifting2', openwa: cloudCh.facade({ cloud: g2, openwa, config }) };
      handleEvent(payload, g2deps).catch((e) => log(`[gifting2] handler error: ${e.message}`));
      return;
    }
    handleEvent(payload, deps).catch((e) => log(`[handler] error: ${e.message}`));
  });
}

if (require.main === module) {
  const config = fromEnv();
  const state = new State(config.statePath);
  const openwa = createClient(config.openwa);
  const log = console.log;
  const giftingForServer = config.gifting ? createClient(config.gifting) : null;
  const gifting2ForServer = config.gifting2 ? createClient(config.gifting2) : null;
  const payForServer = config.payOpenwa ? createClient(config.payOpenwa) : null;
  const humanize = config.humanDelay ? createHumanizer() : null; // one shared pacer, so no two chats get a reply in the same second
  const llm = config.nvidia ? createReader({ ...config.nvidia, log }) : null;
  log(`[hub] message reader ${config.nvidia ? `on (${config.nvidia.model})` : 'off (no NVIDIA_API_KEY)'}`);
  const server = createServer({ config, state, openwa, giftingClient: giftingForServer, gifting2Client: gifting2ForServer, payClient: payForServer, humanize, llm });
  server.listen(config.port, '0.0.0.0', () => log(`[hub] listening on ${config.port}`));

  // Check the Shopify credentials now, so a typo shows up in the logs at start, not on a customer's order.
  if (config.shopify && config.shopify.auth) {
    config.shopify.auth
      .getToken()
      .then(() => {
        const scope = config.shopify.auth.scope();
        log(`[hub] Shopify connected${scope ? `, access: ${scope}` : ''}`);
        if (scope && /write_/.test(scope)) log('[hub] WARNING: the Shopify app can WRITE. This hub only needs read_orders, remove the extra access.');
      })
      .catch((e) => log(`[hub] Shopify login failed: ${e.message}. Order tracking will hand over to a person.`));
  }

  // Tell OpenWA where to send messages. Failure is logged, never fatal (it can be set in the dashboard instead).
  if (config.hubWebhookUrl) {
    const events = config.staffReplyPauses ? ['message.received', 'message.sent'] : ['message.received'];
    retry(() => openwa.ensureWebhook({ url: config.hubWebhookUrl, secret: config.webhookSecret, events }), {
      tries: 20,
      delayMs: 15000,
      onRetry: (n, e) => log(`[hub] OpenWA not ready yet (${e.message}), trying again (${n}/19)`),
    })
      .then((r) => log(`[hub] webhook ${r.created ? 'registered' : 'already present'} in OpenWA`))
      .catch((e) => log(`[hub] could not register webhook automatically: ${e.message}`));
  }

  // The gifting number needs its own webhook, pointing at its own address so the hub knows which number a message came to.
  const giftingClient = giftingForServer;
  if (giftingClient && config.hubWebhookUrl) {
    const events = [...(config.staffReplyPauses ? ['message.received', 'message.sent'] : ['message.received']), 'message.ack']; // acks: which dealers read our message
    retry(() => giftingClient.ensureWebhook({ url: config.hubWebhookUrl.replace(/\/webhook\/openwa$/, '/webhook/openwa-gifting'), secret: config.webhookSecret, events }), {
      tries: 20,
      delayMs: 15000,
      onRetry: (n, e) => log(`[gifting] OpenWA not ready yet (${e.message}), trying again (${n}/19)`),
    })
      .then((r) => log(`[gifting] webhook ${r.created ? 'registered' : r.updated ? 'updated (read receipts added)' : 'already present'} in OpenWA`))
      .catch((e) => log(`[gifting] could not register webhook automatically: ${e.message}`));
  }

  // The second gifting number (giftingsolutions.in) gets its own webhook address too.
  if (gifting2ForServer && config.hubWebhookUrl) {
    const events = config.staffReplyPauses ? ['message.received', 'message.sent'] : ['message.received'];
    retry(() => gifting2ForServer.ensureWebhook({ url: config.hubWebhookUrl.replace(/\/webhook\/openwa$/, '/webhook/openwa-gifting2'), secret: config.webhookSecret, events }), {
      tries: 20,
      delayMs: 15000,
      onRetry: (n, e) => log(`[gifting2] OpenWA not ready yet (${e.message}), trying again (${n}/19)`),
    })
      .then((r) => log(`[gifting2] webhook ${r.created ? 'registered' : 'already present'} in OpenWA`))
      .catch((e) => log(`[gifting2] could not register webhook automatically: ${e.message}`));
  }

  // Once a minute: send the daily report when due, and make sure unanswered leads reach a person.
  const payClient = config.payOpenwa ? createClient(config.payOpenwa) : null;
  const deps = { config, state, openwa, payClient, log, humanize, giftingClient, gifting2Client: gifting2ForServer };
  const giftingDeps = giftingClient ? { ...deps, channel: 'gifting', openwa: cloudCh.facade({ cloud: giftingClient, openwa, config }) } : null;
  const tick = () => {
    health.checkHealth({ ...deps, payClient }).catch((e) => log(`[health] ${e.message}`));
    maybeWatchDaily(deps).catch((e) => log(`[watch] ${e.message}`));
    maybeSendDigest(deps).catch((e) => log(`[digest] ${e.message}`));
    maybeSendBoatList(deps).catch((e) => log(`[boatlist] ${e.message}`));
    dealers.maybeSendDealerBroadcast(deps).catch((e) => log(`[dealers] ${e.message}`));
    maybeSendDailyReport(deps).catch((e) => log(`[report] ${e.message}`));
    sweepLeads(deps).catch((e) => log(`[sweep] ${e.message}`));
    scanBacklog(deps).catch((e) => log(`[backlog] ${e.message}`));
    followUpLeads(deps).catch((e) => log(`[followup] ${e.message}`));
    maybeSendStaffReports(deps).catch((e) => log(`[staffreports] ${e.message}`));
    maybeSendShipments(deps).catch((e) => log(`[shipments] ${e.message}`));
    maybeSendStaffUpdates(deps).catch((e) => log(`[staffupdates] ${e.message}`));
    collections.maybeSendCollections(deps).catch((e) => log(`[collections] ${e.message}`));
    scanPayments(deps).catch((e) => log(`[paymentlog] ${e.message}`));
    maybeSendPaymentSummary(deps).catch((e) => log(`[paymentlog] ${e.message}`));
    maybeSendNews(deps).catch((e) => log(`[news] ${e.message}`));
  };
  setInterval(tick, 60 * 1000).unref();

  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
}

module.exports = { createServer };
