'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createReader, clean, parse, parseExtract } = require('../src/llm');

const reply = (content) => async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });

test('only the words are sent: long numbers are removed and the text is cut short', () => {
  assert.equal(clean('call me on 98765 43210 about 20 pcs'), 'call me on [number] about 20 pcs');
  assert.equal(clean('x'.repeat(900)).length, 400);
});

test('the answer is accepted only when it is one of the known kinds', () => {
  assert.deepEqual(parse('{"kind":"other_request","lang":"hi"}'), { kind: 'other_request', lang: 'hi' });
  assert.deepEqual(parse('```json\n{"kind":"chitchat","lang":"en"}\n```'), { kind: 'chitchat', lang: 'en' });
  assert.equal(parse('{"kind":"send money","lang":"en"}'), null);
  assert.equal(parse('sure, here you go'), null);
  assert.equal(parse(null), null);
});

test('a reader with no key, a slow answer or an error says nothing', async () => {
  assert.equal(await createReader({ apiKey: '', model: 'm' }).read('need 50 laptops'), null);
  const fail = createReader({ apiKey: 'k', model: 'm', fetchImpl: async () => { throw new Error('timeout'); } });
  assert.equal(await fail.read('need 50 laptops'), null);
  const bad = createReader({ apiKey: 'k', model: 'm', fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
  assert.equal(await bad.read('need 50 laptops'), null);
});

test('the same message is asked once, and the daily limit holds', async () => {
  let calls = 0;
  const r = createReader({ apiKey: 'k', model: 'm', dailyCap: 2, fetchImpl: async (...a) => { calls += 1; return reply('{"kind":"product_enquiry","lang":"en"}')(...a); } });
  assert.equal((await r.read('need 50 laptops')).kind, 'product_enquiry');
  await r.read('need 50 laptops');
  assert.equal(calls, 1);
  await r.read('need 60 laptops');
  assert.equal(await r.read('need 70 laptops'), null);
  assert.equal(calls, 2);
});

test('the request carries the key in a header and no phone number in the body', async () => {
  let seen;
  const r = createReader({ apiKey: 'secret-key', model: 'm', fetchImpl: async (url, opt) => { seen = { url, opt }; return reply('{"kind":"unclear","lang":"en"}')(); } });
  await r.read('my number is 9876543210 please call');
  assert.match(seen.url, /\/v1\/chat\/completions$/);
  assert.equal(seen.opt.headers.authorization, 'Bearer secret-key');
  assert.ok(!/9876543210/.test(seen.opt.body));
});

test('the extractor only accepts a plain product name and a whole quantity', () => {
  assert.deepEqual(parseExtract('{"product":"Mugs","qty":400}'), { product: 'mugs', qty: 400 });
  assert.deepEqual(parseExtract('{"product":null,"qty":50}'), { product: null, qty: 50 });
  assert.equal(parseExtract('{"product":null,"qty":null}'), null);
  assert.deepEqual(parseExtract('{"product":"<script>x</script>","qty":2.5}'), null);
  assert.equal(parseExtract('{"product":"mugs","qty":99999999}').qty, null);
  assert.equal(parseExtract('no idea'), null);
});

test('extract asks the model for product and quantity, once per message, and says nothing when it fails', async () => {
  let calls = 0;
  const r = createReader({ apiKey: 'k', model: 'm', fetchImpl: async () => { calls += 1; return reply('{"product":"mugs","qty":400}')(); } });
  assert.deepEqual(await r.extract('roxx mugs 400 no\'s'), { product: 'mugs', qty: 400 });
  await r.extract('roxx mugs 400 no\'s');
  assert.equal(calls, 1);
  const down = createReader({ apiKey: 'k', model: 'm', fetchImpl: async () => { throw new Error('timeout'); } });
  assert.equal(await down.extract('need 400 mugs'), null);
});
