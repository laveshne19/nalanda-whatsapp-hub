'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');

const CUSTOMER = '919876543210@c.us';

function setup(over = {}) {
  const sent = [];
  let n = 0;
  const openwa = { sendText: async (chatId, text) => { sent.push({ chatId, text }); return { messageId: `B${++n}` }; } };
  const config = {
    shopify: { domain: 's.example.com', token: 't', apiVersion: '2026-10' },
    staffChat: '919999900000@c.us',
    businessHours: '10am to 7pm',
    staffReplyPauses: false,
    limits: { repliesPerChatPerHour: 10, handoffHours: 12 },
    ...over.config,
  };
  const state = new State(null);
  const order = {
    name: '#1234', createdAt: 'x', cancelledAt: null, displayFulfillmentStatus: 'FULFILLED', phone: null,
    customer: { defaultPhoneNumber: { phoneNumber: '+91 98765 43210' } }, shippingAddress: null, billingAddress: null,
    fulfillments: [{ deliveredAt: null, trackingInfo: [{ company: 'Delhivery', number: 'DL1', url: null }] }],
  };
  const fetchImpl = over.fetchImpl || (async () => ({ ok: true, json: async () => ({ data: { orders: { edges: [{ node: order }] } } }) }));
  return { deps: { state, openwa, config, fetchImpl, log: () => {} }, sent, state };
}

let k = 0;
const msg = (body, extra = {}) => ({
  event: 'message.received', idempotencyKey: `id-${++k}`,
  data: { id: `m${k}`, from: CUSTOMER, body, type: 'chat', isGroup: false, ...extra },
});

test('greeting gets the menu', async () => {
  const { deps, sent } = setup();
  const r = await handleEvent(msg('hi'), deps);
  assert.equal(r.action, 'replied');
  assert.match(sent[0].text, /help you/);
  assert.equal(sent[0].chatId, CUSTOMER);
});

test('tracking with matching phone returns courier details', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('where is my order #1234'), deps);
  assert.match(sent[0].text, /Order #1234 has been shipped/);
  assert.match(sent[0].text, /Delhivery/);
});

test('tracking from a different phone gets the plain status only, and staff are told', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('track #1234', { from: '918000000000@c.us' }), deps);
  assert.match(sent[0].text, /Order #1234 has been shipped/);
  assert.ok(!/privacy/.test(sent[0].text));
  // tracking questions are no longer sent to the owner
  assert.equal(sent.length, 1);
});

test('tracking without an order number asks for it', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('track my order'), deps);
  assert.match(sent[0].text, /order number/);
});

test('unknown order number says so', async () => {
  const { deps, sent } = setup({ fetchImpl: async () => ({ ok: true, json: async () => ({ data: { orders: { edges: [] } } }) }) });
  await handleEvent(msg('track #7777'), deps);
  assert.match(sent[0].text, /order #7777/);
});

test('Shopify failure hands over to a person and pauses the bot', async () => {
  const { deps, sent, state } = setup({ fetchImpl: async () => { throw new Error('boom'); } });
  await handleEvent(msg('track #1234'), deps);
  assert.match(sent[0].text, /passed it to our team/);
  assert.equal(state.handoffActive(CUSTOMER), true);
  const r = await handleEvent(msg('hello?'), deps);
  assert.equal(r.action, 'human_handling');
});

test('bulk enquiry asks for details, then the next message goes to staff', async () => {
  const { deps, sent, state } = setup();
  await handleEvent(msg('need bulk order of power banks'), deps);
  assert.match(sent[0].text, /bulk or wholesale enquiry/);
  assert.match(sent[1].text, /^\[Bulk or wholesale enquiry\]/);
  await handleEvent(msg('500 pcs, ABC Traders Ludhiana, by 5 Dec'), deps);
  assert.match(sent[2].text, /noted/);
  assert.match(sent[3].text, /Bulk enquiry details.*500 pcs/);
  assert.equal(state.handoffActive(CUSTOMER), true);
});

test('human request pauses the bot for the handoff window', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('I want a refund'), deps);
  assert.match(sent[0].text, /(passed this|let our team know)/);
  assert.match(sent[0].text, /10am to 7pm/);
  const r = await handleEvent(msg('anyone there'), deps);
  assert.equal(r.action, 'human_handling');
  assert.equal(sent.length, 1); // complaints are not sent to the owner any more
});

