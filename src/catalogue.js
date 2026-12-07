'use strict';
// The two ready-stock catalogues the team shares with people who ask for gadgets or mobile accessories.
//   MRP catalogue (category wise, MRP only)        -> anyone who asks
//   Catalogue and dealer price list (DP and MRP)   -> only when they ask for rates, price, dealer or wholesale
// The files live in assets/ and are sent as WhatsApp documents.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'assets');
const FILES = {
  mrp: { file: 'Nalanda_Category_Catalogue_MRP_List_Oct2026.pdf' },
  dealer: { file: 'Nalanda_Catalogue_Price_List_Nov2026.pdf' },
};

const ASK = /\b(catalog(ue)?s?|brochure|price\s?list|rate\s?list|product\s?list|stock\s?list|ready\s?stock|gadgets?|mobile\s+accessor\w*|accessor(y|ies)|what\s+(all\s+)?(do\s+you\s+(have|sell)|products|items))\b/i;
const CATEGORY = /\b(earbuds?|tws|neckbands?|earphones?|headphones?|speakers?|soundbars?|smart\s?watch(es)?|watch(es)?|power\s?banks?|chargers?|cables?|dash\s?cams?|cases?|covers?|airdopes|rockerz|bassheads)\b/i;
const PRICE = /\b(price|prices|pricing|rate|rates|dealer|wholesale|bulk|dp|trade|margin)\b/i;

const asks = (text) => ASK.test(String(text || ''));
const namesCategory = (text) => CATEGORY.test(String(text || ''));
const wantsRates = (text) => PRICE.test(String(text || ''));

/** The files to send for what the customer has said so far. Missing files are skipped. */
function filesFor(text) {
  const keys = wantsRates(text) ? ['mrp', 'dealer'] : ['mrp'];
  const out = [];
  for (const k of keys) {
    const p = path.join(DIR, FILES[k].file);
    if (fs.existsSync(p)) out.push({ key: k, name: FILES[k].file, path: p });
  }
  return out;
}

const readBase64 = (p) => fs.readFileSync(p).toString('base64');

module.exports = { asks, namesCategory, wantsRates, filesFor, readBase64 };
