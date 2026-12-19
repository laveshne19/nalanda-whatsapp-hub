'use strict';
// Dealer broadcast, kept apart from every other chat on the gifting number (91155 13366).
//   * The intro message goes to dealers a few at a time: 3 or 4, then 10 to 20 minutes of quiet, 10:30 AM to 6:30 PM IST, never Sunday.
//   * A dealer who writes back is answered like a person from the shop, in Hinglish, after the bot has understood what they asked:
//     a model name or number gets its rate from the 11 Dec list (plus the list screenshot for a whole range),
//     a delivery question gets the days for their city, a plain YES gets a question about what they need (not the list), an outright ask for the full list gets the PDF, STOP is honoured at once.
//   * What the bot cannot understand is never guessed: the dealer gets a holding line and the owner is told what was asked.
//   * Dealers who stay quiet get a follow-up after about 2 days and another after 3 more (warehouse photos go along once they are added).
const fs = require('node:fs');
const path = require('node:path');
const { notifyStaff } = require('./notify');
const { alertStaff } = require('./alerts');
const ratelist = require('./ratelist');

const ASSETS = path.join(__dirname, '..', 'assets');
const PDF = { name: 'Market_Rate_Price_List_11_Dec_2026.pdf', path: path.join(ASSETS, 'Market_Rate_Price_List_11_Dec_2026.pdf') };
const FROM_MIN = 10 * 60 + 30;
const TO_MIN = 18 * 60 + 30;
const LINE = 'Gifting 1 dealers';
const HOUR = 3600000;
const FOLLOW_AFTER = [40 * HOUR, 72 * HOUR]; // first follow-up, then the second one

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
const pick = (seed, arr) => arr[hash(seed) % arr.length];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIDEO = path.join(ASSETS, 'warehouse.mp4');
const VIDEO_CAPTION = [
  'Ye hamare warehouse ki packing, ready stock hai. Aur bhi bahut items hain.',
  'Hamare Chandigarh warehouse ki ek jhalak, order aise pack hota hai.',
];

// For dealers who already got our first message (and maybe the older video): the new reel on its own.
const REEL_CAPTION = [
  'Ye naya video hai sir, hamare warehouse ki packing. Ready stock hai, bulk only, MOQ 1 box.',
  'Ek naya video bheja hai, order aise pack hoke jaata hai. Ready stock, bulk only, MOQ 1 box.',
  'Hamare Chandigarh warehouse ka naya video, ek baar dekh lijiye. Bulk only, MOQ 1 box, GST bill.',
];

const GREETINGS = ['Namaste ji 🙏', 'Namaste sir 🙏', 'Hello ji, namaste'];
const CLOSINGS = [
  'Apne current rate se compare karke dekhiye. Kaunse models aur kitni quantity chahiye, bata do, best rate bhej dunga.',
  'Ek baar apne buying rate se match karke dekh lijiye. Jo model chahiye aur kitna, bata do, main best rate bhej deta hoon.',
];

/** The first message a dealer gets: short, written the way a person types it. Rates include GST. */
function messageFor(phone) {
  return [
    pick(phone, GREETINGS),
    'Nalanda Enterprises, Chandigarh se. 10 saal se wholesale mein hain, boAt ka kaam 8 saal se, ready stock aur GST bill.',
    '',
    'Kuch rates (per piece, GST included):',
    'Airdopes 219: ₹750',
    'Rockerz Strive: ₹575',
    'Wave Astra Neo: ₹975',
    'PB300 Lite: ₹694',
    '',
    'Ye sirf sample hai, aur bhi bahut items hain. Bulk only, MOQ 1 box, 1-2 piece nahi dete.',
    'Delhi mein aaj order to kal delivery, Jaipur 2-3 din, Bangalore aur Mumbai 4 din.',
    '',
    pick(phone + 'c', CLOSINGS),
    'Nahi chahiye to STOP likh dena.',
  ].join('\n');
}