test('handoff expires after the window', async () => {
  const { deps, sent } = setup();
  const t0 = 1_000_000;
  await handleEvent(msg('I want a refund'), { ...deps, now: () => t0 });
  const later = t0 + 13 * 3600 * 1000;
  const r = await handleEvent(msg('hi'), { ...deps, now: () => later });
  assert.equal(r.action, 'replied');
  assert.ok(sent.length >= 2);
});

test('STOP opts out of broadcasts, START opts back in', async () => {
  const { deps, state, sent } = setup();
  await handleEvent(msg('STOP'), deps);
  assert.equal(state.isOptedOut(CUSTOMER), true);
  assert.match(sent[0].text, /unsubscribed/);
  await handleEvent(msg('START'), deps);
  assert.equal(state.isOptedOut(CUSTOMER), false);
});

test('opted-out customers still get order replies', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('STOP'), deps);
  await handleEvent(msg('track #1234'), deps);
  assert.match(sent[1].text, /Order #1234/);
});

test('duplicate deliveries are answered once', async () => {
  const { deps, sent } = setup();
  const p = msg('hi');
  await handleEvent(p, deps);
  const r = await handleEvent(p, deps);
  assert.equal(r.action, 'duplicate');
  assert.equal(sent.length, 1);
});

test('groups, status posts and own messages are ignored', async () => {
  const { deps, sent } = setup();
  for (const extra of [{ isGroup: true }, { isStatusBroadcast: true }, { fromMe: true }]) {
    assert.equal((await handleEvent(msg('hi', extra), deps)).action, 'ignored');
  }
  assert.equal(sent.length, 0);
});

test('a picture gets a human question about what they need, and staff hear about it', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('', { type: 'image' }), deps);
  assert.match(sent[0].text, /Received your product picture/);
  assert.match(sent[0].text, /how many pieces/i);
  assert.match(sent[0].text, /budget/i);
  assert.doesNotMatch(sent[0].text, /(passed this|let our team know)/);
  assert.equal(sent.length, 1); // a small retail picture enquiry is not sent to the owner
});

test('two pictures in a row get one question, not two', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('', { type: 'image' }), deps);
  const r = await handleEvent(msg('', { type: 'image' }), deps);
  assert.equal(r.action, 'qualify_more_media');
  assert.equal(sent.filter((s) => s.chatId === CUSTOMER).length, 1);
});

test('a voice note is answered kindly and asked to be typed', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('', { type: 'ptt' }), deps);
  assert.match(sent[0].text, /not able to play voice messages/);
  assert.match(sent[0].text, /type/i);
});

test('the whole chat: ask, learn quantity and budget, then pass to the team with a summary', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('', { type: 'image' }), deps);
  const r2 = await handleEvent(msg('20 pieces, budget 7000 each'), deps);
  assert.equal(r2.intent, 'qualify'); // a bigger order: one more friendly question about the purpose
  const r3 = await handleEvent(msg('for diwali gifting to our clients'), deps);
  assert.equal(r3.intent, 'qualify'); // and the delivery city and date
  const r4 = await handleEvent(msg('Chandigarh, by 10 Dec'), deps);
  assert.equal(r4.intent, 'qualified');
  const toCustomer = sent.filter((s) => s.chatId === CUSTOMER).map((s) => s.text);
  assert.match(toCustomer[toCustomer.length - 1], /Okay sir, noted/);
  assert.match(toCustomer[toCustomer.length - 1], /our team will also call you/);
  const staff = sent.filter((s) => s.chatId === '919999900000@c.us').map((s) => s.text).pop();
  assert.match(staff, /Customer requirement \(10\+ pieces, call them\)/);
  assert.match(staff, /quantity: 20/);
  assert.match(staff, /budget: about ₹7,000 per piece/);
  assert.match(staff, /purpose: gifting/);
  assert.match(staff, /delivery: Chandigarh, by 10 Dec/);
  // a person is now in charge: the bot stays quiet, even for pictures
  const r5 = await handleEvent(msg('', { type: 'image' }), deps);
  assert.equal(r5.action, 'human_handling');
});

test('a small order ends quickly once quantity and budget are known', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('Fireboltt quest watch needed'), deps);
  const r = await handleEvent(msg('3 pieces, around 4000 each'), deps);
  assert.equal(r.intent, 'qualified');
  assert.doesNotMatch(sent.filter((s) => s.chatId === CUSTOMER).pop().text, /call you/);
});

