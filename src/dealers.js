'use strict';
// Dealer broadcast. A list of dealers gets our boAt rate list from the gifting number (91155 13366), a few at a time:
// 3 or 4 dealers, then a pause of 10 to 20 minutes, only between 10:30 AM and 6:30 PM IST, never on Sunday.
// A dealer who answers YES (or asks for the list or rates) gets the full rate list as a PDF, once. STOP is honoured at once.
// Anything else a dealer writes is not answered by the bot, it goes to the owner in the combined message (or on its own if it is bulk).
const fs = require('node:fs');
const path = require('node:path');
const { notifyStaff } = require('./notify');
const { alertStaff, isBulky } = require('./alerts');

const PDF = { name: 'Market_Rate_Price_List_11_Dec_2026.pdf', path: path.join(__dirname, '..', 'assets', 'Market_Rate_Price_List_11_Dec_2026.pdf') };
const FROM_MIN = 10 * 60 + 30;
const TO_MIN = 18 * 60 + 30;
const LINE = 'Gifting 1 dealers';

const istParts = (now) => {
  const d = new Date(now + 330 * 60000);
  return { min: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay(), day: d.toISOString().slice(0, 10) };
};
const inWindow = (now) => {
  const p = istParts(now);
  return p.dow !== 0 && p.min >= FROM_MIN && p.min < TO_MIN;
};
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const chatOf = (phone) => `91${phone}@c.us`;

const GREETINGS = ['Namaste ji 🙏', 'Namaste sir 🙏', 'Hello ji, namaste 🙏'];

/** The message a dealer gets. All rates are per piece and include GST (11 Dec stock report). */
function messageFor(phone) {
  return [
    '*NALANDA ENTERPRISES, CHANDIGARH*',
    'Wholesale Rate List | Bulk Dealers Only',
    '',
    GREETINGS[hash(phone) % GREETINGS.length],
    '',
    'boAt, Mivi, Swiss Military, WIWU (Official Importer), Vaku, Xiaomi Power Banks, Fire TV Stick, Amazon Alexa, Fingerprint & Face ID Bags, OnePlus Accessories aur bahut kuch, sab ready stock mein, wholesale rate par.',
    '',
    'Pehle boAt ke kuch rates dekhiye (per piece, 11 Dec, sab rates GST ke saath):',
    '',
    '🎧 *TWS Earbuds*',
    'Airdopes 219: ₹750 (1300+ pcs)',
    'Airdopes 138 Gen 2: ₹752 (900+ pcs)',
    'Airdopes 141 Elite ANC: ₹1,070 (800+ pcs)',
    'Airdopes 148 Gen 2: ₹765',
    '',
    '🎵 *Neckbands*',
    'Rockerz Strive: ₹575',
    'Rockerz Bold: ₹582',
    'Rockerz 203: ₹710',
    '',
    '🔌 *Wired Earphones*',
    'Bassheads 162 V2: ₹277',
    'Bassheads 180: ₹208',
    'Bassheads 90C: ₹288',
    '',
    '🔋 *Power Banks*',
    'PB300 Lite: ₹694',
    'PB300: ₹915',
    'PB331: ₹1,175',
    '',
    '⌚ *Smartwatches*',
    'Wave Astra Neo: ₹975',
    'Wave Astra 4: ₹1,016',
    'Wave Call 2 Plus: ₹1,025',
    '',
    '🔊 *Speakers*',
    'Stone 108: ₹604',
    'Stone Vibe: ₹885',
    'Stone Rush: ₹1,889',
    '',
    '⚡ *Cables*',
    'Type C to C 65W: ₹101',
    'Type A to C 65W: ₹120',
    'Type C to L 27W: ₹145',
    '',
    '✅ GST bill | Pan India dispatch',
    'Poori price list (stock ke saath) chahiye? *YES* reply karein ya call/WhatsApp karein: 9115513366',
    '',
    'Agar ye messages nahi chahiye to STOP likh dijiye, dobara nahi bhejenge.',
  ].join('\n');
}

/** Add dealers to the queue. Returns how many were new. Numbers must be 10 digit Indian mobiles. */
function load(state, list) {
  const b = (state.data.dealerBroadcast = state.data.dealerBroadcast || { queue: [], done: {}, failed: {}, nextAt: 0 });
  const have = new Set([...b.queue.map((d) => d.phone), ...Object.keys(b.done), ...Object.keys(b.failed)]);
  let n = 0;
  for (const d of Array.isArray(list) ? list : []) {
    const phone = String((d && d.phone) || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phone) || have.has(phone)) continue;
    have.add(phone);
    b.queue.push({ phone, name: String(d.name || '').slice(0, 60), market: String(d.market || '').slice(0, 40) });
    n += 1;
  }
  state._save();
  return n;
}