const FOLLOW_UP_QUIET = [
  'Ji namaste, Nalanda Enterprises se. Rates dekhe aapne? Airdopes 219 ₹750 aur Rockerz Strive ₹575 abhi chal rahe hain, GST included. Apne rate se match karke dekhiye, jo model chahiye bata do, quantity ke hisaab se aur better kar dunga.',
  'Hello ji, Nalanda Enterprises se. Kisi model ka rate chahiye to naam likh do, ready stock hai. Delhi mein aaj order to kal delivery. Bulk only, MOQ 1 box.',
];
const FOLLOW_UP_LISTED = [
  'Ji, list dekh li? Koi model ya quantity ho to bata do, best rate yahin bhej dunga. Delhi mein aaj order to kal delivery.',
  'Hello ji, list mein kuch pasand aaya? Quantity bata do to main rate aur better kar deta hoon. Ready stock hai, GST bill ke saath.',
];
const FOLLOW_UP_LAST = [
  'Ji namaste, bas ek baar aur poochh raha hoon, koi requirement ho to bata dena. Ready stock hai aur rate bhi achhe hain. Nahi chahiye to STOP likh dena, dobara nahi bhejunga.',
];

/** Pictures of the warehouse, when the owner has added some to assets/warehouse. */
function warehousePhotos() {
  const dir = path.join(ASSETS, 'warehouse');
  try {
    return fs.readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort().map((f) => ({ file: f, path: path.join(dir, f) }));
  } catch {
    return [];
  }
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
  const rows = Object.values(state.data.dealers || {});
  return {
    queued: b.queue.length,
    sent: Object.keys(b.done).length,
    failed: Object.keys(b.failed).length,
    replied: rows.filter((d) => d.replied).length,
    listSent: rows.filter((d) => d.listSent).length,
    read: rows.filter((d) => d.readAt).length,
    stopped: rows.filter((d) => d.stopped).length,
    followUpsSent: rows.reduce((s, d) => s + (d.fu || 0), 0),
    followUpsDue: followUpsDue(state, now).length,
    reelSent: rows.filter((d) => d.reelAt).length,
    reelDue: reelsDue(state, now).length,
    nextInMin: b.nextAt > now ? Math.round((b.nextAt - now) / 60000) : 0,
    inWindow: inWindow(now),
  };
}

/** Dealers whose turn for a follow-up has come: quiet since our last message, not stopped, not being handled by a person. */
function followUpsDue(state, now) {
  const out = [];
  for (const [chatId, d] of Object.entries(state.data.dealers || {})) {
    const n = d.fu || 0;
    if (n >= FOLLOW_AFTER.length || d.stopped || state.isOptedOut(chatId) || state.handoffActive(chatId, now)) continue;
    const last = d.lastOut || d.at;
    if (!last || now - last < FOLLOW_AFTER[n]) continue;
    if (!d.readAt || d.readAt < last - 5000) continue; // only dealers who have read what we last sent
    if (d.replied && d.replied > last) continue; // they wrote since: the conversation is theirs to continue
    if (state.data.humanReplied && state.data.humanReplied[chatId]) continue;
    out.push({ chatId, d, n });
  }
  return out;
}

const rememberId = (d, id) => {
  if (!d || !id) return;
  d.ids = [...(d.ids || []), id].slice(-8);
};

/**
 * A delivery or read receipt for something we sent (OpenWA message.ack). Only a read counts: a dealer who has opened our
 * message is the one worth a follow-up. Dealers who switched read receipts off never show up here, so they are not followed up.
 */
function noteAck(state, data, now = Date.now()) {
  if (!data || !/^(read|played)$/i.test(String(data.status || ''))) return false;
  const dealers = state.data.dealers || {};
  const id = data.messageId || data.id;
  const hit = (data.chatId && dealers[data.chatId] && data.chatId) || Object.keys(dealers).find((c) => (dealers[c].ids || []).includes(id));
  if (!hit) return false;
  dealers[hit].readAt = now;
  state._save();
  return true;
}

/** The warehouse video that goes with the intro, once. A failure here never undoes the intro. */
async function sendVideo(deps, chatId, phone, log, captions = VIDEO_CAPTION, wait = true) {
  const c = deps.giftingClient;
  if (!c || !c.sendVideo || !fs.existsSync(VIDEO)) return false;
  try {
    if (wait) await sleep(deps.dealerPauseMs != null ? deps.dealerPauseMs : rand(4, 9) * 1000);
    const s = await c.sendVideo(chatId, fs.readFileSync(VIDEO).toString('base64'), pick(phone, captions), 'Nalanda_Warehouse.mp4');
    const d = deps.state.data.dealers && deps.state.data.dealers[chatId];
    if (s && s.messageId) {
      deps.state.rememberBotMessage(s.messageId);
      rememberId(d, s.messageId);
    }
    if (d) { d.reelAt = clock(deps); d.lastOut = d.reelAt; }
    return true;
  } catch (e) {
    log(`[dealers] video not sent to ***${String(phone).slice(-4)}: ${e.message}`);
    return false;
  }
}