test('a product need in words starts the same friendly chat and asks only what is missing', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('Fireboltt quest watch active black needed'), deps);
  assert.match(sent[0].text, /how many pieces/i);
  const r = await handleEvent(msg('5'), deps);
  assert.equal(r.intent, 'qualify');
  assert.match(sent.filter((s) => s.chatId === CUSTOMER)[1].text, /5 pieces, noted/);
  assert.match(sent.filter((s) => s.chatId === CUSTOMER)[1].text, /price range/);
});

test('reply budget stops a runaway loop', async () => {
  const { deps, sent } = setup({ config: { limits: { repliesPerChatPerHour: 3, handoffHours: 12 } } });
  const results = [];
  for (let i = 0; i < 6; i++) results.push((await handleEvent(msg('hi'), deps)).action);
  assert.deepEqual(results.slice(0, 3), ['replied', 'replied', 'replied']);
  assert.ok(results.slice(3).every((a) => a === 'rate_limited'));
  assert.equal(sent.length, 3);
});

test('an OpenWA pacing refusal does not crash the handler', async () => {
  const { deps } = setup();
  deps.openwa = { sendText: async () => { const e = new Error('429'); e.status = 429; throw e; } };
  const r = await handleEvent(msg('hi'), deps);
  assert.equal(r.action, 'send_failed');
});

test('staff replying from the phone pauses the bot only when that option is on', async () => {
  const off = setup();
  await handleEvent({ event: 'message.sent', data: { id: 'S1', to: CUSTOMER } }, off.deps);
  assert.equal(off.state.handoffActive(CUSTOMER), false);

  const on = setup({ config: { staffReplyPauses: true } });
  await handleEvent(msg('hi'), on.deps); // bot sends B1
  await handleEvent({ event: 'message.sent', data: { id: 'B1', to: CUSTOMER } }, on.deps); // the bot's own, ignored
  assert.equal(on.state.handoffActive(CUSTOMER), false);
  await handleEvent({ event: 'message.sent', data: { id: 'HUMAN', to: CUSTOMER } }, on.deps);
  assert.equal(on.state.handoffActive(CUSTOMER), true);
});

test('state survives a restart (file store)', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hub-')), 'state.json');
  const a = new State(file);
  a.setOptOut(CUSTOMER, true);
  a.seen('abc');
  const b = new State(file);
  assert.equal(b.isOptedOut(CUSTOMER), true);
  assert.equal(b.seen('abc'), true);
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
});

const unfulfilled = (phone) => ({
  name: '#2001', createdAt: 'x', cancelledAt: null, displayFulfillmentStatus: 'UNFULFILLED', phone: null,
  customer: { defaultPhoneNumber: { phoneNumber: phone } }, shippingAddress: null, billingAddress: null, fulfillments: [],
});
const ordersResponse = (node) => async () => ({ ok: true, json: async () => ({ data: { orders: { edges: node ? [{ node }] : [] } } }) });

