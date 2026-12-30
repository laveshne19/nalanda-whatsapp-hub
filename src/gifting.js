'use strict';

// Corporate gifting chat for the number that serves corporategiftingindia.co.
// Rule based like the rest of the hub: nothing a customer writes is sent anywhere.
// It reads what the customer says (one product or many, quantities, budget, occasion, city, date, branding),
// answers common questions from what the website says, asks only for what is still missing, and then
// hands a clear summary to the team. Wording rule: sounds like a person from the shop, no em dashes.

const { pickVariant: v } = require('./humanize');
const { stripUrls } = require('./util');

const MAX_ASKS = 8;
const MAX_TURNS = 7;
const BIG_ORDER = 25; // the website says most gifting orders start from 25 to 50 units

// ---- what the catalogue sells (categories and gift ideas from corporategiftingindia.co) ----
const PRODUCTS = [
  ['smartwatch', 'smartwatches', /\b(smart\s?watch(es)?|watch(es)?|fire-?boltt|wearables?)\b/i],
  ['TWS earbuds', 'TWS earbuds', /\b(tws|earbuds?|airdopes|buds)\b/i],
  ['neckband earphones', 'neckbands', /\b(neck\s?bands?|earphones?|wired\s+headset)\b/i],
  ['wireless headphones', 'headphones', /\b(headphones?|headsets?|over[- ]ear)\b/i],
  ['Bluetooth speaker', 'Bluetooth speakers', /\b(bluetooth\s+speakers?|speakers?|carvaan|music\s+players?)\b/i],
  ['soundbar', 'soundbars', /\b(soundbars?|home\s+theat(re|er))\b/i],
  ['power bank', 'power banks', /\b(power\s?banks?)\b/i],
  ['charger or charging accessory', 'chargers', /\b(chargers?|adapters?|chargin\w*|cables?|gan)\b/i],
  ['mobile accessory', 'mobile accessories', /\b(mobile\s+accessor\w+|phone\s+(holders?|stands?|cases?)|screen\s?guards?)\b/i],
  ['laptop or PC accessory', 'laptop accessories', /\b(mouse|mice|keyboards?|laptop\s+(stands?|accessor\w+)|usb\s+hubs?|mouse\s?pads?)\b/i],
  ['backpack or laptop bag', 'backpacks', /\b(back\s?packs?|laptop\s+bags?|bags?|sling\s+bags?)\b/i],
  ['trolley bag or luggage', 'trolley bags', /\b(trolleys?|luggage|suitcases?)\b/i],
  ['water bottle or flask', 'bottles and flasks', /\b(bottles?|flasks?|sippers?|tumblers?|thermos|drinkware)\b/i],
  ['mug or cup', 'mugs', /\b(mugs?|coffee\s+mugs?|tea\s+cups?|cups?|tea\s+sets?|coffee\s+sets?)\b/i],
  ['glassware', 'glassware sets', /\b(glassware|glass\s+sets?|wine\s+glass(es)?|water\s+glass(es)?)\b/i],
  ['diary, notebook or pen', 'diaries and pens', /\b(diar(y|ies)|note\s?books?|pens?(?!\s*drive)|stationery|planners?)\b/i],
  ['T-shirt or cap', 't-shirts and caps', /\b(t-?shirts?|caps?|hoodies?|jackets?|uniforms?)\b/i],
  ['umbrella', 'umbrellas', /\b(umbrellas?)\b/i],
  ['wallet or keychain', 'wallets and keychains', /\b(wallets?|key\s?chains?|key\s?rings?|card\s+holders?)\b/i],
  ['clock', 'clocks', /\b(wall\s+clocks?|table\s+clocks?|clocks?)\b/i],
  ['showpiece or photo frame', 'showpieces', /\b(photo\s+frames?|showpieces?|trophy|trophies|plaques?|idols?)\b/i],
  ['cushion, blanket or towel', 'home textiles', /\b(cushions?|blankets?|towels?|bedsheets?|quilts?)\b/i],
  ['planter', 'planters', /\b(planters?)\b/i],
  ['lunch box or tiffin', 'lunch boxes', /\b(lunch\s?box(es)?|tiffins?)\b/i],
  ['mixer grinder or juicer', 'mixer grinders', /\b(mixers?|grinders?|juicers?|blenders?)\b/i],
  ['air fryer', 'air fryers', /\b(air\s?fryers?)\b/i],
  ['electric kettle', 'kettles', /\b(kettles?)\b/i],
  ['cookware or pressure cooker', 'cookware', /\b(cookware|pressure\s+cookers?|casseroles?|kadhai|pans?|pots?)\b/i],
  ['rice cooker or multi cooker', 'rice cookers', /\b(rice\s+cookers?|multi\s?cookers?)\b/i],
  ['induction cooktop or gas stove', 'cooktops', /\b(induction|cooktops?|gas\s+stoves?)\b/i],
  ['sandwich maker, toaster or oven', 'toasters and ovens', /\b(sandwich\s+makers?|toasters?|ovens?|otg)\b/i],
  ['dinner set', 'dinner sets', /\b(dinner\s?sets?|dinnerware|crockery|opalware|plates?)\b/i],
  ['table or pedestal fan', 'fans', /\b(fans?|pedestal)\b/i],
  ['room heater or blower', 'heaters', /\b(heaters?|blowers?)\b/i],
  ['water heater or geyser', 'geysers', /\b(geysers?|water\s+heaters?)\b/i],
  ['air purifier', 'air purifiers', /\b(air\s+purifiers?|purifiers?)\b/i],
  ['vacuum cleaner', 'vacuum cleaners', /\b(vacuum|cleaning\s+appliances?)\b/i],
  ['steam iron', 'irons', /\b(irons?|steam\s+irons?)\b/i],
  ['trimmer or grooming kit', 'trimmers', /\b(trimmers?|shavers?|grooming)\b/i],
  ['hair dryer or styler', 'hair dryers', /\b(hair\s+(dryers?|stylers?|straighteners?)|dryers?)\b/i],
  ['massager', 'massagers', /\b(massagers?|wellness)\b/i],
  ['projector or streaming device', 'projectors', /\b(projectors?|streaming)\b/i],
  ['LED lamp or light', 'lamps', /\b(lamps?|led\s+lights?)\b/i],
  ['washing machine or refrigerator', 'large appliances', /\b(washing\s+machines?|refrigerators?|fridges?)\b/i],
  ['e-gift card or voucher', 'gift cards', /\b(gift\s?cards?|e-?gift|vouchers?|coupons?)\b/i],
  ['mobile phone or tablet', 'phones', /\b(mobiles?|smartphones?|phones?|tablets?|ipads?)\b/i],
  ['gift hamper', 'hampers', /\b(hampers?|gift\s?(boxes|sets?))\b/i],
];
const PRODUCT_ANY = new RegExp(PRODUCTS.map((p) => p[2].source).join('|'), 'i');
const GIFT_WORDS = /\b(gift(s|ing)?|hampers?|diwali|festival|festive|corporate|bulk|employees?|staff|clients?|dealers?|distributors?|incentives?|onboarding|rewards?|recognition|giveaways?|quotation|quote|catalogue|catalog)\b/i;