/** Dealers we already messaged who have not had the new reel yet. Anyone who wrote back or is with a person is left alone. */
function reelsDue(state, now) {
  const out = [];
  for (const [chatId, d] of Object.entries(state.data.dealers || {})) {
    if (d.reelAt || d.stopped || d.replied || state.isOptedOut(chatId) || state.handoffActive(chatId, now)) continue;
    if (state.data.humanReplied && state.data.humanReplied[chatId]) continue;
    out.push({ chatId, d });
  }
  return out;
}

/** Numbers that failed while the WhatsApp number was disconnected go back in the queue (at the end, once). */
function requeueFailed(state) {
  const b = state.data.dealerBroadcast;
  if (!b) return 0;
  const byPhone = Object.fromEntries((b.all || []).map((x) => [x.phone, x]));
  let n = 0;
  for (const phone of Object.keys(b.failed || {})) {
    if (b.done[phone] || b.queue.some((q) => q.phone === phone)) continue;
    b.queue.push(byPhone[phone] || { phone, name: '', market: '' });
    n += 1;
  }
  b.failed = {};
  state._save();
  return n;
}

/** A follow-up that failed while the number was offline used up that dealer's turn. Give those turns back. */
function repairFollowUps(state) {
  let n = 0;
  for (const d of Object.values(state.data.dealers || {})) {
    if ((d.fu || 0) > 0 && d.lastOut === d.at) { d.fu = 0; n += 1; }
  }
  state._save();
  return n;
}

async function sendFollowUp(deps, { chatId, d, n }, log) {
  const { state } = deps;
  const text = n === 0 ? pick(chatId, d.listSent ? FOLLOW_UP_LISTED : FOLLOW_UP_QUIET) : pick(chatId, FOLLOW_UP_LAST);
  const photos = n === 0 ? warehousePhotos() : [];
  state.rememberBotText(chatId, text, clock(deps));
  let sent;
  if (photos.length && deps.giftingClient.sendImage) {
    const ph = photos[hash(chatId) % photos.length];
    sent = await deps.giftingClient.sendImage(chatId, fs.readFileSync(ph.path).toString('base64'), text, ph.file);
  } else {
    sent = await deps.giftingClient.sendText(chatId, text);
  }
  if (sent && sent.messageId) {
    state.rememberBotMessage(sent.messageId);
    rememberId(d, sent.messageId);
  }
  d.fu = n + 1;
  d.lastOut = clock(deps);
  state._save();
  log(`[dealers] follow-up ${n + 1} sent to ***${chatId.slice(-9, -5)}`);
}

const clock = (deps) => (deps && deps.now ? deps.now() : Date.now());
const bumpToday = (b, key, t = Date.now()) => {
  const day = istParts(t).day;
  b.today = b.today && b.today.day === day ? b.today : { day, n: 0, f: 0 };
  b.today[key] = (b.today[key] || 0) + 1;
};