function status(state, now = Date.now()) {
  const b = state.data.dealerBroadcast || { queue: [], done: {}, failed: {} };
  const dealers = state.data.dealers || {};
  const rows = Object.values(dealers);
  return {
    queued: b.queue.length,
    sent: Object.keys(b.done).length,
    failed: Object.keys(b.failed).length,
    replied: rows.filter((d) => d.replied).length,
    listSent: rows.filter((d) => d.listSent).length,
    stopped: rows.filter((d) => d.stopped).length,
    nextInMin: b.nextAt > now ? Math.round((b.nextAt - now) / 60000) : 0,
    inWindow: inWindow(now),
  };
}

/** Every minute: send the next slice when it is time. */
async function maybeSendDealerBroadcast(deps) {
  const { state } = deps;
  const b = state.data.dealerBroadcast;
  const now = deps.now ? deps.now() : Date.now();
  if (!b || !deps.giftingClient) return false;
  await maybeSendSummary(deps, now);
  if (!b.queue.length || !inWindow(now) || now < (b.nextAt || 0) || deps._dealerBusy) return false;
  deps._dealerBusy = true;
  const log = deps.log || (() => {});
  try {
    const slice = b.queue.splice(0, rand(3, 4));
    b.nextAt = now + rand(10, 20) * 60000; // set first, so a crash never repeats the slice
    state._save();
    const dealers = (state.data.dealers = state.data.dealers || {});
    for (let i = 0; i < slice.length; i++) {
      const d = slice[i];
      const chatId = chatOf(d.phone);
      if (state.isOptedOut(chatId)) continue;
      const text = messageFor(d.phone);
      try {
        state.rememberBotText(chatId, text, Date.now());
        const sent = await deps.giftingClient.sendText(chatId, text);
        if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
        b.done[d.phone] = Date.now();
        dealers[chatId] = { name: d.name, market: d.market, at: Date.now() };
        const day = istParts(Date.now()).day;
        b.today = b.today && b.today.day === day ? b.today : { day, n: 0 };
        b.today.n += 1;
      } catch (e) {
        b.failed[d.phone] = String(e.message || e).slice(0, 80);
        log(`[dealers] could not send to ***${d.phone.slice(-4)}: ${e.message}`);
      }
      state._save();
      if (i < slice.length - 1) await new Promise((r) => setTimeout(r, deps.dealerPauseMs != null ? deps.dealerPauseMs : rand(25, 70) * 1000));
    }
    return true;
  } finally {
    deps._dealerBusy = false;
  }
}

/** One line to the owner after the window closes on a day when something was sent. */
async function maybeSendSummary(deps, now) {
  const b = deps.state.data.dealerBroadcast;
  const p = istParts(now);
  if (p.min < TO_MIN || !b.today || b.today.day !== p.day || b.summaryDay === p.day) return;
  b.summaryDay = p.day;
  deps.state._save();
  const s = status(deps.state, now);
  await notifyStaff(deps, `Dealer broadcast today: ${b.today.n} sent, ${s.queued} still to go, ${s.replied} dealers have replied so far (${s.listSent} got the full list), ${s.stopped} said STOP${s.failed ? `, ${s.failed} numbers could not be reached` : ''}.`);
}

