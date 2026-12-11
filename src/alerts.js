'use strict';
// Which customer messages are worth a WhatsApp alert to the owner, and when they arrive.
//   * The main (Shopify) number: complaints, tracking, cancellations and small orders are handled by the bot and the
//     team inbox, and are NOT sent to the owner. Only bulk or wholesale needs are.
//   * The gifting numbers: sent when the query looks like a bulk need (10+ pieces, or bulk words, or quantity not known yet).
//   * Between 8 PM and 10 AM IST (off hours) nothing is sent one by one. Everything is kept and goes out together at 10 AM:
//     one compiled message for all numbers first, then the single alerts (so swipe-reply to a lead still works).
const { notifyStaff } = require('./notify');

const OFF_FROM = 20; // 8 PM IST
const OFF_TO = 10; // 10 AM IST
const BULK_MIN = 10;
const MAX_HELD = 200;
const MAX_SINGLES = 15;

const istHour = (now) => new Date(now + 330 * 60000).getUTCHours();
const istDay = (now) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const isOffHours = (now) => istHour(now) >= OFF_FROM || istHour(now) < OFF_TO;

const BULK_WORDS = /\b(moq|minimum order|min\.? ?order|bulk|wholesale|dealer(ship)?|distributor|reseller|corporate|gifting|thok|catalogue sent|10\+|25\+|\d{2,}\s*(pcs|pieces|units|nos))\b/i;
// things the bot handles and the inbox shows: never worth waking the owner for
const HANDLED = /\b(support or return|needs a person|invoice|tracking|order status|photo or file|customer says the brand|brand not known)\b/i;

function quantityIn(text) {
  const m = /quantity:\s*(\d[\d,]*)/i.exec(text) || /\b(\d[\d,]*)\s*(?:pcs|pieces|units|nos)\b/i.exec(text);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** 'send' | 'skip'. Pure, so it can be tested. */
function worth(deps, text, kind) {
  const t = `${kind || ''} ${text || ''}`;
  const qty = quantityIn(t);
  const bulky = BULK_WORDS.test(t) || (qty != null && qty >= BULK_MIN);
  if (deps.channel === 'gifting') return qty != null && qty < BULK_MIN && !BULK_WORDS.test(t) ? 'skip' : 'send';
  if (/cancellation/i.test(kind || '')) return 'send'; // the owner has to cancel it in Shopify
  if (HANDLED.test(kind || '') || /^\[(Support|Needs a person|Photo)/i.test(text || '')) return 'skip';
  return bulky ? 'send' : 'skip';
}

const lineName = (deps) => (deps.channel === 'gifting' ? (deps.line === 'gifting2' ? 'Gifting 2 (giftingsolutions.in, 91155 13336)' : 'Gifting 1 (corporategiftingindia.co, 91155 13366)') : deps.leadSource ? 'Website forms' : 'Main number (91151 13331)');

/**
 * Alert the owner about a customer, following the rules above. Returns 'sent' | 'held' | 'skipped'.
 * opts: { kind, force } force skips the bulk check (website leads are bulk by nature).
 */
async function alertStaff(deps, text, opts = {}) {
  const now = deps.now ? deps.now() : Date.now();
  if (!opts.force && worth(deps, text, opts.kind) === 'skip') {
    deps.state.bump('alert_skipped', now);
    return 'skipped';
  }
  if (isOffHours(now)) {
    const q = (deps.state.data.digest = deps.state.data.digest || []);
    q.push({ line: opts.line || lineName(deps), text, at: now });
    if (q.length > MAX_HELD) q.splice(0, q.length - MAX_HELD);
    deps.state._save();
    return 'held';
  }
  await notifyStaff(deps, text);
  return 'sent';
}

function oneLine(text) {
  return String(text || '').replace(/\s*\[Source:[^\]]*\]\s*$/, '').replace(/\s+/g, ' ').slice(0, 150);
}

function compile(queue) {
  const groups = new Map();
  for (const it of queue) {
    if (!groups.has(it.line)) groups.set(it.line, []);
    groups.get(it.line).push(it);
  }
  let n = 0;
  const out = [`Good morning. ${queue.length} lead${queue.length === 1 ? '' : 's'} came in between 8 PM and 10 AM:`];
  for (const [line, items] of groups) {
    out.push('', `${line}: ${items.length}`);
    for (const it of items) out.push(`${++n}. ${oneLine(it.text)}`);
  }
  out.push('', 'The full alert for each follows, you can swipe-reply to any of them.');
  return out.join('\n');
}

/** Called every minute: after 10 AM, send what was held overnight, once. */
async function maybeSendDigest(deps) {
  const now = deps.now ? deps.now() : Date.now();
  const q = deps.state.data.digest;
  if (!q || !q.length || isOffHours(now)) return false;
  deps.state.data.digest = []; // taken now, so a slow send is never doubled
  deps.state._save();
  const text = compile(q);
  const parts = [];
  let cur = '';
  for (const l of text.split('\n')) {
    if (cur && cur.length + l.length + 1 > 3000) { parts.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + l;
  }
  if (cur) parts.push(cur);
  for (const p of parts) await notifyStaff(deps, p);
  for (const it of q.slice(0, MAX_SINGLES)) {
    await notifyStaff(deps, it.text);
    await new Promise((r) => setTimeout(r, deps.digestPauseMs != null ? deps.digestPauseMs : 5000));
  }
  if (q.length > MAX_SINGLES) await notifyStaff(deps, `${q.length - MAX_SINGLES} more are in the team inbox.`);
  return true;
}

module.exports = { alertStaff, maybeSendDigest, worth, isOffHours, istDay, compile, quantityIn };