/** Every minute: send the next slice (new dealers first, then follow-ups that are due) when it is time. */
async function maybeSendDealerBroadcast(deps) {
  const { state } = deps;
  const b = state.data.dealerBroadcast;
  const now = deps.now ? deps.now() : Date.now();
  if (!b || !deps.giftingClient) return false;
  await maybeSendSummary(deps, now);
  if (!inWindow(now) || now < (b.nextAt || 0) || deps._dealerBusy) return false;
  const canReel = !!(deps.giftingClient.sendVideo && fs.existsSync(VIDEO));
  const reels = b.queue.length || !canReel ? [] : reelsDue(state, now);
  const due = b.queue.length || reels.length ? [] : followUpsDue(state, now);
  if (!b.queue.length && !reels.length && !due.length) return false;
  deps._dealerBusy = true;
  const log = deps.log || (() => {});
  try {
    const size = rand(3, 4);
    const slice = b.queue.splice(0, size);
    const reelNow = slice.length ? [] : reels.slice(0, size);
    const follow = slice.length || reelNow.length ? [] : due.slice(0, size);
    b.nextAt = now + rand(10, 20) * 60000; // set first, so a crash never repeats the slice
    state._save();
    const dealers = (state.data.dealers = state.data.dealers || {});
    const pause = () => sleep(deps.dealerPauseMs != null ? deps.dealerPauseMs : rand(25, 70) * 1000);
    for (let i = 0; i < slice.length; i++) {
      const d = slice[i];
      const chatId = chatOf(d.phone);
      if (!state.isOptedOut(chatId)) {
        const text = messageFor(d.phone);
        try {
          state.rememberBotText(chatId, text, now);
          const sent = await deps.giftingClient.sendText(chatId, text);
          if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
          b.done[d.phone] = now;
          dealers[chatId] = { name: d.name, market: d.market, at: now, lastOut: now, fu: 0, ids: sent && sent.messageId ? [sent.messageId] : [] };
          bumpToday(b, 'n', now);
          await sendVideo(deps, chatId, d.phone, log);
        } catch (e) {
          b.failed[d.phone] = String(e.message || e).slice(0, 80);
          log(`[dealers] could not send to ***${d.phone.slice(-4)}: ${e.message}`);
        }
        state._save();
      }
      if (i < slice.length - 1) await pause();
    }
    for (let i = 0; i < reelNow.length; i++) {
      const { chatId, d } = reelNow[i];
      const ok = await sendVideo(deps, chatId, chatId.slice(2, 12), log, REEL_CAPTION, false);
      if (ok) bumpToday(b, 'r', now);
      else { d.reelFail = (d.reelFail || 0) + 1; if (d.reelFail >= 3) d.reelAt = -1; } // give up on a number after 3 tries
      state._save();
      if (i < reelNow.length - 1) await pause();
    }
    for (let i = 0; i < follow.length; i++) {
      try {
        await sendFollowUp(deps, follow[i], log);
        bumpToday(b, 'f', now);
      } catch (e) {
        // a number that keeps failing is dropped after two tries, a single failure (for example the phone was offline) is not held against the dealer
        follow[i].d.fuFail = (follow[i].d.fuFail || 0) + 1;
        if (follow[i].d.fuFail >= 2) { follow[i].d.fu = (follow[i].d.fu || 0) + 1; follow[i].d.fuFail = 0; }
        log(`[dealers] follow-up failed: ${e.message}`);
      }
      state._save();
      if (i < follow.length - 1) await pause();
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
  await notifyStaff(deps, `Dealer broadcast today: ${b.today.n || 0} new dealers messaged${b.today.r ? `, the new reel to ${b.today.r} more` : ''}${b.today.f ? `, ${b.today.f} follow-ups` : ''}, ${s.queued} still to go, ${s.read} have read it, ${s.replied} have replied (${s.listSent} got the full list), ${s.stopped} said STOP${s.failed ? `, ${s.failed} numbers could not be reached` : ''}.`);
}

// ---------------------------------------------------------------- what a dealer writes back

const STOP = /\b(stop|unsubscribe|opt\s?out|band\s?kar(o|do|dijiye)?|mat\s?bhej\w*|nahi\s?chahiye|not\s?interested|remove\s+(me|my)|don'?t\s+(message|send|text))\b/i;
// a plain yes or ok: they are interested, but we first ask what they need before any list goes out
const YES_ONLY = /^\W*(yes+|yes\s*(sir|ji)|yeah|yep|y|haan+(\s*ji)?|han|haa|ha(\s*ji)?|haji|ji|ji\s*haan|ji\s*sir|ok|okay|ok\s*sir|sure|send|share|bhejo|bhej\s*do|bhej\s*dijiye|please\s*send|yes\s*please|zaroor|chahiye|interested|i\s*am\s*interested|rates?|price|prices?|rate\s*kya\s*hai|price\s*kya\s*hai)\W*$/i;
// an explicit ask for the whole list, in any language: this one is sent straight away
const ASKS_LIST = /\b(price\s?list|rate\s?list|full\s?list|complete\s?list|whole\s?list|entire\s?list|(poori|puri|pura|saari|sari|sabhi)\s*(list|items?|products?|models?)|list\s*(bhej|send|share|chahiye|do|dijiye)|send\s+(me\s+)?(the\s+|your\s+|full\s+|complete\s+)?(list|catalog)|share\s+(the\s+|your\s+)?(full\s+|complete\s+)?(list|catalog)|catalog(ue)?|all\s+(the\s+)?(items|products|models)|(sab|sabhi)\s*(items?|products?|models?|kuch)|everything|i\s*want\s*all|want\s*to\s*see\s*all)\b/i;
const THANKS = /^\W*(thanks?|thank\s*you|thx|dhanyavad|shukriya|ok\s*thanks?|okay\s*thanks?|ok\s*ji|theek\s*hai|thik\s*hai|👍|🙏)\W*$/i;
const DELIVERY = /\b(deliver\w*|dispatch|shipping|courier|kitne\s*din|kab\s*tak|kab\s*milega|pahunch\w*|transport|freight|how\s*long|how\s*many\s*days)\b/i;
const ORDER = /\b(order|book|confirm|le\s*lunga|le\s*lenge|final|deal)\b|\b\d{2,}\s*(pcs|pieces|piece|nos|units|box|boxes|carton|cartons)\b/i;
const SINGLE = /\b(1|2|3|4|5|ek|do|teen|single|one|two|three)\s*(pc|pcs|piece|pieces|unit|units|nos|each)\b|\b(single|1\s*piece|ek\s*piece)\b|\b(1|2|3|one|two|three)\s+each\b/i;
const QTY = /\b(\d{2,})\s*(pcs|pieces|piece|nos|units)\b/i;
// after we asked what they need: signs that they buy in bulk
const BULK_INTENT = /\b(dealer|wholesale\w*|distributor|bulk|boxes|box|cartons?|shop|store|showroom|retail\s*shop|stockist|reseller|trader|business|per\s*item|each\s*item|per\s*model|\d{2,}|hundred|thousand)\b/i;
const RETAIL_ONLY = /\b(personal|for\s*myself|for\s*me|apne\s*liye|khud\s*ke\s*liye|gift\s*ke\s*liye|ek\s*hi|only\s*one|just\s*one)\b/i;

// Language: reply in the language the dealer wrote in. English messages get English, Hindi or Hinglish gets Hinglish.
const HI_WORDS = /\b(hai|hain|hoon|kya|kyun|kitna|kitne|kitni|chahiye|chahie|bhej\w*|bata\w*|batao|dijiye|dijie|dena|karo|kar|karna|mujhe|hume|humein|aap|aapka|aapke|ji|haan|nahi|nahin|mein|ko|se|ka|ki|ke|wala|wale|abhi|aaj|kal|bhai|sir\s*ji|milega|milegi|lena|lunga|lenge|rate\s*kya|price\s*kya|kab|kaise|theek|thik|acha|accha|bahut|saare|sab)\b/i;
const EN_WORDS = /\b(the|is|are|was|what|which|how|when|where|please|pls|need|want|looking|send|share|your|you|can|could|would|do\s+you|have|available|quantity|interested|full|complete|all|items?|kindly|regards|thanks?|thank|hello|hi|dear|stock|delivery|minimum|order|price|prices|rate|rates|list|bulk|wholesale|per|units?|pieces|box|boxes)\b/i;
function langOf(text, dealer) {
  const t = String(text || '');
  if (/[ऀ-ॿ]/.test(t)) return 'hi';
  const hi = (t.match(new RegExp(HI_WORDS.source, 'gi')) || []).length;
  const en = (t.match(new RegExp(EN_WORDS.source, 'gi')) || []).length;
  if (hi === 0 && en >= 1) return 'en';
  if (en > hi * 2 + 1) return 'en'; // mostly English with at most a stray Hindi word
  if (hi > 0) return 'hi'; // Hinglish often borrows English nouns (price, list, rate), so any Hindi word means Hinglish
  return (dealer && dealer.lang) || 'hi';
}

const T = {
  stop: { hi: 'Theek hai ji, ab aapko ye messages nahi bhejenge. Dhanyavad 🙏', en: 'Sure, I will not message you again. Thank you.' },
  hold: {
    hi: ['Ji sir, dekh leta hoon, abhi batata hoon.', 'Ek minute sir, check karke yahin batata hoon.'],
    en: ['Let me check this and get back to you shortly, sir.', 'One minute sir, I will check and let you know here.'],
  },
  qualify: {
    hi: [
      'Ji sir, batayiye aap kaunse models dekh rahe hain aur ek item ki kitni quantity chahiye hogi? Aur aap dealer hain ya retail shop? Taaki main sahi rate bhej sakun. Apne current rate se compare bhi kar lijiye, hamare sab rate GST ke saath hain.',
      'Haan ji. Pehle ye bata dijiye ki kaun se items chahiye aur ek item ke kitne pieces ka plan hai? Dealer ho ya shop, wo bhi bata dena. Phir main usi hisaab se rate aur list bhej deta hoon. GST sab mein included hai.',
    ],
    en: [
      'Sure sir. Which models are you looking at, and roughly how many units per item? Also let me know if you are a dealer or run a retail shop, so I can quote you properly. Do compare with what you pay now, all our rates include GST.',
      'Happy to help. Could you tell me which items you need and about how many units of each? And whether you are a wholesaler or a shop, so I send the right rates. Everything is GST included.',
    ],
  },
  listCap: {
    hi: [
      'Ji sir, ye hai boAt ki poori rate list, saare rate GST ke saath aur bulk ke hain, MOQ 1 box. Jo model aur quantity chahiye wo bata dijiye, main best rate confirm kar deta hoon.',
      'Ji, poori list bhej raha hoon, rates GST included hain, bulk only, MOQ 1 box. Model aur quantity bataiye, uska rate main dekh ke bhej deta hoon.',
    ],
    en: [
      'Here is our full boAt rate list, sir. All rates include GST and these are bulk rates, MOQ 1 box. Tell me the models and quantity and I will confirm the best rate.',
      'Sending the complete list now. Rates include GST, bulk only, MOQ 1 box. Let me know the models and quantity and I will quote you the best price.',
    ],
  },
  listAgain: { hi: 'Ji sir, list upar bhej di thi. Koi model ya quantity bataiye, uska rate bhej deta hoon.', en: 'I sent the list above, sir. Tell me any model or quantity and I will send you the rate.' },
  single: {
    hi: [
      'Sir ye wholesale rate hain, MOQ 1 box ka hota hai. 1, 2 ya 3 piece alag se nahi dete. Box mein quantity chahiye to bataiye, rate bhej deta hoon.',
      'Ji, hum sirf bulk mein dete hain, MOQ 1 box hai. Single ya 2 3 piece ki supply nahi hoti. Box quantity ke hisaab se rate chahiye to model bata dijiye.',
    ],
    en: [
      'Sir these are wholesale rates and the MOQ is 1 box. We cannot supply 1, 2 or 3 pieces separately. If you need box quantities, tell me the model and I will send the rate.',
      'We only sell in bulk, sir, MOQ is 1 box, so single pieces or 2 to 3 units are not possible. Tell me the model and box quantity and I will quote you.',
    ],
  },
  order: {
    hi: 'Ji sir, bahut badiya. Kaunsa model aur kitne box chahiye bata dijiye, main rate aur dispatch confirm karke abhi batata hoon.',
    en: 'Great sir. Tell me the model and how many boxes, and I will confirm the rate and dispatch details right away.',
  },
  delivery: {
    Delhi: { hi: 'Delhi mein aaj order karenge to kal tak delivery ho jaati hai', en: 'for Delhi, an order placed today is delivered by tomorrow' },
    Jaipur: { hi: 'Jaipur aur Rajasthan mein 2 se 3 din lagte hain', en: 'Jaipur and Rajasthan take 2 to 3 days' },
    Bangalore: { hi: 'Bangalore mein 4 din lagte hain', en: 'Bangalore takes 4 days' },
    Mumbai: { hi: 'Mumbai mein 4 din lagte hain', en: 'Mumbai takes 4 days' },
    tail: { hi: 'Dispatch GST bill ke saath hota hai. Rate bulk hain, MOQ 1 box. Kaunsa model aur kitne box chahiye?', en: 'Dispatch is with a GST bill. These are bulk rates, MOQ 1 box. Which model and how many boxes do you need?' },
  },
};

const CITY = [
  ['Delhi', /\b(delhi|nehru\s*place|karol\s*bagh|gaffar|ncr|noida|gurgaon|gurugram|ghaziabad|faridabad)\b/i],
  ['Jaipur', /\b(jaipur|rajasthan|jodhpur|udaipur|kota|ajmer)\b/i],
  ['Bangalore', /\b(bangalore|bengaluru|sp\s*road|chickpet|karnataka)\b/i],
  ['Mumbai', /\b(mumbai|grant\s*road|lamington|kalbadevi|bhuleshwar|mangaldas|maharashtra|pune)\b/i],
];
function deliveryAnswer(text, dealer, lang) {
  const hit = CITY.find(([, re]) => re.test(text)) || CITY.find(([, re]) => re.test(dealer.market || ''));
  if (!hit) return null;
  const d = T.delivery[hit[0]][lang];
  return lang === 'en' ? `Sure sir, ${d}. ${T.delivery.tail.en}` : `Ji sir, ${d}. ${T.delivery.tail.hi}`;
}

/** How the owner sees a dealer: "from +91... (Name, Market)". */
const headOf = (who, dealer) => `from +${who} (${dealer.name || 'dealer'}${dealer.market ? `, ${dealer.market}` : ''})`;

/**
 * A message from a dealer we broadcast to. Returns an action object, or null when the chat is not a broadcast chat
 * (or a person is already talking to the dealer and it is not a STOP), so the normal flow carries on.
 */
async function handleReply({ deps, chatId, phone, body, data, now }) {
  const { state, openwa } = deps;
  const dealer = state.data.dealers && state.data.dealers[chatId];
  if (!dealer) return null;
  const typed = String(body || '').trim();
  const who = phone || chatId.split('@')[0];
  const head = headOf(who, dealer);
  const log = deps.log || (() => {});
  const lang = typed ? langOf(typed, dealer) : dealer.lang || 'hi';
  if (typed && (typed.length > 6 || lang !== 'hi')) dealer.lang = lang;
  dealer.replied = now;
  const tell = (alert, tier) => alertStaff(deps, `${alert} Wrote on 91155 13366.`, { force: true, tier, line: LINE });
  const say = async (text) => {
    if (deps.humanize) await deps.humanize.beforeSend(text);
    state.rememberBotText(chatId, text, now);
    const s = await openwa.sendText(chatId, text);
    if (s && s.messageId) state.rememberBotMessage(s.messageId);
    dealer.lastOut = now;
  };
  const sendList = async () => {
    const cap = pick(chatId, T.listCap[lang]);
    if (deps.humanize) await deps.humanize.beforeSend(cap);
    state.rememberBotText(chatId, cap, now);
    const s = await openwa.sendDocument(chatId, fs.readFileSync(PDF.path).toString('base64'), cap, PDF.name);
    if (s && s.messageId) state.rememberBotMessage(s.messageId);
    dealer.listSent = now;
    dealer.lastOut = now;
    state.bump('dealer_list_sent', now);
  };
  const canSendList = openwa.sendDocument && fs.existsSync(PDF.path);

  if (typed && STOP.test(typed) && typed.length < 80) {
    state.setOptOut(chatId, true);
    dealer.stopped = now;
    state._save();
    try {
      await say(T.stop[lang]);
    } catch (e) {
      log(`[dealers] stop reply failed: ${e.message}`);
    }
    state.bump('dealer_stop', now);
    return { action: 'dealer_stop' };
  }
  if (state.handoffActive(chatId, now)) return null; // someone from the team is already chatting with this dealer

  try {
    // 1. a picture or file: cannot be read here, the owner decides
    if (!typed) {
      await say(pick(chatId + 'm', T.hold[lang]));
      state._save();
      await tell(`[Dealer sent a picture or file, I could not read it, please look] ${head}.`, 'bulk');
      return { action: 'dealer_media' };
    }

    // 2. one, two or three pieces: we only sell in bulk
    if (SINGLE.test(typed) && !/\b\d{2,}\s*(pcs|pieces|piece|nos|units)\b/i.test(typed)) {
      await say(pick(chatId, T.single[lang]));
      state.bump('dealer_single_piece', now);
      state._save();
      await tell(`[Dealer asked for single pieces, told MOQ is 1 box] ${head}: "${typed.slice(0, 160)}". Nothing needed.`, 'other');
      return { action: 'dealer_single_piece' };
    }

    // 3. they asked outright for the whole list: send it
    if (ASKS_LIST.test(typed) && canSendList) {
      if (dealer.listSent) await say(T.listAgain[lang]);
      else await sendList();
      state._save();
      await tell(`[Dealer asked for the full list] ${head}: "${typed.slice(0, 160)}". Full rate list sent.`, 'bulk');
      return { action: 'dealer_list_sent' };
    }

    // 4. a model or number: the rate from the list
    const found = ratelist.lookup(typed);
    if (found) {
      await say(ratelist.answerText(found, hash(chatId), lang));
      const sendImage = deps.giftingClient && deps.giftingClient.sendImage ? deps.giftingClient.sendImage.bind(deps.giftingClient) : openwa.sendImage;
      if (found.broad && sendImage) {
        for (const img of ratelist.pageImages(found)) {
          const s = await sendImage(chatId, img.base64, '', `boAt_rates_${img.page}.png`);
          if (s && s.messageId) state.rememberBotMessage(s.messageId);
        }
      }
      state.bump('dealer_price_answered', now);
      state._save();
      const qty = QTY.exec(typed);
      const hot = ORDER.test(typed) || (qty && Number(qty[1]) >= 10);
      const gave = found.broad ? 'the range screenshot' : found.items.slice(0, 3).map((i) => `${i.name} ₹${i.price}`).join(', ');
      await tell(`[Dealer asked a rate${hot ? ', ready to order' : ''}] ${head}: "${typed.slice(0, 200)}". I replied with ${gave}.`, 'bulk');
      return { action: 'dealer_price_answered' };
    }

    // 5. delivery time
    if (DELIVERY.test(typed)) {
      const ans = deliveryAnswer(typed, dealer, lang);
      if (ans) {
        await say(ans);
        state._save();
        await tell(`[Dealer asked about delivery] ${head}: "${typed.slice(0, 200)}". I told them the days for their city.`, 'other');
        return { action: 'dealer_delivery_answered' };
      }
    }

    // 6. we already asked what they need and they answer like a bulk buyer: now the list goes
    if (dealer.asked && !dealer.listSent && !RETAIL_ONLY.test(typed) && (BULK_INTENT.test(typed) || ORDER.test(typed)) && canSendList) {
      await sendList();
      state._save();
      await tell(`[Dealer looks like a bulk buyer, list sent] ${head}: "${typed.slice(0, 300)}". Please follow up with them.`, 'bulk');
      return { action: 'dealer_qualified' };
    }

    // 7. an order or a big quantity: acknowledge, the owner takes over
    if (ORDER.test(typed)) {
      await say(T.order[lang]);
      state._save();
      await tell(`[Dealer wants to order] ${head}: "${typed.slice(0, 300)}". Please call or message them.`, 'bulk');
      return { action: 'dealer_order' };
    }

    // 8. a plain yes or "send rates": do not send everything, first ask what they need
    if (YES_ONLY.test(typed)) {
      if (dealer.listSent) {
        await say(T.listAgain[lang]);
      } else {
        await say(pick(chatId + 'q', T.qualify[lang]));
        dealer.asked = now;
      }
      state._save();
      await tell(`[Dealer replied "${typed.slice(0, 40)}"] ${head}. I asked which models and quantity they need before sending the list.`, 'other');
      return { action: 'dealer_qualifying' };
    }

    // 9. thanks or a plain ok: nothing to answer, the owner sees it in the dealer summary
    if (THANKS.test(typed)) {
      state._save();
      await tell(`[Dealer replied] ${head}: "${typed.slice(0, 100)}". Nothing to answer.`, 'other');
      return { action: 'dealer_thanks' };
    }

    // 10. not understood: never guess. A holding line for the dealer, and the owner is told what was asked.
    await say(pick(chatId + typed.length, T.hold[lang]));
    state.bump('dealer_not_understood', now);
    state._save();
    await tell(`[Dealer asked something I could not understand, please reply] ${head}: "${typed.slice(0, 300)}". I told them I will check and reply.`, 'bulk');
    return { action: 'dealer_not_understood' };
  } catch (e) {
    log(`[dealers] reply failed: ${e.message}`);
    state._save();
    await tell(`[Dealer wrote, I could not answer automatically, please reply] ${head}: "${typed.slice(0, 300)}".`, 'bulk');
    return { action: 'dealer_reply_failed' };
  }
}

module.exports = { requeueFailed, repairFollowUps, reelsDue, load, status, noteAck, followUpsDue, maybeSendDealerBroadcast, handleReply, messageFor, langOf, inWindow, PDF, STOP, YES_ONLY, LINE };