const CITIES = [
  'Chandigarh', 'Mohali', 'Panchkula', 'Zirakpur', 'Ludhiana', 'Jalandhar', 'Amritsar', 'Delhi', 'New Delhi', 'Gurugram', 'Gurgaon', 'Noida',
  'Faridabad', 'Ghaziabad', 'Mumbai', 'Pune', 'Bengaluru', 'Bangalore', 'Hyderabad', 'Chennai', 'Kolkata', 'Ahmedabad', 'Jaipur', 'Lucknow',
  'Dehradun', 'Indore', 'Kochi', 'Coimbatore', 'Nagpur', 'Patiala', 'Bathinda', 'Shimla', 'Jammu', 'Kanpur', 'Surat', 'Bhopal', 'Kharar',
];

const OCCASIONS = [
  [/\b(diwali|deepawali|dhanteras)\b/i, 'Diwali'],
  [/\b(new\s*year)\b/i, 'New Year'],
  [/\b(christmas|xmas)\b/i, 'Christmas'],
  [/\b(holi)\b/i, 'Holi'],
  [/\b(rakhi|raksha\s*bandhan)\b/i, 'Rakhi'],
  [/\b(onboarding|welcome\s+kits?|new\s+joiners?|joining)\b/i, 'employee onboarding'],
  [/\b(work\s+anniversar\w+|anniversary|long\s+service)\b/i, 'work anniversaries'],
  [/\b(incentives?|top\s+performers?|sales\s+targets?)\b/i, 'sales incentives'],
  [/\b(farewell|retirement|retiring)\b/i, 'farewell'],
  [/\b(conference|event|seminar|meet|annual\s+day|delegates?)\b/i, 'an event'],
  [/\b(wedding|shaadi|marriage)\b/i, 'a wedding'],
  [/\b(women'?s?\s+day)\b/i, "Women's Day"],
  [/\b(republic\s+day|independence\s+day)\b/i, 'Independence or Republic Day'],
  [/\b(appreciation|reward|recognition|thank\s*you)\b/i, 'appreciation and rewards'],
];
const AUDIENCES = [
  [/\b(employees?|staff|team\s+members?|workers?|associates?|hr)\b/i, 'employees'],
  [/\b(clients?|customers?|vip|partners?)\b/i, 'clients'],
  [/\b(dealers?|distributors?|retailers?|channel)\b/i, 'dealers'],
  [/\b(vendors?|suppliers?)\b/i, 'vendors'],
  [/\b(students?|teachers?|faculty)\b/i, 'students and staff'],
  [/\b(doctors?|mrs?|medical\s+reps?|field\s+(force|staff))\b/i, 'doctors and the field team'],
];

const BRANDS = /\b(boat|portronics|samsung|philips|borosil|prestige|havells|bajaj|usha|lifelong|roxx|la\s+opala|cello|bonjour|larah|hydra|kraft|whirlpool|haier|ifb|skyline|crompton|belkin|milton|tupperware|noise|fire-?boltt|oneplus|realme|xiaomi|jbl|sony|lg|apple|dell|lenovo|vega|safari|american\s+tourister|wildcraft|model|series|sku)\b/i;

const HINGLISH = /[\u0900-\u097F]|\b(chahiye|chaiye|chahie|kitna|kitne|kya|hai|hain|bhej|bhejo|batao|bataiye|bata|dijiye|dijiyega|kijiye|aap|aapka|aapke|mujhe|humein|hume|abhi|nahi|nahin|haan|karna|karo|kar|bhai|ji|lena|dena|rate|kab|kahan|kaise|wala|wali)\b/i;
const isHinglish = (t) => {
  const m = String(t || '').match(new RegExp(HINGLISH.source, 'gi')) || [];
  return /[\u0900-\u097F]/.test(String(t || '')) || m.filter((w) => !/^(rate|ji|kar|bata)$/i.test(w)).length >= 1;
};

const num = (s) => Number(String(s).replace(/,/g, ''));
function scale(n, suffix) {
  const s = String(suffix || '').toLowerCase();
  if (s === 'k' || s === 'thousand') return n * 1000;
  if (s === 'l' || s === 'lakh' || s === 'lac' || s === 'lakhs') return n * 100000;
  if (s === 'cr' || s === 'crore') return n * 10000000;
  return n;
}
const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const HEADCOUNT = /^\s*(employees?|people|persons?|staff|members?|clients?|dealers?|distributors?|guests?|participants?|delegates?|students?|workers?|associates?|recipients?|heads?|ppl)\b/i;
const UNITISH = /^\s*(ml|ltrs?|litres?|liters?|l\b|gms?\b|grams?|kgs?\b|cm|mm|mah|gb|tb|w\b|watts?|inch(es)?|"|hz|mp|oz|pcs\s+box)/i;
const MONEYISH = /^\s*(rs\.?|rupees|inr|₹|\/-|k\b|thousand|lakh|lac|per\s)/i;

const PLURAL = Object.fromEntries(PRODUCTS.map((p) => [p[0], p[1]]));
const PHONE_MODEL = /\b((?:samsung|galaxy|oneplus|realme|redmi|vivo|oppo|iphone|poco|moto|motorola|nokia|xiaomi|lava|itel|tecno|infinix|honor|google\s+pixel)\s*[a-z]{0,3}\s*\d{1,3}[a-z]*(?:\s*(?:5g|4g|pro\+?|plus|ultra|max|lite|fe))?)\b/gi;
function productsIn(text) {
  const out = [];
  for (const [label, , rx] of PRODUCTS) if (rx.test(text)) out.push(label);
  return out;
}

/** Quantities per product. Looks at each short piece of the message (split on lines, commas, "and", plus). */
function parseItems(text) {
  const items = [];
  const pieces = String(text || '').split(/\n|;|,|\band\b|&|\+|\bor\b|\balso\b/i);
  for (const raw of pieces) {
    const seg = raw.trim();
    if (!seg) continue;
    const models = [...seg.matchAll(PHONE_MODEL)].map((m) => m[1].replace(/\s+/g, ' ').trim());
    const labels = models.length ? models : productsIn(seg);
    if (!labels.length) continue;
    let qty = null;
    const qtySeg = seg.replace(PHONE_MODEL, ' ');
    const re = /(?<![A-Za-z])(\d[\d,]*)\s*(k\b)?/gi;
    let m;
    while ((m = re.exec(qtySeg))) {
      const after = qtySeg.slice(m.index + m[0].length);
      const before = qtySeg.slice(Math.max(0, m.index - 12), m.index);
      if (HEADCOUNT.test(after) || MONEYISH.test(after) || UNITISH.test(after) || /(₹|rs\.?|inr|budget|under|upto|up to|above|below)\s*$/i.test(before)) continue;
      const v = scale(num(m[1]), m[2]);
      if (v >= 1 && v <= 100000 && !/^(19|20)\d\d$/.test(m[1])) { qty = v; break; }
    }
    for (const label of (models.length ? labels : labels.slice(0, 1))) {
      const have = items.find((i) => i.product === label);
      if (have) { if (qty && !have.qty) have.qty = qty; } else items.push({ product: label, qty });
    }
  }
  return items;
}

function parseBudget(t) {
  const out = {};
  const n = '([\\d,]+(?:\\.\\d+)?)(?:\\s*(k|thousand|lakhs?|lacs?|l|cr|crore)\\b)?';
  const range = t.match(new RegExp(`(?:₹|rs\\.?|inr)?\\s*${n}\\s*(?:to|-|–|and)\\s*(?:₹|rs\\.?|inr)?\\s*${n}\\s*(?:rs|rupees|per|each|/-|a\\s+piece|ka)?`, 'i'));
  const per = t.match(new RegExp(`(?:₹|rs\\.?|inr)\\s*${n}\\s*(?:/-)?\\s*(?:per|each|a\\s+piece|/\\s*(?:pc|piece|head|person))`, 'i')) ||
    t.match(new RegExp(`${n}\\s*(?:rs|rupees|₹)?\\s*(?:per|each|a\\s+piece|/\\s*(?:pc|piece|head|person))`, 'i'));
  const under = t.match(new RegExp(`(?:under|upto|up\\s+to|below|within|max(?:imum)?)\\s*(?:₹|rs\\.?|inr)?\\s*${n}`, 'i'));
  const budget = t.match(new RegExp(`budget\\D{0,20}${n}`, 'i'));
  const total = t.match(new RegExp(`(?:total|overall|in\\s+all)\\D{0,15}(?:₹|rs\\.?|inr)?\\s*${n}`, 'i'));
  if (total) { const x = scale(num(total[1]), total[2]); if (x >= 1000) out.budgetTotal = x; }
  if (range && /budget|₹|rs|rupee|inr|per|each|k\b/i.test(t)) {
    const a = scale(num(range[1]), range[2] || range[4]);
    const b = scale(num(range[3]), range[4]);
    if (a >= 20 && b >= a && b < 10000000) { out.budgetMin = a; out.budgetMax = b; return out; }
  }
  const one = per || under || budget;
  if (one && !out.budgetTotal) {
    const x = scale(num(one[1]), one[2]);
    if (x >= 20 && x < 10000000) out.budgetMax = x;
  }
  return out;
}

function parseDate(t) {
  const m =
    t.match(/\b(?:by|before|on|till|until|latest\s+by|need\s+it\s+by|required\s+by|delivery\s+(?:by|on))\s+((?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}|[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?|diwali|dhanteras|new\s*year|christmas|holi|rakhi|next\s+(?:week|month)|end\s+of\s+(?:the\s+)?(?:week|month)|tomorrow|this\s+(?:week|month)))/i) ||
    t.match(/\bwithin\s+(\d{1,3}\s*(?:days?|weeks?))/i) ||
    t.match(/\b(urgent(?:ly)?|asap|immediately|this\s+week)\b/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : null;
}

function parseCity(t, asking) {
  for (const c of CITIES) if (new RegExp(`\\b${c}\\b`, 'i').test(t)) return c === 'Gurgaon' ? 'Gurugram' : c === 'Bangalore' ? 'Bengaluru' : c;
  const m = t.match(/\b(?:deliver(?:y|ed)?\s+(?:in|to|at)|ship(?:ped)?\s+to|location|city)\s*(?:is|:)?\s*([A-Z][a-zA-Z]{2,20}(?:\s[A-Z][a-zA-Z]{2,20})?)/);
  if (m) return m[1];
  if (asking === 'cityDate' && /^[A-Za-z ]{3,30}$/.test(t.trim()) && !PRODUCT_ANY.test(t) && t.trim().split(/\s+/).length <= 3) return t.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  return null;
}

function parseCompany(t) {
  const m =
    t.match(/\b([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3}\s+(?:Pvt\.?\s*Ltd\.?|Private\s+Limited|Limited|Ltd\.?|LLP|Technologies|Solutions|Industries|Enterprises|Traders|Pharma|Foods|Motors|Infotech|Group|Hospital|Bank|Hotels?|University|School))\b/) ||
    t.match(/\b(?:i\s+am\s+from|we\s+are|this\s+is|calling\s+from|from|company\s+(?:name\s+)?is|at)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})(?=[,.\n!]|$|\s+(?:and|we|i|need|require|looking))/);
  return m ? m[1].trim() : null;
}

/** What a reader model understood when the plain rules found nothing: { product, qty }. Folded in like any other reading. */
function applyHint(got, hint) {
  if (!hint) return got;
  if (!got.items && hint.product) got.items = [{ product: hint.product, qty: hint.qty || null }];
  if (!got.qty && hint.qty && !(got.items || []).some((i) => i.qty)) got.qty = hint.qty;
  return got;
}

/** Everything we can read out of one message. `asking` is the thing we asked last. */
function parse(text, asking) {
  const t = stripUrls(text).trim();
  const out = {};

  const items = parseItems(t);
  if (items.length) out.items = items;
  else if (PRODUCT_ANY.test(t)) out.items = productsIn(t).slice(0, 4).map((p) => ({ product: p, qty: null }));

  const head = t.match(/\b(\d[\d,]*)\s*(?:\+\s*)?(employees?|people|persons?|staff|members?|clients?|dealers?|distributors?|guests?|participants?|delegates?|students?|workers?|associates?|recipients?|heads?)\b/i);
  if (head) {
    const v = num(head[1]);
    if (v >= 1 && v <= 100000) out.headcount = v;
  }
  if (/\b(each|every|per)\s+(model|item|product|variant)\b|\bof\s+each\b/i.test(t)) out.each = true;
  const generalQty = t.match(/\b(\d[\d,]*)\s*(?:pcs?|pieces?|no['’`]?s\b|nos\.?|no\.|numbers?|units?|sets?|gifts?|boxes|cartons?)(?![a-z])/i) || t.match(/\b(?:qty|quantity|total|need|require|want)\D{0,12}(\d[\d,]*)\b/i);
  if (generalQty) {
    const v = num(generalQty[1]);
    if (v >= 1 && v <= 100000) out.qty = v;
  }
  if ((asking === 'qty' || asking === 'qty+budget') && !out.qty && !out.items) {
    const bare = t.match(/^\s*(\d[\d,]*)\s*(?:only|pcs?|pieces?|each|no['’`]?s|nos)?\s*[.!]?\s*$/i);
    if (bare) {
      const v = num(bare[1]);
      if (asking === 'qty' || v <= 500) out.qty = v;
      else out.budgetMax = v;
    }
  }

  Object.assign(out, parseBudget(t));
  if (asking === 'budget' && out.budgetMax === undefined && out.budgetTotal === undefined) {
    const bare = t.match(/^\s*(?:₹|rs\.?)?\s*([\d,]+(?:\.\d+)?)\s*(?:\s*(k|thousand|lakhs?|lacs?|l)\b)?\s*(?:rs|rupees|per piece|each|\/-)?\s*[.!]?\s*$/i);
    if (bare) {
      const x = scale(num(bare[1]), bare[2]);
      if (x >= 20) out.budgetMax = x;
    }
  }

  if ((asking === 'budget' || asking === 'qty+budget') && out.budgetMax === undefined && out.budgetTotal === undefined && out.items === undefined) {
    const rg = t.match(/(\d[\d,]*)\s*(k)?\s*(?:to|-|\u2013|and)\s*(\d[\d,]*)\s*(k)?/i);
    if (rg) {
      const a = scale(num(rg[1]), rg[2] || rg[4]);
      const b = scale(num(rg[3]), rg[4]);
      if (a >= 20 && b >= a && b < 10000000) { out.budgetMin = a; out.budgetMax = b; }
    }
  }
  for (const [rx, label] of OCCASIONS) if (rx.test(t)) { out.occasion = label; break; }
  for (const [rx, label] of AUDIENCES) if (rx.test(t)) { out.audience = label; break; }
  const city = parseCity(t, asking);
  if (city) out.city = city;
  const date = parseDate(t);
  if (date) out.date = date;
  if (/\b(no|without|plain)\s+(logo|brand(ing)?|print(ing)?)\b|\b(plain|unbranded)\b/i.test(t)) out.branding = 'plain, no branding';
  else if (/\b(logo|brand(ed|ing)|print(ed|ing)?|engrav\w+|custom\w*|personali[sz]ed|company\s+name)\b/i.test(t)) out.branding = 'with their branding';
  else if (asking === 'branding') {
    if (/^\s*(yes|yeah|yep|haan|ha|sure|needed|required)\b/i.test(t)) out.branding = 'with their branding';
    else if (/^\s*(no|nope|nahi|not needed|not required)\b/i.test(t)) out.branding = 'plain, no branding';
  }
  const company = parseCompany(t);
  if (company) out.company = company;
  const brand = t.match(BRANDS);
  if (brand) out.exact = brand[0];
  else if (asking === 'exact' && out.budgetMax === undefined && out.budgetTotal === undefined && !out.qty && !out.items) {
    out.exact = /^\s*(no|nope|nahi|not sure|don'?t know|any|suggest|you suggest|your choice)\b/i.test(t) ? 'open to suggestions' : t.trim().slice(0, 60);
  }
  return out;
}

// ---- answers to the questions people ask, taken from what the website says ----
const KB = [
  ['wholesale', /\b(wholesale|bulk|dealer|distributor|reseller|resale|trade\s+price)\b/i,
    () => 'Yes sir, we supply in bulk and wholesale all over India. Please tell me the product and how many pieces, our team will send you the best rate.'],
  ['moq', /\b(moq|minimum\s+(order|quantity|qty)|min\.?\s*qty|kitne\s+se\s+start)\b/i,
    () => 'Sir, most gifting orders start from 25 to 50 pieces. The exact minimum depends on the product and brand, our team will confirm it for you.'],
  ['gst', /\b(gst|invoice|bill|tax)\b/i,
    () => 'Yes sir, GST invoice is given with every order, in your company name. Please share your company name and GSTIN when you confirm the order.'],
  ['brand', /\b(logo|brand(ed|ing)?|print(ing|ed)?|engrav\w+|custom\w*|personali[sz]ed|packag\w+|gift\s?box)\b.*\?|\b(can|do)\s+you\b.*\b(logo|custom\w*|print\w*|brand\w*)\b/i,
    () => 'Sir, our team will confirm that along with the quote, it depends on the product.'],
  ['delivery', /\b(deliver(y|ed)?|dispatch|ship(ping|ped)?|lead\s+time|how\s+(soon|long)|kitne\s+din|time\s+lagega|all\s+india|pan\s+india)\b/i,
    () => 'We deliver all over India from Chandigarh sir. Time depends on the product, quantity and season, our team will confirm it along with the quote.'],
  ['price', /\b(price|prices|rate|rates|cost|pricing|how\s+much|kitne\s+ka|discount|best\s+price|quotation|quote)\b/i,
    () => 'Bulk rate depends on the product and quantity sir. Once you share the items, quantity and budget, our team will send the rate here only.'],
  ['catalog', /\b(catalog(ue)?|website|brochure|pdf|link|options|ideas|models)\b/i,
    () => 'You can see everything on corporategiftingindia.co sir, brand wise, category wise or budget wise. Tell me what you need and our team will send the best options as per your budget.'],
  ['brands', /\b(brands?|authori[sz]ed|genuine|original|warranty)\b/i,
    () => 'We are authorised partner for 61 brands sir, like boAt, Portronics, Samsung, Philips, Borosil, Prestige, Havells, Bajaj and Usha. All products are genuine with brand warranty.'],
  ['giftcard', /\b(gift\s?cards?|e-?gift|vouchers?|amazon|flipkart|myntra)\b/i,
    () => 'Yes sir, we also have e-gift cards of 20+ brands like Flipkart, Amazon and Myntra. You can add them along with a physical gift.'],
  ['sample', /\b(samples?|demo|trial)\b/i,
    () => 'I will check with our team about a sample for this product and let you know sir.'],
  ['payment', /\b(payment|advance|credit|terms|upi|cheque|neft)\b/i,
    () => 'Payment terms will be confirmed by our team along with the quotation sir.'],
  ['location', /\b(location|address|pin|map|kahan|kidhar|shop\s+(ka|kahan)|where\s+(are|is)|office)\b/i,
    () => 'We are at SCF-4, Sector 19D, Chandigarh sir. Our team will send you the location pin here.'],
  ['who', /\b(who\s+are\s+you|located|about\s+(you|your\s+company))\b/i,
    () => 'This is Nalanda Enterprises sir, Sector 19D, Chandigarh. We are doing bulk gifting supply all over India for the last 12 years.'],
  ['call', /\b(call\s+me|phone\s+call|talk\s+to|speak\s+to|callback|call\s+back)\b/i,
    () => 'Sure sir, our team will call you. Calling time is 11 AM to 7 PM, Monday to Saturday.'],
];

function answerFor(text, site) {
  const t = String(text || '');
  if (!/[?]|\b(do|can|is|are|what|which|how|kya|kitna|kitne|please\s+(tell|share|send)|need\s+to\s+know|want\s+to\s+know)\b/i.test(t) && t.split(/\s+/).length > 14) return null;
  for (const [key, rx, fn] of KB) if (rx.test(t)) return { key, text: fn().replace(/corporategiftingindia\.co/g, site || 'corporategiftingindia.co') };
  return null;
}

// ---- what we still need and how we ask ----
const ASKS = {
  what: ['Which products are you looking for sir? Category is also fine, like earbuds, bottles, bags, dinner sets or home appliances.',
    'Which product do you need sir? It can be one or a few, or just the category.'],
  qty: (meta) => {
    const open = (meta.have.items || []).filter((i) => !i.qty);
    const hi = meta.lang === 'hi';
    if (open.length >= 2) return hi ? `Har ek ke kitne pieces chahiye? Jaise ${open.slice(0, 2).map((i) => `${PLURAL[i.product] || i.product} 100`).join(' aur ')}.` : `How many pieces of each do you need? Like ${open.slice(0, 2).map((i) => `${PLURAL[i.product] || i.product} 100`).join(' and ')}.`;
    if (open.length === 1) return hi ? `${PLURAL[open[0].product] || open[0].product} kitne chahiye?` : `How many ${PLURAL[open[0].product] || open[0].product} do you need?`;
    return hi ? 'Total kitne pieces chahiye?' : 'How many pieces do you need in total?';
  },
  budget: ['What budget per piece are you thinking of sir? Rough range is fine.',
    'Roughly what budget per piece sir?'],
  who: ['Is it for employees, clients or dealers sir? Any occasion like Diwali or joining kit?',
    'Who are the gifts for sir, and for which occasion?'],
  cityDate: ['Which city should we deliver to sir, and by what date do you need it?',
    'Where should we deliver sir, and by which date?'],
  exact: ['Any particular brand or model in mind, or should we suggest as per your budget?',
    'Is there any specific brand or model you want sir, or shall we suggest as per your budget?'],
};
const ASKS_HI = {
  what: ['Aapko kaunse products chahiye sir? Category bata dijiye bhi chalega, jaise earbuds, bottles, bags, dinner set ya home appliances.'],
  budget: ['Per piece budget kitna rakha hai sir? Rough range bata dijiye.'],
  who: ['Ye employees, clients ya dealers ke liye hai sir? Koi occasion hai, jaise Diwali?'],
  cityDate: ['Delivery kis city mein karni hai sir, aur kab tak chahiye?'],
  exact: ['Koi particular brand ya model dekha hai, ya aapke budget ke hisaab se hum suggest karein?'],
};

function nextAsks(meta) {
  const h = meta.have;
  const asked = (k) => (meta.asked || []).filter((x) => x === k).length;
  const items = h.items || [];
  const hasQty = h.qty || h.headcount || (items.length && items.every((i) => i.qty));
  if (items.length && hasQty) return []; // product and quantity are enough, the team asks for the rest while quoting
  const order = [];
  if (!items.length) order.push('what');
  if (!hasQty) order.push('qty');
  if (h.budgetMax === undefined && h.budgetTotal === undefined) order.push('budget');
  if (items.length && !h.exact) order.push('exact');
  return order.filter((k) => asked(k) < (k === 'exact' ? 1 : 2));
}

const pickAsk = (meta, k) => (typeof ASKS[k] === 'function' ? ASKS[k](meta) : v(`${meta.seed}|${k}|${(meta.asked || []).length}`, meta.lang === 'hi' && ASKS_HI[k] ? ASKS_HI[k] : ASKS[k]));
const lower1 = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function plural(n, w) { return `${n} ${w}${n === 1 ? '' : 's'}`; }

function itemLine(h) {
  const items = h.items || [];
  if (!items.length) return '';
  return items.map((i) => (i.qty ? `${i.qty} ${PLURAL[i.product] || i.product}` : PLURAL[i.product] || i.product)).join(', ');
}

function summary(meta) {
  const h = meta.have || {};
  const bits = [];
  if ((h.items || []).length) bits.push(`items: ${itemLine(h)}`);
  else if (meta.source === 'picture') bits.push('items: as per the picture they shared');
  if (h.qty && !(h.items || []).some((i) => i.qty)) bits.push(`quantity: ${h.qty}`);
  if (h.headcount) bits.push(`for about ${h.headcount} ${h.audience || 'people'}`);
  if (h.budgetMin !== undefined) bits.push(`budget: ${inr(h.budgetMin)} to ${inr(h.budgetMax)} per piece`);
  else if (h.budgetMax !== undefined) bits.push(`budget: around ${inr(h.budgetMax)} per piece`);
  if (h.budgetTotal !== undefined) bits.push(`total budget: ${inr(h.budgetTotal)}`);
  if (h.occasion) bits.push(`occasion: ${h.occasion}`);
  if (h.audience && !h.headcount) bits.push(`for: ${h.audience}`);
  if (h.city) bits.push(`city: ${h.city}`);
  if (h.date) bits.push(`needed: ${h.date}`);
  if (h.exact) bits.push(`product preference: ${h.exact}`);
  if (h.askedAvail) bits.push('asked if it is available');
  if (h.locationAsked) bits.push('asked for our shop location, please send the pin');
  if (h.branding) bits.push(`gifts ${h.branding}`);
  if (h.company) bits.push(`company: ${h.company}`);
  return bits.join(', ') || 'details not shared yet';
}

/** A short, natural line that shows we understood what was just said. */
function acknowledge(got, meta) {
  const h = meta.have;
  const named = (i) => (i.qty ? `${i.qty} ${PLURAL[i.product] || i.product}` : PLURAL[i.product] || i.product);
  let head = '';
  if (got.items && got.items.length) head = got.items.map(named).join(' and ');
  else if (got.qty) head = plural(got.qty, 'piece');
  else if (got.headcount) head = `gifts for about ${got.headcount} ${h.audience || 'people'}`;
  const tail = [];
  if (got.occasion) tail.push(`for ${got.occasion}`);
  if (got.budgetMin !== undefined) tail.push(`${inr(got.budgetMin)} to ${inr(got.budgetMax)} each`);
  else if (got.budgetMax !== undefined) tail.push(`around ${inr(got.budgetMax)} each`);
  else if (got.budgetTotal !== undefined) tail.push(`${inr(got.budgetTotal)} in total`);
  if (got.city && got.date) tail.push(`delivery to ${got.city} by ${got.date}`);
  else if (got.city) tail.push(`delivery to ${got.city}`);
  else if (got.date) tail.push(`needed ${got.date}`);
  if (!head && !tail.length) return '';
  const lead = head ? `${meta.lang === 'hi' ? 'Theek hai sir' : 'Okay sir'}, ${head}` : 'Noted sir';
  return `${lead}${tail.length ? ', ' + tail.join(', ') : ''}. `;
}

const OPENERS = {
  text: [
    'Hello sir, thanks for contacting Nalanda Enterprises. ',
    'Hi sir, welcome to Nalanda Enterprises. ',
  ],
  picture: ['Hello sir, thanks for contacting Nalanda Enterprises. Received your picture. '],
  voice: ['Hello sir, thanks for contacting Nalanda Enterprises. I am not able to play voice messages here, please type it. '],
  document: ['Hello sir, thanks for contacting Nalanda Enterprises. Received your file. '],
};
const OPENERS_HI = {
  text: ['Namaste sir, Nalanda Enterprises mein aapka swagat hai. ', 'Hello sir, Nalanda Enterprises se baat ho rahi hai. '],
  picture: ['Namaste sir, Nalanda Enterprises mein aapka swagat hai. Aapki picture mil gayi. '],
  voice: ['Namaste sir, Nalanda Enterprises mein aapka swagat hai. Yahan voice message sun nahi sakte, please type kar dijiye. '],
  document: ['Namaste sir, Nalanda Enterprises mein aapka swagat hai. Aapki file mil gayi. '],
};

function mergeInto(meta, got) {
  for (const k of Object.keys(got)) {
    if (got[k] === undefined || got[k] === null) continue;
    if (k === 'items') {
      meta.have.items = meta.have.items || [];
      for (const it of got.items) {
        const cur = meta.have.items.find((x) => x.product === it.product);
        if (cur) { if (it.qty && !cur.qty) cur.qty = it.qty; } else meta.have.items.push({ ...it });
      }
    } else if (meta.have[k] === undefined) meta.have[k] = got[k];
  }
  if (got.each && got.qty && (meta.have.items || []).length) {
    for (const it of meta.have.items) if (!it.qty) it.qty = got.qty;
    delete meta.have.qty;
  }
  delete meta.have.each;
  // one product, no quantity, but a headcount: they most likely want one per person, we confirm with the team
  const items = meta.have.items || [];
  if (items.length === 1 && !items[0].qty && (meta.have.qty || meta.have.headcount)) items[0].qty = meta.have.qty || meta.have.headcount;
  if (items.length && meta.have.qty && items.every((i) => i.qty)) delete meta.have.qty;
}

function finish(meta, lead = '') {
  const big = totalQty(meta.have) >= BIG_ORDER;
  const hi = meta.lang === 'hi';
  const what = itemLine(meta.have);
  const text =
    (lead || '') +
    (hi
      ? (what ? `Ji sir, ${what} note kar liya. ` : 'Theek hai sir, note kar liya. ') + 'Main check karke best price yahin share karta hoon, hamari team bhi aapko jaldi message karegi.' + (big ? ' Hamari team aapko 11 AM se 7 PM ke beech, Monday se Saturday call bhi karegi.' : '')
      : (what ? `Yes sir, noted: ${what}. ` : 'Okay sir, noted. ') + 'I am checking this and will share the best price with you here shortly, our team will also message you.' + (big ? ' Our team will also call you between 11 AM and 7 PM, Monday to Saturday.' : ''));
  return { text, meta, done: true, big, summary: summary(meta) };
}

function totalQty(h) {
  const fromItems = (h.items || []).reduce((s, i) => s + (i.qty || 0), 0);
  return fromItems || h.qty || h.headcount || 0;
}

function composeAsk(meta, asks) {
  const pick = asks.slice(0, 2);
  meta.asked.push(...pick);
  if (pick.length === 2 && pick[0] === 'what' && pick[1] === 'qty') return meta.lang === 'hi' ? 'Aapko kaunse products chahiye sir, aur lagbhag kitne pieces?' : 'Which products are you looking for sir, and roughly how many pieces do you need?';
  if (pick.length === 2 && pick[0] === 'qty' && pick[1] === 'budget') {
    const open = (meta.have.items || []).filter((i) => !i.qty);
    return open.length >= 2 ? `${pickAsk(meta, 'qty')} ${meta.lang === 'hi' ? 'Aur per piece budget kitna rakha hai?' : 'And what budget per piece are you thinking of?'}` : meta.lang === 'hi' ? 'Kitne pieces chahiye aur per piece budget kitna rakha hai sir?' : 'How many pieces do you need and what budget per piece are you thinking of sir?';
  }
  if (pick.length === 2) return `${pickAsk(meta, pick[0])} ${meta.lang === 'hi' ? 'Aur ' : 'And '}${lower1(pickAsk(meta, pick[1]))}`;
  return pickAsk(meta, pick[0]);
}

/** Start the chat. Returns { text, meta, done }. */
function start(body, source, seed = '', site = '', hint = null) {
  const meta = { source: source || 'text', have: {}, asked: [], turns: 0, pics: 1, seed, first: String(body || '').slice(0, 200), module: 'gifting', site };
  meta.lang = isHinglish(body) ? 'hi' : 'en';
  const got = applyHint(parse(body, null), hint);
  mergeInto(meta, got);
  const ans = answerFor(body, site);
  if (ans && ans.key === 'location') meta.have.locationAsked = true;
  const OP = meta.lang === 'hi' ? OPENERS_HI : OPENERS;
  let text = v(seed, OP[meta.source] || OP.text);
  if (meta.source === 'voice') {
    meta.asked.push('what', 'qty');
    return { text: text + (meta.lang === 'hi' ? 'Aap likh kar bata dijiye kaunsa product chahiye, kitne pieces aur budget kitna hai.' : 'Please type which gifts you are looking for, how many pieces and your rough budget.'), meta, done: false };
  }
  if (meta.source === 'document') {
    meta.asked.push('what');
    return { text: text + (meta.lang === 'hi' ? 'Ek line mein bata dijiye kaunsa product aur kitne pieces chahiye.' : 'Please tell me in one line which product you need and how many pieces.'), meta, done: false };
  }
  if (ans) text += ans.text + ' ';
  text += acknowledge(got, meta);
  const asks = nextAsks(meta);
  if (!asks.length) return finish(meta, text);
  text += (meta.source === 'picture' && meta.lang !== 'hi' ? 'So that I can help you properly, ' + lower1(composeAsk(meta, asks)) : composeAsk(meta, asks));
  return { text, meta, done: false };
}

/** Take the customer's next message. Returns { text, meta, done }. */
function step(meta, body, hint = null) {
  meta.turns = (meta.turns || 0) + 1;
  if (isHinglish(body)) meta.lang = 'hi';
  const asked = meta.asked || [];
  // We often ask two things at once. A short answer belongs to the first one that is still open.
  const h0 = meta.have;
  const open = (k) =>
    k === 'qty' ? !(h0.qty || h0.headcount || (h0.items || []).some((i) => i.qty))
      : k === 'budget' ? h0.budgetMax === undefined && h0.budgetTotal === undefined
        : k === 'exact' ? !h0.exact
          : true;
  const lastTwo = asked.slice(-2);
  let asking = lastTwo.find(open) || asked[asked.length - 1] || null;
  if (lastTwo.includes('qty') && lastTwo.includes('budget') && open('qty') && open('budget')) asking = 'qty+budget';
  const got = applyHint(parse(body, asking), hint);
  mergeInto(meta, got);
  const ans = answerFor(body, meta.site);
  if (ans && ans.key === 'location') meta.have.locationAsked = true;
  const ack = acknowledge(got, meta);
  const asks = nextAsks(meta);
  const heard = Object.keys(got).length > 0;
  // two messages in a row that we could not make sense of: stop quizzing the customer, a person will take it from here
  if (!heard && !ans && /\b(available|availability|in stock|stock|milega|mil jayega|hai kya)\b/i.test(body)) {
    meta.have.askedAvail = true;
    return finish(meta, meta.lang === 'hi' ? 'Zaroor sir, availability hamari team se check karwa leta hoon. ' : 'Sure sir, let me have our team check the availability. ');
  }
  meta.misses = heard || ans ? 0 : (meta.misses || 0) + 1;
  if (meta.misses >= 2) return finish(meta, '');
  if (asks.length === 0 || asked.length >= MAX_ASKS || meta.turns >= MAX_TURNS) return finish(meta, (ans ? ans.text + ' ' : '') + ack);
  const known = (meta.have.items || []).length > 0 || meta.have.qty;
  const lead = (ans ? ans.text + ' ' : '') + (ack || (!heard && !ans ? (known ? (meta.lang === 'hi' ? 'Ji sir. ' : 'Okay sir. ') : meta.lang === 'hi' ? 'Sorry sir, samajh nahi aaya. ' : meta.turns % 2 ? 'Sorry sir, I did not get that. ' : 'Sorry sir, please say that once more. ') : ''));
  return { text: lead + composeAsk(meta, asks), meta, done: false };
}

/** A plain hello with nothing in it yet. */
function greeting(seed, text = '') {
  if (isHinglish(text)) {
    return v(seed, ['Namaste sir, bataiye main aapki kya help kar sakta hoon?', 'Hello sir, bataiye kya help chahiye?']);
  }
  return v(seed, ['Hi sir, how may I help you?', 'Hello sir, how can I help you?', 'Hi sir, tell me how I can help you.']);
}

module.exports = { start, step, parse, summary, finish, greeting, answerFor, PRODUCT_ANY, GIFT_WORDS, BIG_ORDER };
