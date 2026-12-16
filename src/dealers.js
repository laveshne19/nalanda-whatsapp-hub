'use strict';
// Dealer broadcast, kept apart from every other chat on the gifting number (91155 13366).
//   * The intro message goes to dealers a few at a time: 3 or 4, then 10 to 20 minutes of quiet, 10:30 AM to 6:30 PM IST, never Sunday.
//   * A dealer who writes back is answered like a person from the shop, in Hinglish, after the bot has understood what they asked:
//     a model name or number gets its rate from the 11 Dec list (plus the list screenshot for a whole range),
//     a delivery question gets the days for their city, YES gets the full rate list PDF, STOP is honoured at once.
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

const GREETINGS = ['Namaste ji 🙏', 'Namaste sir 🙏', 'Hello ji, namaste 🙏'];

/** The first message a dealer gets: short, easy to read, with the reasons to trust us and the delivery days. Rates include GST. */
function messageFor(phone) {
  return [
    '*NALANDA ENTERPRISES, CHANDIGARH*',
    'Wholesale | boAt, Mivi aur Mobile Accessories',
    '',
    pick(phone, GREETINGS),
    '',
    '✅ 10 saal se bharosemand wholesale supplier',
    '✅ boAt ka kaam 8 saal se, is line ke sabse purane dealers mein',
    '✅ Ready stock, GST bill, rates GST ke saath',
    '',
    '🚚 *Delivery*',
    'Delhi: aaj order, kal delivery',
    'Jaipur / Rajasthan: 2 se 3 din',
    'Bangalore: 4 din',
    'Mumbai: 4 din',
    '',
    '💰 *Kuch rates (per piece, GST included)*',
    'Airdopes 219: ₹750',
    'Airdopes 141 Elite ANC: ₹1,070',
    'Rockerz Strive: ₹575',
    'Bassheads 162 V2: ₹277',
    'Wave Astra Neo: ₹975',
    'Stone 108: ₹604',
    'PB300 Lite Power Bank: ₹694',
    'Type C to C 65W Cable: ₹101',
    '',
    'Poori rate list chahiye? Bas *YES* likh dijiye, abhi bhej deta hoon. Ya model ka naam likhiye, uska rate bata denge.',
    '',
    'Messages nahi chahiye to STOP likh dijiye, dobara nahi bhejenge.',
  ].join('\n');
}

const FOLLOW_UP_QUIET = [
  'Namaste ji 🙏 Nalanda Enterprises, Chandigarh se. Do din pehle aapko boAt ki wholesale rate list bheji thi. Koi order ka plan ho to bataiye, Delhi mein aaj order par kal delivery ho jaati hai. Rate list chahiye to *YES* likh dijiye.',
  'Hello ji, Nalanda Enterprises se. Pichle message mein boAt ke wholesale rates bheje the. Kisi model ka rate ya order ka plan ho to yahin bata dijiye, hum 10 saal se is line mein hain aur ready stock hai.',
];
const FOLLOW_UP_LISTED = [
  'Ji namaste 🙏 Nalanda Enterprises se. Rate list dekh li? Koi model ya quantity ka plan ho to bataiye, best rate bhej dete hain. Delhi mein aaj order par kal delivery.',
  'Hello ji, rate list ke baare mein koi sawal ho ya order ka plan ho to bataiye. Ready stock hai aur GST bill ke saath dispatch hota hai.',
];
const FOLLOW_UP_LAST = [
  'Namaste ji, Nalanda Enterprises, Chandigarh. Is hafte ka boAt stock aur rate ready hai. Delhi, Jaipur, Mumbai aur Bangalore ke dealers ko hum 10 saal se supply kar rahe hain. Order ka plan ho to bata dijiye. Nahi chahiye to STOP likh dijiye.',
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
    stopped: rows.filter((d) => d.stopped).length,
    followUpsSent: rows.reduce((s, d) => s + (d.fu || 0), 0),
    followUpsDue: followUpsDue(state, now).length,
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
    if (d.replied && d.replied > last) continue; // they wrote since: the conversation is theirs to continue
    if (state.data.humanReplied && state.data.humanReplied[chatId]) continue;
    out.push({ chatId, d, n });
  }
  return out;
}

async function sendFollowUp(deps, { chatId, d, n }, log) {
  const { state } = deps;
  const text = n === 0 ? pick(chatId, d.listSent ? FOLLOW_UP_LISTED : FOLLOW_UP_QUIET) : pick(chatId, FOLLOW_UP_LAST);
  const photos = n === 0 ? warehousePhotos() : [];
  state.rememberBotText(chatId, text, Date.now());
  let sent;
  if (photos.length && deps.giftingClient.sendImage) {
    const ph = photos[hash(chatId) % photos.length];
    sent = await deps.giftingClient.sendImage(chatId, fs.readFileSync(ph.path).toString('base64'), text, ph.file);
  } else {
    sent = await deps.giftingClient.sendText(chatId, text);
  }
  if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
  d.fu = n + 1;
  d.lastOut = Date.now();
  state._save();
  log(`[dealers] follow-up ${n + 1} sent to ***${chatId.slice(-9, -5)}`);
}

