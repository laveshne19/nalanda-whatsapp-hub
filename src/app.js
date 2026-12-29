'use strict';

// Team inbox web app: lists the chats of the three WhatsApp numbers, shows a conversation and lets the team reply
// from their phone. Replies typed here are written by a person, so the bot steps back from that chat.
const crypto = require('node:crypto');
const sharp = require('sharp');
const { INDEX, MANIFEST, SW, ICON_SVG } = require('./app-ui');
const directory = require('./directory');
const { dailyJobs } = require('./watch');

const HOUR = 3600 * 1000;
const DAYS = 30;
const attempts = new Map();
const iconCache = new Map();
const contactCache = new Map(); // line|chat -> { number, push, mine, at }
const dpCache = new Map(); // line|chat -> { buf, type, at } or { none: true, at }
const CONTACT_TTL = 12 * HOUR;
const DP_TTL = 6 * HOUR;

const phoneLike = (s) => /^\+?[\d\s()-]{6,}$/.test(String(s || ''));
function prettyPhone(n) {
  const d = String(n || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  return d ? `+${d}` : '';
}
const inr = (n) => '\u20B9' + Math.round(n).toLocaleString('en-IN');

/** Real number, saved name and WhatsApp name of a chat. Remembered for 12 hours. */
async function resolveContact(client, line, chat) {
  const k = `${line}|${chat}`;
  const hit = contactCache.get(k);
  if (hit && Date.now() - hit.at < CONTACT_TTL) return hit;
  let info = { number: /@c\.us$/.test(chat) ? chat.split('@')[0] : '', push: '', mine: false, at: Date.now() };
  try {
    const c = client.contact ? await client.contact(chat) : null;
    if (c) info = { number: c.number || (c.id || '').split('@')[0] || info.number, push: c.pushName || '', mine: Boolean(c.isMyContact), at: Date.now() };
  } catch { /* keep what we know */ }
  contactCache.set(k, info);
  return info;
}

/** Everything the screen shows for one chat: best name, a short line under it, and whether we know them. */
function describe(state, chat, info) {
  const group = /@g\.us$/.test(chat.id);
  const dir = group ? null : directory.lookup(state, info.number || chat.id.split('@')[0]);
  const saved = chat.name && !phoneLike(chat.name) ? chat.name : '';
  let name;
  let sub;
  let tag;
  if (group) { name = saved || 'Group'; sub = 'Group'; tag = 'group'; }
  else if (dir) { name = dir.n; sub = [dir.c, dir.s ? `Sales: ${dir.s}` : ''].filter(Boolean).join(' \u00B7 '); tag = 'customer'; }
  else if (saved) { name = saved; sub = prettyPhone(info.number); tag = info.mine ? 'saved' : 'new'; }
  else if (info.push) { name = `~ ${info.push}`; sub = prettyPhone(info.number); tag = 'new'; }
  else { name = prettyPhone(info.number) || chat.name || chat.id; sub = ''; tag = 'new'; }
  return { name, sub, tag, phone: prettyPhone(info.number), push: info.push || '', due: dir && dir.b > 0 ? dir.b : 0, city: dir ? dir.c : '', sales: dir ? dir.s : '' };
}

/** Run jobs with a small crowd at a time, giving up on the slow ones after a while. */
async function limited(items, n, fn, budgetMs) {
  const until = Date.now() + budgetMs;
  let i = 0;
  const worker = async () => { while (i < items.length && Date.now() < until) { const it = items[i++]; await fn(it); } };
  await Promise.all(Array.from({ length: n }, worker));
}

function secretFor(config) {
  return crypto.createHash('sha256').update(`${config.app.code}|${config.webhookSecret || ''}|ne-app`).digest();
}
function sign(config, ts) {
  return crypto.createHmac('sha256', secretFor(config)).update(String(ts)).digest('hex');
}
function cookieOk(config, header) {
  const m = /(?:^|;\s*)ne_app=(\d+)\.([a-f0-9]{64})/.exec(header || '');
  if (!m) return false;
  const ts = Number(m[1]);
  if (Date.now() - ts > DAYS * 24 * HOUR || ts > Date.now() + 60000) return false;
  const want = Buffer.from(sign(config, ts));
  const got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
function codeOk(config, code) {
  const a = crypto.createHash('sha256').update(String(code || '')).digest();
  const b = crypto.createHash('sha256').update(config.app.code).digest();
  return crypto.timingSafeEqual(a, b);
}
function ipOf(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}
function tooMany(req) {
  const ip = ipOf(req);
  const now = Date.now();
  const a = attempts.get(ip) || { n: 0, t: now };
  if (now - a.t > 10 * 60000) { a.n = 0; a.t = now; }
  a.n += 1;
  attempts.set(ip, a);
  return a.n > 8;
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}
function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

/**
 * @param {{config:object, state:object, clients:{main:object, gifting?:object, pay?:object}, log?:Function}} ctx
 * @returns {Promise<boolean>} true when the request was handled
 */
async function handleApp(req, res, ctx) {
  const { config, state, clients } = ctx;
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (!(p === '/app' || p.startsWith('/app/'))) return false;
  if (!config.app) { res.writeHead(404); res.end('not found'); return true; }

  const send = (code, type, body, extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }); res.end(body); };
  const json = (code, obj, extra) => send(code, 'application/json', JSON.stringify(obj), extra);

  if (req.method === 'GET' && (p === '/app' || p === '/app/')) return send(200, 'text/html; charset=utf-8', INDEX, { 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" }), true;
  if (req.method === 'GET' && p === '/app/manifest.webmanifest') return send(200, 'application/manifest+json', MANIFEST, { 'cache-control': 'public, max-age=3600' }), true;
  if (req.method === 'GET' && p === '/app/sw.js') return send(200, 'application/javascript', SW, { 'service-worker-allowed': '/app' }), true;
  const icon = /^\/app\/icon-(192|512)\.png$/.exec(p);
  if (req.method === 'GET' && icon) {
    const size = Number(icon[1]);
    if (!iconCache.has(size)) iconCache.set(size, await sharp(Buffer.from(ICON_SVG(size))).png().toBuffer());
    return send(200, 'image/png', iconCache.get(size), { 'cache-control': 'public, max-age=86400' }), true;
  }

  if (req.method === 'POST' && p === '/app/api/login') {
    if (!sameOrigin(req)) return json(403, { ok: false, error: 'Not allowed' }), true;
    if (tooMany(req)) return json(429, { ok: false, error: 'Too many tries, please wait a few minutes' }), true;
    let body;
    try { body = await readJson(req); } catch { return json(400, { ok: false, error: 'Bad request' }), true; }
    if (!codeOk(config, body.code)) return json(401, { ok: false, error: 'Wrong code' }), true;
    const ts = Date.now();
    return json(200, { ok: true }, { 'set-cookie': `ne_app=${ts}.${sign(config, ts)}; Path=/app; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Strict` }), true;
  }

  if (!p.startsWith('/app/api/')) { res.writeHead(404); res.end('not found'); return true; }
  if (!cookieOk(config, req.headers.cookie)) return json(401, { ok: false, error: 'Please log in' }), true;

  const line = url.searchParams.get('line') || '';
  const clientFor = (l) => (l === 'main' ? clients.main : l === 'gifting' ? clients.gifting : l === 'gifting2' ? clients.gifting2 : l === 'pay' ? clients.pay : null);

  try {
    if (req.method === 'GET' && p === '/app/api/jobs') return json(200, { ok: true, jobs: dailyJobs(state) }), true;

    if (req.method === 'GET' && p === '/app/api/chats') {
      const c = clientFor(line);
      if (!c) return json(404, { ok: false, error: 'This number is not set up' }), true;
      const raw = (await c.listChats(80))
        .filter((x) => x && x.id && x.id !== '0@c.us' && !/status@/.test(x.id))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      const todo = raw.filter((x) => !/@g\.us$/.test(x.id) && !(contactCache.get(`${line}|${x.id}`) && Date.now() - contactCache.get(`${line}|${x.id}`).at < CONTACT_TTL));
      await limited(todo, 6, (x) => resolveContact(c, line, x.id), 2500);
      const chats = raw.map((x) => {
        const info = contactCache.get(`${line}|${x.id}`) || { number: /@c\.us$/.test(x.id) ? x.id.split('@')[0] : '', push: '', mine: false };
        const d = describe(state, x, info);
        return { id: x.id, name: d.name, sub: d.sub, tag: d.tag, phone: d.phone, due: d.due, dp: true, unread: Number(x.unreadCount) || 0, ts: x.timestamp || 0 };
      });
      return json(200, { ok: true, chats }), true;
    }
    if (req.method === 'GET' && p === '/app/api/messages') {
      const c = clientFor(line);
      const chat = url.searchParams.get('chat') || '';
      if (!c || !chat) return json(400, { ok: false, error: 'Missing chat' }), true;
      const msgs = (await c.history(chat, 60)).map((m) => ({ id: m.id, fromMe: Boolean(m.fromMe), type: m.type || 'chat', body: typeof m.body === 'string' && m.type !== 'image' ? m.body : (m.caption || (m.type === 'image' && typeof m.body === 'string' && m.body.length < 400 && !/^[A-Za-z0-9+/=]{200,}$/.test(m.body) ? m.body : '')), ts: m.timestamp || 0 }));
      const info = await resolveContact(c, line, chat);
      const d = describe(state, { id: chat, name: '' }, info);
      return json(200, { ok: true, messages: msgs, contact: { name: d.name, tag: d.tag, phone: d.phone, push: d.push, due: d.due, city: d.city, sales: d.sales } }), true;
    }
    if (req.method === 'GET' && p === '/app/api/dp') {
      const c = clientFor(line);
      const id = url.searchParams.get('id') || '';
      if (!c || !id || !c.profilePicture) { res.writeHead(404); res.end('none'); return true; }
      const k = `${line}|${id}`;
      let hit = dpCache.get(k);
      if (!hit || Date.now() - hit.at > (hit.none ? 30 * 60000 : DP_TTL)) {
        hit = { none: true, at: Date.now() };
        try {
          const picUrl = await c.profilePicture(id);
          if (picUrl && /^https:\/\/[a-z0-9.-]+\.whatsapp\.net\//i.test(picUrl)) {
            const r = await fetch(picUrl, { signal: AbortSignal.timeout(15000) });
            if (r.ok) hit = { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'image/jpeg', at: Date.now() };
          }
        } catch { /* no picture */ }
        dpCache.set(k, hit);
        if (dpCache.size > 600) dpCache.delete(dpCache.keys().next().value);
      }
      if (hit.none) { res.writeHead(404, { 'cache-control': 'private, max-age=600' }); res.end('none'); return true; }
      return send(200, hit.type, hit.buf, { 'cache-control': 'private, max-age=21600' }), true;
    }
    if (req.method === 'GET' && p === '/app/api/media') {
      const c = clientFor(line);
      const chat = url.searchParams.get('chat') || '';
      const id = url.searchParams.get('id') || '';
      if (!c || !chat || !id) { res.writeHead(400); res.end('bad request'); return true; }
      const buf = await c.media(chat, id);
      if (!buf) { res.writeHead(404); res.end('gone'); return true; }
      const type = buf[0] === 0x89 ? 'image/png' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : 'image/jpeg';
      return send(200, type, buf, { 'cache-control': 'private, max-age=3600' }), true;
    }
    if (req.method === 'POST' && p === '/app/api/send') {
      if (!sameOrigin(req)) return json(403, { ok: false, error: 'Not allowed' }), true;
      const body = await readJson(req);
      const c = clientFor(body.line);
      const text = String(body.text || '').trim().slice(0, 3500);
      if (!c || !body.chat || !text) return json(400, { ok: false, error: 'Nothing to send' }), true;
      await c.sendText(String(body.chat), text);
      // a person is writing in this chat now, so the bot stays out of it
      state.startHandoff(String(body.chat), config.limits.handoffHours * HOUR, Date.now());
      state.bump('app_replies', Date.now());
      return json(200, { ok: true }), true;
    }
  } catch (e) {
    (ctx.log || (() => {}))(`[app] ${req.method} ${p} failed: ${e.message}`);
    return json(502, { ok: false, error: 'WhatsApp did not answer, please try again' }), true;
  }
  res.writeHead(404); res.end('not found');
  return true;
}

module.exports = { handleApp, cookieOk, sign };
