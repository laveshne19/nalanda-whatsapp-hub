'use strict';

// Corporate gifting chat for the number that serves corporategiftingindia.co.
// Rule based like the rest of the hub: nothing a customer writes is sent anywhere.
// It reads what the customer says (one product or many, quantities, budget, occasion, city, date, branding),
// answers common questions from what the website says, asks only for what is still missing, and then
// hands a clear summary to the team. Wording rule: sounds like a person from the shop, no em dashes.

const { pickVariant: v } = require('./humanize');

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

const BRANDS = /\b(boat|portronics|samsung|philips|borosil|prestige|havells|bajaj|usha|lifelong|cello|bonjour|larah|hydra|kraft|whirlpool|haier|ifb|skyline|crompton|belkin|milton|tupperware|noise|fire-?boltt|oneplus|realme|xiaomi|jbl|sony|lg|apple|dell|lenovo|vega|safari|american\s+tourister|wildcraft|model|series|sku)\b/i;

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
      if (HEADCOUNT.test(after) || MONEYISH.test(after) || /(₹|rs\.?|inr|budget|under|upto|up to|above|below)\s*$/i.test(before)) continue;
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

/** Everything we can read out of one message. `asking` is the thing we asked last. */
function parse(text, asking) {
  const t = String(text || '').trim();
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
  const generalQty = t.match(/\b(\d[\d,]*)\s*(?:pcs?|pieces?|nos\.?|units?|sets?|gifts?)\b/i) || t.match(/\b(?:qty|quantity|total|need|require|want)\D{0,12}(\d[\d,]*)\b/i);
  if (generalQty) {
    const v = num(generalQty[1]);
    if (v >= 1 && v <= 100000) out.qty = v;
  }
  if ((asking === 'qty' || asking === 'qty+budget') && !out.qty && !out.items) {
    const bare = t.match(/^\s*(\d[\d,]*)\s*(?:only|pcs?|pieces?|each|nos)?\s*[.!]?\s*$/i);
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
    () => 'Yes, we supply in bulk and wholesale across India. Tell me the products and how many units, and our team will share the best price with you.'],
  ['moq', /\b(moq|minimum\s+(order|quantity|qty)|min\.?\s*qty|kitne\s+se\s+start)\b/i,
    () => 'Most corporate gifting orders start from 25 to 50 units. The exact minimum depends on the product and brand, and our team will confirm it for what you need.'],
  ['gst', /\b(gst|invoice|bill|tax)\b/i,
    () => 'Yes, every order comes with a GST invoice from Nalanda Enterprises in your company name. We will need your company name and GSTIN when the order is confirmed.'],
  ['brand', /\b(logo|brand(ed|ing)?|print(ing|ed)?|engrav\w+|custom\w*|personali[sz]ed|packag\w+|gift\s?box)\b.*\?|\b(can|do)\s+you\b.*\b(logo|custom\w*|print\w*|brand\w*)\b/i,
    () => 'We can discuss branding and customisation. What is possible depends on the product, so our team confirms the options, cost and time when they send the quote.'],
  ['delivery', /\b(deliver(y|ed)?|dispatch|ship(ping|ped)?|lead\s+time|how\s+(soon|long)|kitne\s+din|time\s+lagega|all\s+india|pan\s+india)\b/i,
    () => 'We deliver across India from our Chandigarh base. The delivery time depends on the product, the quantity and the season, so our team confirms it with the quote.'],
  ['price', /\b(price|prices|rate|rates|cost|pricing|how\s+much|kitne\s+ka|discount|best\s+price|quotation|quote)\b/i,
    () => 'Bulk prices depend on the product and the quantity, so I will not guess a number here. Once I know the items, quantity and your budget, our team shares dealer pricing with you right here.'],
  ['catalog', /\b(catalog(ue)?|website|brochure|pdf|link|options|ideas|models)\b/i,
    () => 'You can browse everything at corporategiftingindia.co by brand, category or budget. If you tell me what you have in mind, I will have our team send the best options for your budget.'],
  ['brands', /\b(brands?|authori[sz]ed|genuine|original|warranty)\b/i,
    () => 'We are an authorised partner for 61 brands, including boAt, Portronics, Samsung, Philips, Borosil, Prestige, Havells, Bajaj and Usha, so the products are genuine with the brand warranty.'],
  ['giftcard', /\b(gift\s?cards?|e-?gift|vouchers?|amazon|flipkart|myntra)\b/i,
    () => 'Yes, we also have e-gift cards from more than 20 brands such as Flipkart, Amazon and Myntra. They work well as an add-on with a physical gift.'],
  ['sample', /\b(samples?|demo|trial)\b/i,
    () => 'I will ask our team about a sample for your product and let you know.'],
  ['payment', /\b(payment|advance|credit|terms|upi|cheque|neft)\b/i,
    () => 'Our team confirms the payment terms along with the quotation.'],
  ['location', /\b(location|address|pin|map|kahan|kidhar|shop\s+(ka|kahan)|where\s+(are|is)|office)\b/i,
    () => 'We are at SCF-4, Sector 19D, Chandigarh. I will ask our team to send you the location pin here.'],
  ['who', /\b(who\s+are\s+you|located|about\s+(you|your\s+company))\b/i,
    () => 'We are Nalanda Enterprises, an authorised corporate gifting partner based in Sector 19D, Chandigarh, with 12 years of bulk gifting across India.'],
  ['call', /\b(call\s+me|phone\s+call|talk\s+to|speak\s+to|callback|call\s+back)\b/i,
    () => 'Of course, I will ask our gifting team to call you. Calls are between 11 AM and 7 PM, Monday to Saturday.'],
];

