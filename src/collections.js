'use strict';
// Daily collection messages for the salespeople. The office PC (statements app) writes one personal message per
// salesperson, each with that person's private app link. A small script on that PC posts the file here (signed),
// and the hub sends each message to that one person, three times a day (10:00, 13:00 and 16:30 IST) so old parties
// get followed up properly. Every message ends with a short Hinglish nudge written by the hub.
//   * Stale data is never sent: the file's own date must be today, otherwise the owner is told instead.
//   * One message goes to one person only. A message holding two private links is refused, nothing goes to a group,
//     and only numbers on the existing STAFF_UPDATE_ALLOW list can ever be messaged.
//   * The text of a message is kept only until it is sent, never logged, and never shown to the owner.
const { notifyStaff } = require('./notify');
const { istDate, istHour } = require('./util');
const crypto = require('crypto');

// Send slots in IST minutes from midnight: 10:00, 13:00 and 16:30 (a little after the 09:30, 12:30 and 16:00 refreshes).
const SLOTS = [10 * 60, 13 * 60, 16 * 60 + 30];
const LAST_SEND_HOUR = 19;
const RETRY_GAP_MS = 20 * 60 * 1000;
const MAX_TRIES = 3;
const PAUSE_MS = 12000;
const MAX_TEXT = 3800;

const cleanText = (t) => String(t || '').replace(/[–—]/g, ',').trim().slice(0, MAX_TEXT);
const slot = (state) => (state.data.collections = state.data.collections || { pending: null, day: null, done: [], lastGenerated: null, sent: {} });

/** Minutes since midnight in IST. */
const istMinutes = (ms) => Math.floor(((ms + 330 * 60000) % 86400000) / 60000);
/** Index of the latest slot that has started, or -1 before the first one. */
const slotNow = (ms) => { const m = istMinutes(ms); let k = -1; SLOTS.forEach((t, i) => { if (m >= t) k = i; }); return k; };

/** Turn what the office wrote ("919876543210", "9876543210", "+91 98765 43210") into a WhatsApp chat id, or null. */
function chatFor(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `91${d}@c.us`;
  if (/^91[6-9]\d{9}$/.test(d)) return `${d}@c.us`;
  return null;
}

const STOP_TOKENS = new Set(['singh', 'kumar', 'sir', 'ji', 'ludhiana', 'bhai', 'the']);
const tokens = (t) => String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length >= 3 && !STOP_TOKENS.has(x));

/** Remember who is who from the daily target messages (their key names a person, their chat is that person's number). */
function learnBook(state, messages) {
  const book = state.data.staffBook || (state.data.staffBook = {});
  for (const m of messages || []) {
    const key = String((m && m.key) || '').toLowerCase().trim().slice(0, 40);
    if (key && m.chat && /@c\.us$/.test(m.chat)) book[key] = m.chat;
  }
}

/** The chat the hub already knows for a salesperson name, or null when unknown or ambiguous. */
function bookChat(state, name) {
  const book = (state.data && state.data.staffBook) || {};
  const want = tokens(name);
  const hit = new Set();
  for (const [key, chat] of Object.entries(book)) {
    const have = tokens(key);
    if (want.some((w) => have.some((h) => h === w || (w.length >= 4 && h.length >= 4 && (h.startsWith(w) || w.startsWith(h)))))) hit.add(chat);
  }
  return hit.size === 1 ? [...hit][0] : null;
}

const lakh = (n) => {
  const v = Number(n) || 0;
  if (v >= 100000) return `${(Math.round(v / 10000) / 10).toString().replace(/\.0$/, '')} lakh`;
  return `${Math.round(v / 1000)} hazaar`;
};
const pick = (arr, seed) => arr[parseInt(crypto.createHash('sha1').update(seed).digest('hex').slice(0, 6), 16) % arr.length];