const STOP = /\b(stop|unsubscribe|opt\s?out|band\s?kar(o|do|dijiye)?|mat\s?bhej\w*|nahi\s?chahiye|not\s?interested|remove\s+(me|my)|don'?t\s+(message|send|text))\b/i;
const YES_ONLY = /^\W*(yes+|yeah|yep|y|haan+|han|haa|ha|ji|ji\s*haan|ok|okay|ok\s*sir|sure|send|share|bhejo|bhej\s*do|bhej\s*dijiye|please\s*send|yes\s*please|zaroor|chahiye)\W*$/i;
const ASKS_LIST = /\b(price\s?list|rate\s?list|full\s?list|(poori|puri)\s*list|list\s*(bhej|send|share|chahiye)|send\s+(me\s+)?(the\s+)?list|catalog(ue)?|rates?|rate\s*kya|price\s*kya|prices?)\b/i;

const FIRST = [
  'Ji sir, ye hai boAt ki poori rate list, saare rate GST ke saath hain. Kisi model ya quantity ka best rate chahiye to yahin bata dijiye, hamari team aapko wapas message karegi.',
  'Ji, boAt ki poori list bhej raha hoon, rates GST included hain. Koi model aur quantity bataiye to uska best rate bhej denge.',
  'Haan ji, ye lijiye poori boAt rate list. Sab rates GST ke saath hain. Jo model chahiye aur kitne pieces, wo yahin likh dijiye, team rate confirm kar degi.',
];
const AGAIN = 'Ji sir, list upar bhej di thi. Koi model ya quantity bataiye, uska rate bhej dete hain.';
const STOPPED = 'Theek hai ji, ab aapko ye messages nahi bhejenge. Dhanyavad 🙏';

/**
 * A reply from a dealer we broadcast to. Returns an action object, or null when the chat is not a broadcast chat
 * (or a person is already talking to the dealer and it is not a STOP), so the normal flow carries on.
 */
async function handleReply({ deps, chatId, phone, body, data, now }) {
  const { state, openwa } = deps;
  const dealer = state.data.dealers && state.data.dealers[chatId];
  if (!dealer) return null;
  const text = String(body || '').trim() || `(${data.type || 'file'} sent)`;
  const who = phone || chatId.split('@')[0];
  const head = `from +${who} (${dealer.name || 'dealer'}${dealer.market ? `, ${dealer.market}` : ''})`;
  dealer.replied = Date.now();

  if (STOP.test(text) && text.length < 80) {
    state.setOptOut(chatId, true);
    dealer.stopped = Date.now();
    state._save();
    try {
      state.rememberBotText(chatId, STOPPED, now);
      const s = await openwa.sendText(chatId, STOPPED);
      if (s && s.messageId) state.rememberBotMessage(s.messageId);
    } catch (e) {
      (deps.log || (() => {}))(`[dealers] stop reply failed: ${e.message}`);
    }
    state.bump('dealer_stop', now);
    return { action: 'dealer_stop' };
  }
  if (state.handoffActive(chatId, now)) return null; // someone from the team is already chatting with this dealer

  const wantsList = YES_ONLY.test(text) || ASKS_LIST.test(text);
  if (wantsList && openwa.sendDocument && fs.existsSync(PDF.path)) {
    try {
      if (deps.humanize) await deps.humanize.beforeSend(FIRST[0]);
      if (dealer.listSent) {
        state.rememberBotText(chatId, AGAIN, now);
        const s = await openwa.sendText(chatId, AGAIN);
        if (s && s.messageId) state.rememberBotMessage(s.messageId);
      } else {
        const cap = FIRST[hash(chatId) % FIRST.length];
        state.rememberBotText(chatId, cap, now);
        const s = await openwa.sendDocument(chatId, fs.readFileSync(PDF.path).toString('base64'), cap, PDF.name);
        if (s && s.messageId) state.rememberBotMessage(s.messageId);
        dealer.listSent = Date.now();
      }
    } catch (e) {
      (deps.log || (() => {}))(`[dealers] could not send the list: ${e.message}`);
      await alertStaff(deps, `[Dealer asked for the list, I could not send it] ${head}: ${text.slice(0, 200)}. Please send the list from 91155 13366.`, { force: true, tier: 'bulk', line: LINE });
      state._save();
      return { action: 'dealer_list_failed' };
    }
    state.bump('dealer_list_sent', now);
    state._save();
    const alert = `[Dealer wants the list] ${head}: "${text.slice(0, 160)}". Full rate list sent. Wrote on 91155 13366.`;
    await alertStaff(deps, alert, { force: true, tier: isBulky(text) ? 'bulk' : 'other', line: LINE });
    return { action: 'dealer_list_sent' };
  }
  // anything else: the bot stays quiet, the owner sees it
  state._save();
  const alert = `[Dealer reply] ${head}: ${text.slice(0, 300)}. Wrote on 91155 13366.`;
  await alertStaff(deps, alert, { force: true, tier: isBulky(text) ? 'bulk' : 'other', line: LINE });
  return { action: 'dealer_reply_forwarded' };
}

module.exports = { load, status, maybeSendDealerBroadcast, handleReply, messageFor, inWindow, PDF, STOP, YES_ONLY };
