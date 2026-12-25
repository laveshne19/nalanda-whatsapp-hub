'use strict';

// Tells the owner when a WhatsApp number drops off, so nobody finds out from an unanswered customer.
// Checks every few minutes, waits a short while so a quick reconnect stays quiet, then sends one message
// from a number that is still connected. Never more than one message per outage, plus a reminder every 3 hours.

const CHECK_EVERY = 2 * 60000;
const GRACE = 4 * 60000; // a number that is back within this time is not reported
const REMIND = 3 * 3600000;
const istHour = (now) => new Date(now + 330 * 60000).getUTCHours();
const quiet = (now) => istHour(now) >= 23 || istHour(now) < 7; // wait for the morning rather than wake anyone

const NAMES = {
  main: 'main number (Shopify)',
  gifting: 'corporate gifting number',
  gifting2: 'giftingsolutions.in number',
  pay: 'payment reminders number',
};

const istTime = (now) => new Date(now + 330 * 60000).toISOString().slice(11, 16);

function clientsOf(deps) {
  const c = { main: deps.openwa, gifting: deps.giftingClient, gifting2: deps.gifting2Client, pay: deps.payClient };
  return Object.entries(c).filter(([, v]) => v && typeof v.status === 'function');
}

async function checkHealth(deps, now = Date.now()) {
  const { state, config } = deps;
  const log = deps.log || (() => {});
  const h = (state.data.health = state.data.health || { at: 0, lines: {} });
  if (now - h.at < CHECK_EVERY) return 'skipped';
  h.at = now;

  const seen = {};
  for (const [key, client] of clientsOf(deps)) {
    try {
      seen[key] = await client.status();
    } catch (e) {
      // the whole server may be down: keep the old state, do not guess
      log(`[health] ${key}: ${e.message}`);
    }
  }
  if (!Object.keys(seen).length) { state._save(); return 'no_answer'; }

  const back = [];
  const down = [];
  for (const [key, status] of Object.entries(seen)) {
    const ln = (h.lines[key] = h.lines[key] || { status, since: now, alertedAt: 0 });
    if (status !== ln.status) {
      if (status === 'ready' && ln.alertedAt) back.push(key);
      ln.status = status;
      ln.since = now;
      if (status === 'ready') ln.alertedAt = 0;
    }
    if (status !== 'ready' && now - ln.since >= GRACE && (!ln.alertedAt || now - ln.alertedAt >= REMIND)) down.push(key);
  }

  const sender = clientsOf(deps).find(([key]) => seen[key] === 'ready');
  if (!config.staffChat || !sender || quiet(now) || (!down.length && !back.length)) { state._save(); return 'quiet'; }

  const lines = [];
  for (const key of down) {
    const ln = h.lines[key];
    lines.push(`${NAMES[key]} is disconnected since ${istTime(ln.since)}. It needs a fresh QR scan from the phone.`);
  }
  for (const key of back) lines.push(`${NAMES[key]} is back online.`);
  const text = `Heads up: ${lines.join(' ')}`;
  try {
    state.rememberBotText(config.staffChat, text, now);
    const r = await sender[1].sendText(config.staffChat, text);
    if (r && r.messageId) state.rememberBotMessage(r.messageId);
    for (const key of down) h.lines[key].alertedAt = now;
    for (const key of back) h.lines[key].alertedAt = 0;
    state._save();
    return 'sent';
  } catch (e) {
    log(`[health] could not send the alert: ${e.message}`);
    state._save();
    return 'send_failed';
  }
}

module.exports = { checkHealth, NAMES };
