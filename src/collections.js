'use strict';
// Daily collection messages for the salespeople. The office PC (statements app) writes one personal message per
// salesperson, each with that person's private app link. A small script on that PC posts the file here (signed),
// and the hub sends each message to that one person, once a day, from 10 AM IST.
//   * Stale data is never sent: the file's own date must be today, otherwise the owner is told instead.
//   * One message goes to one person only. A message holding two private links is refused, nothing goes to a group,
//     and only numbers on the existing STAFF_UPDATE_ALLOW list can ever be messaged.
//   * The text of a message is kept only until it is sent, never logged, and never shown to the owner.
const { notifyStaff } = require('./notify');
const { istDate, istHour } = require('./util');

const SEND_FROM_HOUR = 10;
const RETRY_GAP_MS = 20 * 60 * 1000;
const MAX_TRIES = 3;
const PAUSE_MS = 12000;
const MAX_TEXT = 3800;

const cleanText = (t) => String(t || '').replace(/[–—]/g, ',').trim().slice(0, MAX_TEXT);
const slot = (state) => (state.data.collections = state.data.collections || { pending: null, sentDay: null, sent: {} });

/** Turn what the office wrote ("919876543210", "9876543210", "+91 98765 43210") into a WhatsApp chat id, or null. */
function chatFor(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `91${d}@c.us`;
  if (/^91[6-9]\d{9}$/.test(d)) return `${d}@c.us`;
  return null;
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
  if (c.sentDay === today) return { ok: true, status: 200, note: 'already sent today', count: 0, missing: [] };
  const allow = (config.staffUpdates && config.staffUpdates.allow) || [];
  const items = [];
  const missing = [];
  const seen = new Set();
  for (const m of body.messages) {
    const name = String((m && m.salesperson) || '').trim().slice(0, 60);
    const text = cleanText(m && m.message);
    if (!name || !text) continue;
    if ((text.match(/#k=/g) || []).length > 1) { missing.push(`${name} (message holds more than one private link, not sent)`); continue; }
    const chat = chatFor(m.phone);
    if (!chat) { missing.push(`${name} (no phone number)`); continue; }
    if (!allow.includes(chat)) { missing.push(`${name} (number is not on the allowed staff list)`); continue; }
    if (seen.has(chat)) { missing.push(`${name} (same number as another salesperson, not sent)`); continue; }
    seen.add(chat);
    items.push({ name, chat, text, tries: 0, lastTry: 0 });
  }
  c.pending = { generated: String(body.generated), day: day[1], items, missing, told: false };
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
  if (istHour(now) < SEND_FROM_HOUR || deps._collectionsBusy) return 0;
  if (p.day !== today) {
    c.pending = null; // never send yesterday's numbers
    state._save();
    await notifyStaff(deps, 'The salesperson collection messages were not sent because the file was not from today. Please check the statements app refresh.');
    return 0;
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
        state.rememberBotText(it.chat, it.text, now);
        const r = await deps.openwa.sendText(it.chat, it.text);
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
      c.sentDay = today;
      c.sent = Object.fromEntries(ok.map((i) => [i.name, today]));
      c.pending = null;
      state._save();
      const bits = [`Collection messages sent to ${ok.length} of ${ok.length + failed.length + p.missing.length} salespeople.`];
      if (failed.length) bits.push(`Could not send: ${failed.map((i) => i.name).join(', ')}.`);
      if (p.missing.length) bits.push(`Skipped: ${p.missing.join('; ')}.`);
      await notifyStaff(deps, bits.join(' '));
    }
    return sent;
  } finally {
    deps._collectionsBusy = false;
  }
}

module.exports = { accept, maybeSendCollections, chatFor, cleanText };