test('"is my order confirmed" with a real order under the sender phone gets a confirmation with the dispatch day', async () => {
  const { deps, sent } = setup({ fetchImpl: ordersResponse(unfulfilled('+91 98765 43210')) });
  await handleEvent(msg('I placed an order, is it confirmed?'), deps);
  assert.match(sent[0].text, /order #2001 is confirmed/);
  assert.match(sent[0].text, /call you once to confirm/);
  assert.ok(!/[—–]/.test(sent[0].text));
});

test('"is my order confirmed" never claims confirmation when no order exists for that phone', async () => {
  const { deps, sent } = setup({ fetchImpl: ordersResponse(unfulfilled('+91 90000 00000')) });
  await handleEvent(msg('is my order confirmed?'), deps);
  assert.ok(!/confirmed/.test(sent[0].text));
  assert.match(sent[0].text, /order number/);
});

test('a supplier pitching its own products gets no reply', async () => {
  const { deps, sent } = setup();
  const r = await handleEvent(msg("Hi Nalanda Enterprises team, we're Travellikesme, an Indian travel-gear brand. Our corporate gifting range covers backpacks and towels."), deps);
  assert.equal(sent.length, 0);
  assert.notEqual(r.action, 'replied');
});

test('a real corporate gifting enquiry is still answered', async () => {
  const { deps, sent } = setup();
  await handleEvent(msg('I need corporate gifting for 200 employees'), deps);
  assert.ok(sent.length > 0);
});

// The conversation from the shop's WhatsApp (December): the customer wrote the confirmation code from their order mail
// (#AB3CDEF45) and their phone number, and the bot asked for an order number all over again. The owner answered by hand with the courier and AWB.
const SHOP_ORDER = {
  name: '#10099999', createdAt: '2026-12-18T07:54:40Z', cancelledAt: null, displayFulfillmentStatus: 'FULFILLED', displayFinancialStatus: 'PAID', phone: '+919000011111',
  customer: { defaultPhoneNumber: { phoneNumber: '+919000011111' } }, shippingAddress: { phone: '9000011111' }, billingAddress: null,
  fulfillments: [{ status: 'SUCCESS', deliveredAt: null, trackingInfo: [{ company: 'DTDC', number: '7X999000111', url: 'https://www.dtdc.com/track-your-shipment/?awb=7X999000111' }] }],
};
function shopFetch(seen) {
  return async (url, opts) => {
    const q = JSON.parse(opts.body);
    seen.push(q.variables.q);
    if (/OrdersByPhone/.test(q.query)) return { ok: true, json: async () => ({ data: { customers: { edges: q.variables.q.includes('9000011111') ? [{ node: { orders: { edges: [{ node: SHOP_ORDER }] } } }] : [] } } }) };
    const hit = q.variables.q === 'confirmation_number:AB3CDEF45' || q.variables.q === 'name:#10099999';
    return { ok: true, json: async () => ({ data: { orders: { edges: hit ? [{ node: SHOP_ORDER }] : [] } } }) };
  };
}
const FROM_ELSE = '919000011111@c.us';

test('a confirmation code like #AB3CDEF45 is looked up and the courier and AWB go back, no second question', async () => {
  const seen = [];
  const { deps, sent } = setup({ fetchImpl: shopFetch(seen) });
  await handleEvent(msg('Hi Nalanda Enterprises, I would like to track my order.\n\nOrder Number: #AB3CDEF45\nEmail/Phone: 9000011111\n\nPlease share my latest order status and tracking details.', { from: FROM_ELSE }), deps);
  assert.deepEqual(seen, ['confirmation_number:AB3CDEF45']);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /DTDC/);
  assert.match(sent[0].text, /7X999000111/);
  assert.doesNotMatch(sent[0].text, /send your order number/i);
});

test('the bare code on its own is also understood', async () => {
  const seen = [];
  const { deps, sent } = setup({ fetchImpl: shopFetch(seen) });
  await handleEvent(msg('#AB3CDEF45', { from: FROM_ELSE }), deps);
  assert.match(sent[0].text, /7X999000111/);
});

test('no order number at all: the phone number in the message, or the sender, finds the latest order', async () => {
  const seen = [];
  const a = setup({ fetchImpl: shopFetch(seen) });
  await handleEvent(msg('track my order, my number is 90000 11111', { from: '919000000001@c.us' }), a.deps);
  assert.match(a.sent[0].text, /DTDC/);
  assert.match(a.sent[0].text, /7X999000111/);
  assert.ok(a.sent.length === 1, 'staff are not pinged for a tracking question');
  const b = setup({ fetchImpl: shopFetch([]) });
  await handleEvent(msg('where is my parcel', { from: FROM_ELSE }), b.deps);
  assert.match(b.sent[0].text, /7X999000111/);
  const c = setup({ fetchImpl: shopFetch([]) });
  await handleEvent(msg('track my order', { from: '919000000002@c.us' }), c.deps);
  assert.match(c.sent[0].text, /order number/);
});

test('a model name written without a # is not taken for an order code', async () => {
  const { classify } = require('../src/intents');
  assert.equal(classify('Rockerz450 price please').orderNumber, null);
  assert.equal(classify('track order AB3CDEF45').orderNumber, 'AB3CDEF45');
});

test('a file that is not about a product (rent agreement style) gets no reply at all', async () => {
  const { deps, sent } = setup();
  const r = await handleEvent(msg('', { type: 'document' }), deps);
  assert.equal(r.action, 'silent_nonproduct_media');
  assert.equal(sent.filter((s) => s.chatId === CUSTOMER).length, 0);
});
