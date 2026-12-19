'use strict';

// Deterministic intent rules. No AI model reads customer messages, so nothing
// a customer writes leaves this server. Rules cover English and common Hinglish.

const { PRODUCT_WORDS, NEED_WORDS } = require('./qualify');

const ORDER_NO_PREFIXED = /(?:#|order\s*(?:no\.?|number|id)?\s*[:\-]?\s*)(\d{3,8})\b/i;
const ORDER_NO_BARE = /\b(\d{3,8})\b/;

// a number followed by one of these is a spec or a price, never an order number ("140 watt", "5000 mah", "Rs 4999")
const SPEC_AFTER = /^\s*(watts?|w\b|mah|gb|tb|mm|cm|inch(es)?|hz|db|hrs?|hours?|mins?|minutes?|rs\b|rupees?|\/-|pcs|pieces?|units?|nos\b)/i;
const MONEY_BEFORE = /(?:₹|rs\.?|inr|rupees?)\s*$/i;

// The confirmation code in the customer's order mail, like AB3CDEF45: 8 to 10 letters and digits, with both kinds present.
function extractConfirmationCode(t) {
  const re = /(#?)\b([A-Za-z0-9]{8,10})\b/g;
  let m;
  while ((m = re.exec(t))) {
    const code = m[2];
    if (!/[A-Za-z]/.test(code) || !/\d/.test(code)) continue;
    if (m[1] !== '#' && code !== code.toUpperCase()) continue; // without a # sign only a code typed in capitals counts (not Rockerz450)
    if (m[1] === '#' || /\b(order|track(ing)?|confirmation|status)\b/i.test(t) || t.trim().replace(/^#/, '') === code) return code.toUpperCase();
  }
  return null;
}

/** A 10 digit Indian mobile number written anywhere in the message, or null. */
function phoneFromText(text) {
  const m = String(text || '').replace(/(?<=\d)[\s-](?=\d)/g, '').match(/(?<!\d)(?:\+?91)?([6-9]\d{9})(?!\d)/);
  return m ? m[1] : null;
}

function extractOrderNumber(text) {
  const t = String(text || '');
  const code = extractConfirmationCode(t);
  if (code) return code;
  const prefixed = t.match(ORDER_NO_PREFIXED);
  if (prefixed) return prefixed[1];
  // A bare number counts only when it is not part of a longer digit run,
  // so a 10 digit phone number is never mistaken for an order number.
  const digitsOnly = t.replace(/[\s\-+]/g, '');
  if (/^\d{9,}$/.test(digitsOnly)) return null;
  const words = t.trim().split(/\s+/).length;
  const re = new RegExp(ORDER_NO_BARE.source, 'g');
  let m;
  while ((m = re.exec(t))) {
    const after = t.slice(m.index + m[0].length);
    const before = t.slice(0, m.index);
    if (SPEC_AFTER.test(after) || MONEY_BEFORE.test(before)) continue;
    // inside a longer sentence a number is usually a model or a price (Rockerz 550), unless the sentence is about an order
    // (real order numbers are 7 or 8 digits on the shop now, so short numbers in a long sentence are skipped)
    if (words > 6 && (m[1].length < 7 || !/\b(order|track|awb|status|id)\b/i.test(t))) continue;
    return m[1];
  }
  return null;
}

const MENU_DIGIT = { 1: 'tracking', 2: 'order', 3: 'bulk', 4: 'human' };

const RE = {
  optOut: /^\s*(stop|unsubscribe|opt[\s-]?out|band\s+karo)\s*[.!]?\s*$/i,
  optIn: /^\s*(start|subscribe)\s*[.!]?\s*$/i,
  human: /\b(human|agent|representative|executive|real person|call me|speak to|talk to|complaint|refund|baat\s+karni|automated|owner|manager|unblock|contact\s+(number|no)|number\s+dijiye|call\s+kar(o|na|iye)|phone\s+kar(o|na|iye))\b/i,
  invoice: /\b(invoice|bill|gst\s*bill|tax\s*invoice|receipt|pakka\s*bill)\b/i,
  billingOnly: /\b(billing|bill\s*(of\s*)?(lading|payment))\b/i,
  cancel: /\bcancel(l?ation|led)?\b|\bcancel\s+(kar|karo|karna)\b/i,
  trackingStrong:
    /\b(track(ing)?|where\s+is\s+my|order\s+status|status\s+of\s+(my\s+)?order|awb|docket|kab\s+(tak\s+)?(aayega|ayega|milega|pahunchega)|kahan\s+hai)\b/i,
  trackingWeak: /\b(dispatch(ed)?|shipped|shipment|delivery|delivered|courier|parcel)\b/i,
  bulk: /\b(bulk|wholesale|corporate|gifting|gifts?|dealer(ship)?|distributor|distribution|reseller|quantity|qty|quotation|quote|thok|\d+\s*(pcs|pieces|units|nos))\b/i,
  order: /\b(order|buy|purchase|price|rate|catalogue|catalog|available|availability|stock|kharidna|chahiye)\b/i,
  // Only a message that is nothing but a greeting. "Good evening Sir, any requirement of ..." is not one.
  greeting: /^\s*(hi+|hello+|hey+|hlo+|namaste|namaskar|good\s+(morning|afternoon|evening)|menu|help)(\s+(sir|mam|madam|ji|team))?\s*[.!?]*\s*$/i,
  orderStatus:
    /\b(is|has|was|were|are)\b[^.?!]{0,40}\border\b[^.?!]{0,40}\b(confirm(ed)?|placed|received|accepted|go(ne)?\s+through)\b|\bconfirm(ed|ation)?\b[^.?!]{0,40}\border\b|\border\b[^.?!]{0,40}\bconfirm(ed|ation)?\b|\b(placed|made)\s+an?\s+order\b/i,
  support:
    /\b(not working|doesn'?t work|stopped working|not charging|defective|damaged|broken|warranty|repair|replace(ment)?|exchange|how to (install|use|connect|pair|set\s?up|fix)|installation|return|wrong\s+(colou?r|product|item|package|size|model|piece)|(colou?r|size)\s+(change|exchange|galat)|galat|kharab|kharaab|band\s+ho\s+gaya|nahi\s+(chal|aaya|aya|mila|pahuncha)|not\s+(received|delivered|arrived)|(didn'?t|did\s+not|have\s+not|haven'?t)\s+(receive|get)|missing|product\s+(nahi|abhi\s+tak))\b/i,
};

/**
 * @param {string} text
 * @returns {{intent: string, orderNumber: string|null}}
 */
function classify(text) {
  const t = String(text || '').trim();
  const orderNumber = extractOrderNumber(t);
  if (!t) return { intent: 'unknown', orderNumber: null };

  if (RE.optOut.test(t)) return { intent: 'opt_out', orderNumber: null };
  if (RE.optIn.test(t)) return { intent: 'opt_in', orderNumber: null };
  if (/^\s*[1-4]\s*$/.test(t)) return { intent: MENU_DIGIT[t.trim()], orderNumber: null };
  if (RE.human.test(t)) return { intent: 'human', orderNumber };
  if (RE.cancel.test(t)) return { intent: 'cancel', orderNumber };
  if (RE.invoice.test(t) && !RE.billingOnly.test(t) && !/\b(bulk|wholesale|quotation|quote|dealer|distributor|\d+\s*(pcs|pieces|units|nos))\b/i.test(t)) return { intent: 'invoice', orderNumber };
  if (RE.trackingStrong.test(t)) return { intent: 'tracking', orderNumber };
  if (RE.support.test(t)) return { intent: 'support', orderNumber };
  // payment mode questions need the team (COD depends on the order and the pin code)
  if (/\b(cash\s+on\s+delivery|c\.?o\.?d\.?)\b/i.test(t) && !orderNumber) return { intent: 'human', orderNumber: null };
  if (RE.orderStatus.test(t)) return { intent: 'order_status', orderNumber };
  if (RE.bulk.test(t)) return { intent: 'bulk', orderNumber: null };
  if (RE.trackingWeak.test(t)) return { intent: 'tracking', orderNumber };
  if (RE.order.test(t)) {
    // "order 1234" with no other context is almost always a tracking question
    return { intent: orderNumber && /^\s*(order\s*)?#?\d+\s*$/i.test(t) ? 'tracking' : 'order', orderNumber };
  }
  if (orderNumber && /^\s*#?(\d{3,8}|[A-Za-z0-9]{8,10})\s*$/.test(t)) return { intent: 'tracking', orderNumber };
  // someone telling us what they are looking for: a product word, and either a need word or a short message
  if (PRODUCT_WORDS.test(t) && (NEED_WORDS.test(t) || t.split(/\s+/).length <= 10)) return { intent: 'need', orderNumber: null };
  if (RE.greeting.test(t)) return { intent: 'menu', orderNumber: null };
  return { intent: 'unknown', orderNumber: null };
}

module.exports = { classify, extractOrderNumber, phoneFromText };