function answerFor(text) {
  const t = String(text || '');
  if (!/[?]|\b(do|can|is|are|what|which|how|kya|kitna|kitne|please\s+(tell|share|send)|need\s+to\s+know|want\s+to\s+know)\b/i.test(t) && t.split(/\s+/).length > 14) return null;
  for (const [key, rx, fn] of KB) if (rx.test(t)) return { key, text: fn() };
  return null;
}

// ---- what we still need and how we ask ----
const ASKS = {
  what: ['Which products are you looking for? A category like earbuds, bottles, bags, dinner sets or home appliances is fine.',
    'Which products do you need? It can be one product or a few, or just a category.'],
  qty: (meta) => {
    const open = (meta.have.items || []).filter((i) => !i.qty);
    if (open.length >= 2) return `How many pieces of each do you need? For example ${open.slice(0, 2).map((i) => `${PLURAL[i.product] || i.product} 100`).join(' and ')}.`;
    if (open.length === 1) return `How many ${PLURAL[open[0].product] || open[0].product} do you need?`;
    return 'How many pieces do you need in total?';
  },
  budget: ['What budget per piece are you comfortable with? A rough range is fine.',
    'Roughly what budget per gift do you have in mind?'],
  who: ['Is this for employees, clients or dealers, and is there an occasion like Diwali or a joining kit?',
    'Who are the gifts for, and what is the occasion?'],
  cityDate: ['Which city should we deliver to, and by when do you need them?',
    'Where should the gifts be delivered, and by what date?'],
  exact: ['Do you have a particular brand or model in mind, or should we suggest options within your budget?',
    'Is there a specific brand or model you want, or shall we suggest what fits your budget?'],
};

function nextAsks(meta) {
  const h = meta.have;
  const asked = (k) => (meta.asked || []).filter((x) => x === k).length;
  const items = h.items || [];
  const hasQty = h.qty || h.headcount || (items.length && items.every((i) => i.qty));
  const order = [];
  if (!items.length) order.push('what');
  if (!hasQty) order.push('qty');
  if (h.budgetMax === undefined && h.budgetTotal === undefined) order.push('budget');
  if (items.length && !h.exact) order.push('exact');
  return order.filter((k) => asked(k) < (k === 'exact' ? 1 : 2));
}

const pickAsk = (meta, k) => (typeof ASKS[k] === 'function' ? ASKS[k](meta) : v(`${meta.seed}|${k}|${(meta.asked || []).length}`, ASKS[k]));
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
  const lead = head ? `Got it, ${head}` : 'Noted';
  return `${lead}${tail.length ? ', ' + tail.join(', ') : ''}. `;
}

