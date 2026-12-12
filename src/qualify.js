'use strict';
const { stripUrls } = require('./util');

// A short, friendly chat that finds out what a customer actually needs (product, how many, budget,
// purpose, city) before a person takes over. Rule based, like the rest of the hub: nothing a customer
// writes is sent anywhere. Wording rule: sounds like a person from the shop, never a form, no em dashes.

const MAX_ASKS = 4;
const MAX_TURNS = 5;
const BIG_ORDER = 10;

const PRODUCT_WORDS =
  /\b(watch(es)?|smart\s?watch(es)?|earbuds?|earphones?|headphones?|headsets?|neckbands?|speakers?|soundbars?|chargers?|cables?|power\s?banks?|trimmers?|bluetooth|tws|airdopes|rockerz|fire-?boltt|boat|noise|echo|alexa|kindle|mouse|keyboard|gift\s?(box|set|hamper)s?)\b/i;
const NEED_WORDS = /\b(need(ed)?|require(d|ment|ments)?|looking\s+for|interested|want|enquiry|inquiry|chahiye|chaiye|available|price|rate|cost|how\s+much|kitne|kitna)\b/i;

const num = (s) => Number(String(s).replace(/,/g, ''));
function scale(n, suffix) {
  const s = String(suffix || '').toLowerCase();
  if (s === 'k' || s === 'thousand') return n * 1000;
  if (s === 'l' || s === 'lakh' || s === 'lac') return n * 100000;
  return n;
}
const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