/** A short Hinglish nudge for the end of the message. Different wording per slot, per person and per day. */
function nudgeFor(m, slotIdx, day) {
  const name = String((m && m.salesperson) || '').split(/[ (/]/)[0] || '';
  const seed = `${name}|${day}|${slotIdx}`;
  const over = Number(m && m.over30) || 0;
  const parties = Number(m && m.parties) || 0;
  const lines = [];
  const open = [
    ['Subah ki shuruaat purani payments se karo.', 'Aaj din ki shuruaat purani parties ko call karke karo.'],
    ['Dopahar tak jinko call kiya unse payment ki date le lo.', 'Lunch ke baad bhi follow-up chalte rehne chahiye.'],
    ['Shaam ho gayi, jinse abhi tak baat nahi hui unhe ek call zaroor kar do.', 'Din khatam hone se pehle pending parties ko ek baar aur try kar lo.'],
  ][slotIdx] || ['Purani parties ka follow-up karte raho.'];
  lines.push(pick(open, seed + 'a'));
  if (over > 0) lines.push(pick([
    `30 din se purane ${lakh(over)} rupaye abhi bhi baaki hain, inpe sabse pehle dhyan do.`,
    `Purane ${lakh(over)} rupaye ki payment atki hui hai, inhe pehle nikalo.`,
  ], seed + 'b'));
  else if (parties > 0) lines.push(`${parties} parties ka hisab check kar lo aur jinka baaki hai unhe yaad dila do.`);
  lines.push(pick([
    'Payment ka promise date likh ke rakho, aur agli baar usi date par phone karo.',
    'Jo party bol de ki kal dunga, usse kal subah phir yaad dilao.',
    'Sirf call nahi, payment screenshot ya UTR bhi maang lo.',
  ], seed + 'c'));
  lines.push(pick([
    'Incentive badhana hai to collection aur focus products dono pe dhyan do, aapka hi fayda hai.',
    'Collection time pe aayega to incentive bhi achha banega, thoda zor lagao.',
    'Target aur incentive dono ke liye aaj ka follow-up important hai.',
  ], seed + 'd'));
  return lines.join(' ');
}

/**
 * Take the posted file. Returns { ok, status, ... }. Nothing is sent here, the sender runs on the tick.
 * body: { generated: "YYYY-MM-DD HH:mm", messages: [{ salesperson, phone, message, ... }] }
 */
function accept(state, config, body, now = Date.now()) {
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(String((body && body.generated) || ''));
  if (!day || !Array.isArray(body.messages) || !body.messages.length || body.messages.length > 30) return { ok: false, status: 400, error: 'bad file' };
  const today = istDate(now);
  if (day[1] !== today) return { ok: false, status: 409, error: `the file is dated ${day[1]}, not today`, stale: true };
  const c = slot(state);
  if (c.day !== today) { c.day = today; c.done = []; c.sent = {}; }
  if (c.lastGenerated === String(body.generated) && c.done.length) return { ok: true, status: 200, note: 'this file was already sent', count: 0, missing: [] };
  const allow = (config.staffUpdates && config.staffUpdates.allow) || [];
  const items = [];
  const missing = [];
  const seen = new Set();
  for (const m of body.messages) {
    const name = String((m && m.salesperson) || '').trim().slice(0, 60);
    const text = cleanText(m && m.message);
    if (!name || !text) continue;
    if ((text.match(/#k=/g) || []).length > 1) { missing.push(`${name} (message holds more than one private link, not sent)`); continue; }
    const chat = chatFor(m.phone) || bookChat(state, name);
    if (!chat) { missing.push(`${name} (no number known yet)`); continue; }
    if (!allow.includes(chat)) { missing.push(`${name} (number is not on the allowed staff list)`); continue; }
    if (seen.has(chat)) { missing.push(`${name} (same number as another salesperson, not sent)`); continue; }
    seen.add(chat);
    items.push({ name, chat, text, nudge: { salesperson: name, over30: m.over30, parties: m.parties }, tries: 0, lastTry: 0 });
  }
  c.pending = { generated: String(body.generated), day: day[1], items, missing, told: false, slot: null };
  state._save();
  return { ok: true, status: 200, count: items.length, missing };
}

/** Every minute: from 10 AM IST send what is pending, once per person per day. */
async function maybeSendCollections(deps) {
  const { state } = deps;
  const c = state.data.collections;
  if (!c || !c.pending) return 0;
  const now = deps.now ? deps.now() : Date.now();
  const today = istDate(now);
  const p = c.pending;
  if (deps._collectionsBusy) return 0;
  if (p.day !== today) {
    c.pending = null; // never send yesterday's numbers
    state._save();
    if (c.day !== p.day || !c.done.length) await notifyStaff(deps, 'The salesperson collection messages were not sent because the file was not from today. Please check the statements app refresh.');
    return 0;
  }
  if (c.day !== today) { c.day = today; c.done = []; c.sent = {}; }
  const k = slotNow(now);
  if (k < 0 || istHour(now) >= LAST_SEND_HOUR) return 0;
  if (p.slot == null) {
    if (c.done.includes(k)) return 0; // this slot already went out, the next file waits for the next slot
    p.slot = k;
  }
  deps._collectionsBusy = true;
  const log = deps.log || (() => {});
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  try {
    let sent = 0;
    const todo = p.items.filter((i) => !i.done && i.tries < MAX_TRIES && now - i.lastTry >= (i.tries ? RETRY_GAP_MS : 0));
    for (let n = 0; n < todo.length; n++) {
      const it = todo[n];
      it.tries += 1;
      it.lastTry = now;
      try {
        const full = `${it.text}\n\n${cleanText(nudgeFor(it.nudge, p.slot, today))}`;
        state.rememberBotText(it.chat, full, now);
        const r = await deps.openwa.sendText(it.chat, full);
        if (r && r.messageId) state.rememberBotMessage(r.messageId);
        it.done = true;
        it.text = ''; // the private link is not kept once sent
        sent += 1;
        log(`[collections] sent to ${it.name}`);
      } catch (e) {
        log(`[collections] ${it.name} failed: ${e.message}`);
      }
      state._save();
      if (n < todo.length - 1) await sleep(deps.collectionPauseMs != null ? deps.collectionPauseMs : PAUSE_MS);
    }
    const waiting = p.items.filter((i) => !i.done && i.tries < MAX_TRIES);
    if (!waiting.length) {
      const ok = p.items.filter((i) => i.done);
      const failed = p.items.filter((i) => !i.done);
      c.done = [...new Set([...(c.done || []), p.slot])];
      c.lastGenerated = p.generated;
      c.sent = Object.fromEntries(ok.map((i) => [i.name, today]));
      c.pending = null;
      state._save();
      const label = ['10 AM', '1 PM', '4:30 PM'][p.slot] || '';
      const bits = [`Collection messages (${label} round) sent to ${ok.length} of ${ok.length + failed.length + p.missing.length} salespeople.`];
      if (failed.length) bits.push(`Could not send: ${failed.map((i) => i.name).join(', ')}.`);
      if (p.missing.length) bits.push(`Skipped: ${p.missing.join('; ')}.`);
      await notifyStaff(deps, bits.join(' '));
    }
    return sent;
  } finally {
    deps._collectionsBusy = false;
  }
}

module.exports = { accept, maybeSendCollections, chatFor, cleanText, learnBook, bookChat, nudgeFor, slotNow, SLOTS };