const OPENERS = {
  text: [
    'Hello, thank you for contacting Nalanda Enterprises for corporate gifting. ',
    'Hi, thanks for reaching out to our corporate gifting team at Nalanda Enterprises. ',
  ],
  picture: ['Hello, thank you for contacting Nalanda Enterprises for corporate gifting. Thanks for sharing the picture. '],
  voice: ['Hello, thank you for contacting Nalanda Enterprises for corporate gifting. Sorry, I cannot listen to voice messages here. '],
  document: ['Hello, thank you for contacting Nalanda Enterprises for corporate gifting. I have received your file. '],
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
  const text =
    (lead || '') +
    'Thank you, that gives me a clear picture. ' +
    'I am passing this to our gifting team now so they can put together options and pricing for you, and they will reply here shortly.' +
    (big ? ' Since this is a larger order, someone from our team will also call you between 11 AM and 7 PM, Monday to Saturday.' : '');
  return { text, meta, done: true, big, summary: summary(meta) };
}

function totalQty(h) {
  const fromItems = (h.items || []).reduce((s, i) => s + (i.qty || 0), 0);
  return fromItems || h.qty || h.headcount || 0;
}

function composeAsk(meta, asks) {
  const pick = asks.slice(0, 2);
  meta.asked.push(...pick);
  if (pick.length === 2 && pick[0] === 'what' && pick[1] === 'qty') return 'Which products are you looking for, and roughly how many pieces do you need?';
  if (pick.length === 2 && pick[0] === 'qty' && pick[1] === 'budget') {
    const open = (meta.have.items || []).filter((i) => !i.qty);
    return open.length >= 2 ? `${pickAsk(meta, 'qty')} And what budget per piece are you thinking of?` : 'How many pieces do you need, and what budget per piece are you thinking of?';
  }
  if (pick.length === 2) return `${pickAsk(meta, pick[0])} And ${lower1(pickAsk(meta, pick[1]))}`;
  return pickAsk(meta, pick[0]);
}

/** Start the chat. Returns { text, meta, done }. */
function start(body, source, seed = '') {
  const meta = { source: source || 'text', have: {}, asked: [], turns: 0, pics: 1, seed, first: String(body || '').slice(0, 200), module: 'gifting' };
  const got = parse(body, null);
  mergeInto(meta, got);
  const ans = answerFor(body);
  if (ans && ans.key === 'location') meta.have.locationAsked = true;
  let text = v(seed, OPENERS[meta.source] || OPENERS.text);
  if (meta.source === 'voice') {
    meta.asked.push('what', 'qty');
    return { text: text + 'Could you type what gifts you are looking for, how many pieces and your rough budget? Then I can help you quickly.', meta, done: false };
  }
  if (meta.source === 'document') {
    meta.asked.push('what');
    return { text: text + 'Could you tell me in a line which gifts you need and how many pieces?', meta, done: false };
  }
  if (ans) text += ans.text + ' ';
  text += acknowledge(got, meta);
  const asks = nextAsks(meta);
  if (!asks.length) return finish(meta, text);
  text += (meta.source === 'picture' ? 'So I can help you properly, ' + lower1(composeAsk(meta, asks)) : composeAsk(meta, asks));
  return { text, meta, done: false };
}

/** Take the customer's next message. Returns { text, meta, done }. */
function step(meta, body) {
  meta.turns = (meta.turns || 0) + 1;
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
  const got = parse(body, asking);
  mergeInto(meta, got);
  const ans = answerFor(body);
  if (ans && ans.key === 'location') meta.have.locationAsked = true;
  const ack = acknowledge(got, meta);
  const asks = nextAsks(meta);
  const heard = Object.keys(got).length > 0;
  if (asks.length === 0 || asked.length >= MAX_ASKS || meta.turns >= MAX_TURNS) return finish(meta, (ans ? ans.text + ' ' : '') + ack);
  const lead = (ans ? ans.text + ' ' : '') + (ack || (!heard && !ans ? (meta.turns % 2 ? 'Sorry, I did not catch that. ' : 'Sorry, could you say that once more? ') : ''));
  return { text: lead + composeAsk(meta, asks), meta, done: false };
}

/** A plain hello with nothing in it yet. */
function greeting(seed) {
  return v(seed, [
    'Hi, thanks for messaging Nalanda Enterprises. Which products are you looking for, and roughly how many pieces do you need?',
    'Hello, welcome to Nalanda Enterprises. Tell me the product you need and the quantity, and I will help from there.',
  ]);
}

module.exports = { start, step, parse, summary, finish, greeting, answerFor, PRODUCT_ANY, GIFT_WORDS, BIG_ORDER };