/** Pull whatever the customer told us out of one message. `asking` is the thing we asked last. */
function parse(text, asking) {
  // product specs such as "140 watt" or "5000 mAh" are not a budget or a quantity
  const t = stripUrls(text).trim().replace(/\b\d[\d,.]*\s*(watts?|w|mah|gb|tb|mm|cm|inch(es)?|hz|db|hrs?|hours?|mins?|minutes?)\b/gi, ' ');
  const out = {};

  const money =
    t.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(k|thousand|lakh|lac|l)?\b/i) ||
    t.match(/budget\D{0,15}([\d,]+(?:\.\d+)?)\s*(k|thousand|lakh|lac|l)?\b/i) ||
    t.match(/\b([\d,]+(?:\.\d+)?)\s*(k|thousand|lakh|lac)?\s*(?:rs|rupees|per\s*(?:piece|pc|unit)|each|\/-)/i);
  if (money) {
    const v = scale(num(money[1]), money[2]);
    // a price quoted next to a discount ask is the listed price on our website, not what they want to spend
    if (v >= 20 && !/\b(discount|best\s+price|final\s+price|special|lower|less|kam)\b/i.test(t)) out.budget = v;
  }

  const qtyMatch =
    t.match(/\b(\d{1,5})\s*(?:pcs?|pieces?|nos\.?|units?|sets?|boxes|box)\b/i) ||
    t.match(/\b(?:need|want|require|requirement|qty|quantity|chahiye|total)\D{0,12}(\d{1,5})\b/i);
  if (qtyMatch) out.qty = Number(qtyMatch[1]);
  const bare = t.match(/^\s*(\d[\d,]*)\s*(?:only|pcs?|pieces?)?\s*[.!]?\s*$/i);
  if (bare) {
    const v = num(bare[1]);
    if (asking === 'qty+budget') {
      if (v < 500) out.qty = v;
      else out.budget = v;
    } else if (asking === 'budget' && v >= 50) out.budget = v;
    else if (asking === 'qty' && v >= 1 && v < 100000) out.qty = v;
  }
  const first = t.match(/\b(\d[\d,]*)\b/);
  if (first && !bare) {
    const v = num(first[1]);
    if (asking === 'budget' && !out.budget && v >= 50 && String(v).length < 7) out.budget = v;
    else if (asking === 'qty' && !out.qty && v >= 1 && v < 100000 && String(first[1]).replace(/,/g, '').length !== 6) out.qty = v;
  }
  if (out.qty && out.budget && out.qty === out.budget) delete out.qty;

  if (/\b(gift(s|ing)?|diwali|festival|employees?|staff|clients?|customers?|corporate|hamper|return\s+gift)\b/i.test(t)) out.use = 'gifting';
  else if (/\b(shop|store|retail|resale|re-sale|reseller|dealer|showroom|stock)\b/i.test(t)) out.use = 'for the shop';
  else if (/\b(personal|own use|myself|for me|home|family)\b/i.test(t)) out.use = 'personal use';

  const pin = t.match(/\b(\d{6})\b/);
  if (asking === 'place' && t.length <= 120 && !/^\s*(no|nahi|not sure|don'?t know)\b/i.test(t)) out.place = t.replace(/\s+/g, ' ').slice(0, 80);
  else if (pin) out.place = pin[1];

  if (PRODUCT_WORDS.test(t)) {
    const m = t.match(PRODUCT_WORDS);
    out.product = m[0].toLowerCase();
  }
  return out;
}

const ASK = {
  qty: 'How many pieces would you need?',
  budget: 'What price range are you comfortable with per piece?',
  use: 'Is this for gifting, for your shop, or for your own use?',
  place: 'Which city should we deliver to, and by when do you need it?',
};

function acknowledge(got, have) {
  const bits = [];
  if (got.qty) bits.push(`${got.qty} piece${got.qty === 1 ? '' : 's'}, noted`);
  if (got.budget) bits.push(`a budget of around ${inr(got.budget)} per piece, noted`);
  if (got.use) bits.push(`understood, it is for ${got.use === 'gifting' ? 'gifting' : got.use}`);
  if (!bits.length) return '';
  const s = bits.join('. ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '. ';
}

function summary(meta) {
  const h = meta.have || {};
  const bits = [];
  if (h.product) bits.push(`product: ${h.product}`);
  else if (meta.source === 'picture') bits.push('product: as per the picture they shared');
  if (h.qty) bits.push(`quantity: ${h.qty}`);
  if (h.budget) bits.push(`budget: about ${inr(h.budget)} per piece`);
  if (h.use) bits.push(`purpose: ${h.use}`);
  if (h.place) bits.push(`delivery: ${h.place}`);
  return bits.join(', ') || 'details not shared yet';
}

const OPENERS = {
  picture: 'Hello sir, thanks for contacting Nalanda Enterprises. Received your product picture. ',
  voice: 'Hello sir, thanks for contacting Nalanda Enterprises. I am not able to play voice messages here, please type it. ',
  document: 'Hello sir, thanks for contacting Nalanda Enterprises. Received your file. ',
  text: 'Hello sir, thanks for contacting Nalanda Enterprises. ',
};

function nextAsks(meta) {
  const h = meta.have;
  const order = [];
  if (!h.qty) order.push('qty');
  if (!h.budget) order.push('budget');
  if (h.qty >= BIG_ORDER && h.budget) {
    if (!h.use) order.push('use');
    if (!h.place) order.push('place');
  }
  // each thing is asked at most twice, so it never feels like an interrogation
  return order.filter((k) => (meta.asked || []).filter((a) => a === k).length < 2);
}

// A customer who is asking something (catalogue, rate, minimum order) wants an answer, not more questions.
const ASKS_Q = /\b(catalog(ue)?s?|brochure|price\s?list|rates?|prices?|pricing|moq|minimum|min\.?\s*(qty|quantity|order)|discount|credit|payment|gst|warranty|delivery|dispatch|kitne|kya\s+rate|available|availability|in\s+stock|best\s+price)\b|\?/i;

function questionLead(body) {
  const t = String(body || '');
  const what = [];
  if (/\b(catalog(ue)?s?|brochure|price\s?list)\b/i.test(t)) what.push('the catalogue');
  if (/\b(discount|best\s+price|final\s+price)\b/i.test(t)) what.push('the best price they can do');
  else if (/\b(rates?|prices?|pricing|kitne)\b/i.test(t)) what.push('the rates');
  if (/\b(available|availability|in\s+stock|stock)\b/i.test(t)) what.push('the availability');
  if (/\b(moq|minimum|min\.?\s*(qty|quantity|order))\b/i.test(t)) what.push('the minimum order quantity');
  if (/\b(delivery|dispatch)\b/i.test(t)) what.push('the delivery time');
  if (!what.length) return 'Sure sir, I am passing this to our team, they will reply here shortly.';
  const list = what.length > 1 ? what.slice(0, -1).join(', ') + ' and ' + what[what.length - 1] : what[0];
  return `Sure sir, I am passing this to our team, they will share ${list} here shortly.`;
}

function askedAnswer(meta, body) {
  meta.question = String(body || '').replace(/\s+/g, ' ').slice(0, 200);
  return {
    text: questionLead(body),
    meta,
    done: true,
    big: false,
    summary: `${summary(meta)}\nCustomer asked: ${meta.question}`,
  };
}

/** Start the chat. Returns { text, meta }. */
function start(body, source) {
  const have = parse(body, null);
  const meta = { source: source || 'text', have, asked: [], turns: 0, pics: 1, first: String(body || '').slice(0, 200) };
  // someone asking about price, discount, stock or terms wants that answered, not "how many pieces" first
  if (meta.source === 'text' && ASKS_Q.test(body) && (!have.qty || /\b(discount|best\s+price|rate|price|available|availability)\b/i.test(body))) return askedAnswer(meta, body);
  const asks = nextAsks(meta);
  let text = OPENERS[meta.source] || OPENERS.text;
  if (meta.source === 'voice') text += 'Could you please type what you are looking for, how many pieces you need and roughly what budget you have in mind? Then I can help you quickly.';
  else if (meta.source === 'document') text += 'Could you tell me in a line what you need from us and how many pieces?';
  else {
    text += acknowledge(have, have);
    const pick = asks.slice(0, 2);
    meta.asked.push(...pick);
    if (!pick.length) return finish(meta);
    text += (meta.source === 'picture' ? 'So I can help you properly, ' : '') + (pick.length === 2 ? 'could you tell me how many pieces you need and roughly what budget you have in mind?' : ASK[pick[0]].replace(/^./, (c) => (meta.source === 'picture' ? c.toLowerCase() : c)));
    return { text, meta, done: false };
  }
  meta.asked.push('qty', 'budget');
  return { text, meta, done: false };
}

/** Take the customer's next message. Returns { text, meta, done }. */
function step(meta, body) {
  meta.turns = (meta.turns || 0) + 1;
  const asked = meta.asked || [];
  const both = !meta.have.qty && !meta.have.budget && asked.includes('qty') && asked.includes('budget');
  const lastAsked = both ? 'qty+budget' : asked[asked.length - 1] || null;
  const got = parse(body, lastAsked);
  for (const k of Object.keys(got)) if (got[k] !== undefined && !meta.have[k]) meta.have[k] = got[k];

  if (!Object.keys(got).length && ASKS_Q.test(body)) return askedAnswer(meta, body);

  meta.misses = Object.keys(got).length ? 0 : (meta.misses || 0) + 1;
  if (meta.misses >= 2) return finish(meta, 'Sorry sir, I am not able to follow this properly. ');
  const asks = nextAsks(meta);
  if (asks.length === 0 || meta.asked.length >= MAX_ASKS || meta.turns >= MAX_TURNS) {
    return finish(meta, acknowledge(got, meta.have));
  }
  const ask = asks[0];
  meta.asked.push(ask);
  const lead = acknowledge(got, meta.have) || (Object.keys(got).length ? '' : 'Sorry, I did not get that. ');
  return { text: lead + ASK[ask], meta, done: false };
}

function finish(meta, lead = '') {
  const big = (meta.have.qty || 0) >= BIG_ORDER;
  const text =
    (lead || '') +
    'Okay sir, noted. ' +
    'I am sharing this with our team, they will check the best price and delivery time and reply here shortly.' +
    (big ? ' Since this is a bigger quantity, our team will also call you.' : '');
  return { text, meta, done: true, big, summary: summary(meta) };
}

module.exports = { ASKS_Q, start, step, parse, summary, finish, PRODUCT_WORDS, NEED_WORDS, BIG_ORDER };