const bumpToday = (b, key) => {
  const day = istParts(Date.now()).day;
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
  const due = b.queue.length ? [] : followUpsDue(state, now);
  if (!b.queue.length && !due.length) return false;
  deps._dealerBusy = true;
  const log = deps.log || (() => {});
  try {
    const size = rand(3, 4);
    const slice = b.queue.splice(0, size);
    const follow = slice.length ? [] : due.slice(0, size);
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
          state.rememberBotText(chatId, text, Date.now());
          const sent = await deps.giftingClient.sendText(chatId, text);
          if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
          b.done[d.phone] = Date.now();
          dealers[chatId] = { name: d.name, market: d.market, at: Date.now(), lastOut: Date.now(), fu: 0 };
          bumpToday(b, 'n');
        } catch (e) {
          b.failed[d.phone] = String(e.message || e).slice(0, 80);
          log(`[dealers] could not send to ***${d.phone.slice(-4)}: ${e.message}`);
        }
        state._save();
      }
      if (i < slice.length - 1) await pause();
    }
    for (let i = 0; i < follow.length; i++) {
      try {
        await sendFollowUp(deps, follow[i], log);
        bumpToday(b, 'f');
      } catch (e) {
        follow[i].d.fu = (follow[i].d.fu || 0) + 1; // do not try the same number again and again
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
  await notifyStaff(deps, `Dealer broadcast today: ${b.today.n || 0} new dealers messaged${b.today.f ? `, ${b.today.f} follow-ups` : ''}, ${s.queued} still to go, ${s.replied} dealers have replied so far (${s.listSent} got the full list), ${s.stopped} said STOP${s.failed ? `, ${s.failed} numbers could not be reached` : ''}.`);
}

// ---------------------------------------------------------------- what a dealer writes back

const STOP = /\b(stop|unsubscribe|opt\s?out|band\s?kar(o|do|dijiye)?|mat\s?bhej\w*|nahi\s?chahiye|not\s?interested|remove\s+(me|my)|don'?t\s+(message|send|text))\b/i;
const YES_ONLY = /^\W*(yes+|yeah|yep|y|haan+|han|haa|ha|ji|ji\s*haan|ok|okay|ok\s*sir|sure|send|share|bhejo|bhej\s*do|bhej\s*dijiye|please\s*send|yes\s*please|zaroor|chahiye)\W*$/i;
const ASKS_LIST = /\b(price\s?list|rate\s?list|full\s?list|(poori|puri)\s*list|list\s*(bhej|send|share|chahiye)|send\s+(me\s+)?(the\s+)?list|catalog(ue)?)\b/i;
const THANKS = /^\W*(thanks?|thank\s*you|thx|dhanyavad|shukriya|ok\s*thanks?|okay\s*thanks?|ok\s*ji|theek\s*hai|thik\s*hai|👍|🙏)\W*$/i;
const DELIVERY = /\b(deliver\w*|dispatch|shipping|courier|kitne\s*din|kab\s*tak|kab\s*milega|pahunch\w*|transport|freight)\b/i;
const ORDER = /\b(order|book|confirm|le\s*lunga|le\s*lenge|final|deal)\b|\b\d{2,}\s*(pcs|pieces|piece|nos|units)\b/i;
const QTY = /\b(\d{2,})\s*(pcs|pieces|piece|nos|units)\b/i;

const CITY = [
  [/\b(delhi|nehru\s*place|karol\s*bagh|gaffar|ncr|noida|gurgaon|gurugram|ghaziabad|faridabad)\b/i, 'Delhi mein aaj order karenge to kal tak delivery ho jaati hai'],
  [/\b(jaipur|rajasthan|jodhpur|udaipur|kota|ajmer)\b/i, 'Jaipur aur Rajasthan mein 2 se 3 din lagte hain'],
  [/\b(bangalore|bengaluru|sp\s*road|chickpet|karnataka)\b/i, 'Bangalore mein 4 din lagte hain'],
  [/\b(mumbai|grant\s*road|lamington|kalbadevi|bhuleshwar|mangaldas|maharashtra|pune)\b/i, 'Mumbai mein 4 din lagte hain'],
];
function deliveryAnswer(text, dealer) {
  const hit = CITY.find(([re]) => re.test(text)) || CITY.find(([re]) => re.test(dealer.market || ''));
  if (!hit) return null;
  return `Ji sir, ${hit[1]}. Dispatch GST bill ke saath hota hai. Kitne pieces aur kaunsa model chahiye?`;
}

const HOLD = [
  'Ji sir, aapka message mil gaya. Main abhi team se confirm karke aapko yahin batata hoon.',
  'Ji, noted. Ek minute, team se pooch kar aapko yahin reply karta hoon.',
];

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
  dealer.replied = Date.now();
  const tell = (alert, tier) => alertStaff(deps, `${alert} Wrote on 91155 13366.`, { force: true, tier, line: LINE });
  const say = async (text) => {
    if (deps.humanize) await deps.humanize.beforeSend(text);
    state.rememberBotText(chatId, text, now);
    const s = await openwa.sendText(chatId, text);
    if (s && s.messageId) state.rememberBotMessage(s.messageId);
    dealer.lastOut = Date.now();
  };

  if (typed && STOP.test(typed) && typed.length < 80) {
    state.setOptOut(chatId, true);
    dealer.stopped = Date.now();
    state._save();
    try {
      await say('Theek hai ji, ab aapko ye messages nahi bhejenge. Dhanyavad 🙏');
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
      await say(pick(chatId + 'm', HOLD));
      state._save();
      await tell(`[Dealer sent a picture or file, I could not read it, please look] ${head}.`, 'bulk');
      return { action: 'dealer_media' };
    }

    // 2. the full list
    if ((YES_ONLY.test(typed) || ASKS_LIST.test(typed)) && openwa.sendDocument && fs.existsSync(PDF.path)) {
      if (dealer.listSent) {
        await say('Ji sir, list upar bhej di thi. Koi model ya quantity bataiye, uska rate bhej dete hain.');
      } else {
        const cap = pick(chatId, [
          'Ji sir, ye hai boAt ki poori rate list, saare rate GST ke saath hain. Kisi model ya quantity ka best rate chahiye to yahin bata dijiye, hamari team aapko wapas message karegi.',
          'Ji, boAt ki poori list bhej raha hoon, rates GST included hain. Koi model aur quantity bataiye to uska best rate bhej denge.',
          'Haan ji, ye lijiye poori boAt rate list. Sab rates GST ke saath hain. Jo model chahiye aur kitne pieces, wo yahin likh dijiye, team rate confirm kar degi.',
        ]);
        if (deps.humanize) await deps.humanize.beforeSend(cap);
        state.rememberBotText(chatId, cap, now);
        const s = await openwa.sendDocument(chatId, fs.readFileSync(PDF.path).toString('base64'), cap, PDF.name);
        if (s && s.messageId) state.rememberBotMessage(s.messageId);
        dealer.listSent = Date.now();
        dealer.lastOut = Date.now();
      }
      state.bump('dealer_list_sent', now);
      state._save();
      await tell(`[Dealer wants the list] ${head}: "${typed.slice(0, 160)}". Full rate list sent.`, 'other');
      return { action: 'dealer_list_sent' };
    }

    // 3. a model or number: the rate from the list
    const found = ratelist.lookup(typed);
    if (found) {
      await say(ratelist.answerText(found, hash(chatId)));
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

    // 4. delivery time
    if (DELIVERY.test(typed)) {
      const ans = deliveryAnswer(typed, dealer);
      if (ans) {
        await say(ans);
        state._save();
        await tell(`[Dealer asked about delivery] ${head}: "${typed.slice(0, 200)}". I told them the days for their city.`, 'other');
        return { action: 'dealer_delivery_answered' };
      }
    }

    // 5. an order or a big quantity: acknowledge, the owner takes over
    if (ORDER.test(typed)) {
      await say('Ji sir, bahut badiya. Kaunsa model aur kitne pieces, ye confirm ho jaaye to main abhi team se baat karwa deta hoon, wo aapko rate aur dispatch ki details bhej dengi.');
      state._save();
      await tell(`[Dealer wants to order] ${head}: "${typed.slice(0, 300)}". Please call or message them.`, 'bulk');
      return { action: 'dealer_order' };
    }

    // 6. thanks or a plain ok: nothing to answer, the owner sees it in the dealer summary
    if (THANKS.test(typed)) {
      state._save();
      await tell(`[Dealer replied] ${head}: "${typed.slice(0, 100)}". Nothing to answer.`, 'other');
      return { action: 'dealer_thanks' };
    }

    // 7. not understood: never guess. A holding line for the dealer, and the owner is told what was asked.
    await say(pick(chatId + typed.length, HOLD));
    state.bump('dealer_not_understood', now);
    state._save();
    await tell(`[Dealer asked something I could not understand, please reply] ${head}: "${typed.slice(0, 300)}". I told them you will confirm shortly.`, 'bulk');
    return { action: 'dealer_not_understood' };
  } catch (e) {
    log(`[dealers] reply failed: ${e.message}`);
    state._save();
    await tell(`[Dealer wrote, I could not answer automatically, please reply] ${head}: "${typed.slice(0, 300)}".`, 'bulk');
    return { action: 'dealer_reply_failed' };
  }
}

module.exports = { load, status, followUpsDue, maybeSendDealerBroadcast, handleReply, messageFor, inWindow, PDF, STOP, YES_ONLY, LINE };
