'use strict';
// Looks a dealer's question up in the boAt rate list (assets/boat_prices.json, made from the 11 Dec stock report PDF) and
// writes the answer the way a person from the shop would, in Hinglish. Rule based, nothing leaves the hub.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'assets');
let cache = null;
function data() {
  if (!cache) cache = JSON.parse(fs.readFileSync(path.join(DIR, 'boat_prices.json'), 'utf8'));
  return cache;
}

// what dealers actually type (and what voice typing makes of it) -> the real family name
const FAMILY = [
  [/\b(airdopes?|airdops?|airdrops?|eidos|aidos|airdoes|air\s?dopes|earbuds?|tws)\b/g, 'airdopes'],
  [/\b(rockerz|rockers?|rocker|neckbands?|neck\s?bands?)\b/g, 'rockerz'],
  [/\b(bassheads?|bass\s?heads?|wired|handsfree)\b/g, 'bassheads'],
  [/\b(stones?|speakers?)\b/g, 'stone'],
  [/\b(nirvana|nirvanna)\b/g, 'nirvana'],
  [/\b(power\s?banks?|powerbanks?|pb)\b/g, 'power'],
  [/\b(watch(es)?|smart\s?watch(es)?)\b/g, 'watch'],
  [/\b(cables?|charger?s?)\b/g, 'cable'],
];
const FAMILY_CAT = { airdopes: 'Airdopes', rockerz: 'Rockerz', bassheads: 'Bassheads', stone: 'Stone', nirvana: 'Nirvana', power: 'Power Banks', watch: 'Smartwatches & Wearables', cable: 'Cables & Chargers' };
const STOP = new Set('price prices rate rates kya hai hain ka ki ke ko please pls plz bhai sir ji bata batao batado bata do dijiye dijiye list chahiye boat boAt the of for me mujhe aur and is ye wo kitna kitne ka kaa hello hi hii namaste ok okay yes haan need want what whats whats the tell give send share required requirement piece pieces pcs qty quantity per ek one model models stock available availability hai kaise abhi aaj today'.split(' '));

const norm = (s) => String(s || '').toLowerCase().replace(/boat/g, ' ').replace(/[^a-z0-9+ ]+/g, ' ');

/** @returns {null | {items:object[], family:string|null, broad:boolean, pages:number[]}} */
function lookup(text) {
  let t = norm(text);
  let family = null;
  for (const [re, name] of FAMILY) {
    if (re.test(t)) {
      family = family || name;
      t = t.replace(re, ' ' + name + ' ');
    }
    re.lastIndex = 0;
  }
  const words = t.split(/\s+/).filter(Boolean);
  const nums = words.filter((w) => /\d/.test(w) && w.length <= 8);
  const extra = words.filter((w) => !/\d/.test(w) && !STOP.has(w) && !Object.keys(FAMILY_CAT).includes(w));
  const items = data().items;
  const inFamily = family ? items.filter((i) => i.cat === FAMILY_CAT[family]) : items;
  const tokens = (i) => norm(i.name).split(/\s+/).filter(Boolean);
  let hits = [];
  if (nums.length) {
    for (const n of nums) hits.push(...inFamily.filter((i) => tokens(i).includes(n.replace(/^pb/, 'pb')) || tokens(i).includes('pb' + n)));
    hits = [...new Set(hits)];
    if (extra.length) {
      const narrowed = hits.filter((i) => extra.every((w) => tokens(i).includes(w)));
      if (narrowed.length) hits = narrowed;
    }
  } else if (extra.length) {
    hits = inFamily.filter((i) => extra.every((w) => tokens(i).includes(w)));
  } else if (family) {
    return { items: inFamily, family, broad: true, pages: [...new Set(inFamily.map((i) => i.page))] };
  }
  if (!hits.length) return null;
  return { items: hits, family, broad: hits.length > 6, pages: [...new Set(hits.map((i) => i.page))] };
}

const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const stockWord = (q, lang = 'hi') => (lang === 'en' ? (q <= 10 ? `only ${q} pcs left` : `${q} pcs in ready stock`) : q <= 10 ? `bas ${q} pcs bache hain` : `${q} pcs ready stock`);

/** The text of the answer for a lookup result, in Hinglish (lang 'hi') or English (lang 'en'). */
function answerText(res, seed = 0, lang = 'hi') {
  const en = lang === 'en';
  if (res.broad) {
    if (en) {
      return res.family
        ? `Sure sir, sending you the screenshot of our full ${FAMILY_CAT[res.family]} range. All rates are per piece, GST included, bulk only, MOQ 1 box. Let me know the models and quantity you need.`
        : 'Sure sir, there are quite a few options for that, sending you a screenshot of the rates (per piece, GST included, bulk only, MOQ 1 box). Tell me the model and quantity you need.';
    }
    return res.family
      ? `Ji sir, ${FAMILY_CAT[res.family]} ki poori range ke rates ka screenshot bhej raha hoon, sab rate per piece aur GST ke saath hain, bulk only, MOQ 1 box. Jo model chahiye aur kitna, wo bata dijiye.`
      : 'Ji sir, aapke model ke kaafi options hain, rates ka screenshot bhej raha hoon (per piece, GST ke saath, bulk only, MOQ 1 box). Jo model chahiye aur kitna, wo bata dijiye.';
  }
  const rows = res.items.map((i) => `${i.name}: ${inr(i.price)} (${stockWord(i.qty, lang)})`);
  if (res.items.length === 1) {
    const i = res.items[0];
    if (en) {
      return [
        `${i.name} is ${inr(i.price)} per piece, GST included, ${stockWord(i.qty, lang)}. This is a bulk rate, MOQ 1 box. How many boxes do you need?`,
        `The rate for ${i.name} is ${inr(i.price)} per piece with GST, ${stockWord(i.qty, lang)}. It is bulk pricing, MOQ 1 box. What quantity are you planning, sir?`,
      ][seed % 2];
    }
    return [
      `Ji sir, ${i.name} ka rate ${inr(i.price)} per piece hai, GST included, ${stockWord(i.qty)}. Ye bulk rate hai, MOQ 1 box. Kitne box chahiye?`,
      `${i.name} abhi ${inr(i.price)} per piece mein hai, GST ke saath. ${stockWord(i.qty)[0].toUpperCase() + stockWord(i.qty).slice(1)}. Bulk rate hai, MOQ 1 box. Kitna plan hai sir?`,
    ][seed % 2];
  }
  if (en) return `These are the rates (per piece, GST included):\n${rows.join('\n')}\nBulk rates, MOQ 1 box. Which model and how many boxes do you need? Give me the quantity and I will confirm the best price.`;
  return `Ji sir, ye rates hain (per piece, GST included):\n${rows.join('\n')}\nYe bulk rates hain, MOQ 1 box. Kaunsa model aur kitne box chahiye? Quantity bataiye, best rate confirm kar denge.`;
}

/** The rate-list page images (base64 PNG) a result points to. */
function pageImages(res) {
  const out = [];
  for (const p of (res.pages || []).slice(0, 2)) {
    const f = path.join(DIR, `boat_rates-${p}.png`);
    if (fs.existsSync(f)) out.push({ page: p, base64: fs.readFileSync(f).toString('base64') });
  }
  return out;
}

module.exports = { lookup, answerText, pageImages };
