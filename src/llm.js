'use strict';

// Reads one customer message and says what kind it is, using an NVIDIA hosted model.
// It never writes anything the customer sees: replies still come from our own wording.
// Anything odd (no key, slow answer, daily limit, a reply we cannot parse) returns null and the plain rules decide.

const KINDS = ['product_enquiry', 'other_request', 'chitchat', 'unclear'];

const SYSTEM =
  'You sort WhatsApp messages sent to an Indian electronics and corporate gifting wholesaler. ' +
  'Reply with JSON only, like {"kind":"product_enquiry","lang":"en"}. ' +
  'kind is one of: ' +
  'product_enquiry (the person wants to buy, or wants a price or quote, for products or gifts), ' +
  'other_request (asks for something that is not our products, for example details of another company, a person\'s number, a payment, a delivery, a complaint), ' +
  'chitchat (only a greeting, thanks, ok, or a reaction), ' +
  'unclear (you cannot tell). ' +
  'lang is "hi" if the message is Hindi or Hinglish, else "en". Never explain.';

const istDay = (now) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

function clean(text) {
  // only the words go out: long digit runs (phone numbers, order numbers) are removed first
  return String(text || '').replace(/\d[\d\s-]{7,}\d/g, '[number]').replace(/\s+/g, ' ').trim().slice(0, 400);
}

function parse(content) {
  const m = /\{[^{}]*\}/.exec(String(content || ''));
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!KINDS.includes(j.kind)) return null;
    return { kind: j.kind, lang: j.lang === 'hi' ? 'hi' : 'en' };
  } catch {
    return null;
  }
}

const EXTRACT_SYSTEM =
  'You read one WhatsApp message sent to an Indian electronics and corporate gifting wholesaler. ' +
  'Reply with JSON only, like {"product":"mugs","qty":400}. ' +
  'product is the short plain name of the thing the customer wants (for example "mugs", "power banks", "steel bottles"), or null. ' +
  'qty is a whole number of pieces or null. Understand Indian styles: "400 nos", "400 no\'s", "4 hundred" (400), "1k" (1000), "2 dozen" (24). ' +
  'Use null when it is not stated. Never guess and never invent a product.';

function parseExtract(content) {
  const m = /\{[^{}]*\}/.exec(String(content || ''));
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const product = typeof j.product === 'string' && /^[\p{L}0-9][\p{L}0-9 &'./+-]{1,39}$/u.test(j.product.trim()) ? j.product.trim().toLowerCase() : null;
    const q = Number(j.qty);
    const qty = Number.isInteger(q) && q >= 1 && q <= 1000000 ? q : null;
    return product || qty ? { product, qty } : null;
  } catch {
    return null;
  }
}

function createReader({ apiKey, model, baseUrl = 'https://integrate.api.nvidia.com', fetchImpl = fetch, timeoutMs = 5000, dailyCap = 400, now = Date.now, log = () => {} }) {
  const cache = new Map();
  let day = '';
  let used = 0;

  async function ask(system, text, parser, tag) {
    const t = clean(text);
    if (!apiKey || t.length < 3) return null;
    const ck = `${tag}|${t}`;
    if (cache.has(ck)) return cache.get(ck);
    const d = istDay(now());
    if (d !== day) { day = d; used = 0; }
    if (used >= dailyCap) return null;
    used += 1;
    try {
      const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: t }],
          max_tokens: 60,
          temperature: 0,
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const out = parser(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
      if (!out) return null;
      if (cache.size >= 200) cache.delete(cache.keys().next().value);
      cache.set(ck, out);
      return out;
    } catch (e) {
      log(`[llm] ${e.message}`);
      return null;
    }
  }

  return {
    read: (text) => ask(SYSTEM, text, parse, 'read'),
    extract: (text) => ask(EXTRACT_SYSTEM, text, parseExtract, 'extract'),
  };
}

module.exports = { createReader, clean, parse, parseExtract, KINDS };
