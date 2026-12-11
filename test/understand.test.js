'use strict';
// Cases taken from real chats on the main number: the bot must read what the person means first.
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');
const { classify, extractOrderNumber } = require('../src/intents');

function setup() {
  const sent = [];
  const openwa = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: 'b' + sent.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  return { sent, deps: { state: new State(null), openwa, config, channel: 'main', log: () => {} } };
}
let k = 0;
const msg = (body, from = '919811100002@c.us', type = 'chat') => ({ event: 'message.received', idempotencyKey: `u${++k}`, data: { id: `m${k}`, from, body, type, isGroup: false } });
const toCustomer = (sent) => sent.filter((s) => s.c !== '919999900000@c.us');

test('courier pickup notices are never answered', async () => {
  const { sent, deps } = setup();
  for (const b of [
    "Hello Nalanda Enterprises,\n\nYour pickup is scheduled for today. Can you confirm if your shipment is/are packed and ready for handover?",
    'Our rider Radhey Shyam is out for pickup and will reach you shortly. Contact the rider PIN: 4134',
    "Hello Nalanda Enterprises, We've scheduled your pickup for 05 Dec 2026. Please keep your shipment ready for handover.",
    'Money Sent ✅ Upgrade to the Paytm app for fast & secure UPI payments',
  ]) await handleEvent(msg(b, '919811100010@c.us'), deps);
  assert.equal(sent.length, 0);
});

test('a model number or a spec is not an order number', () => {
  assert.equal(extractOrderNumber('I have placed an order for boat rockerz 550 red and black, is it COD'), null);
  assert.equal(extractOrderNumber('boat Avante raga plus 140 watt sound bar'), null);
  assert.equal(extractOrderNumber('Rs 4999'), null);
  assert.equal(extractOrderNumber('10016186'), '10016186');
  assert.equal(extractOrderNumber('my order 10016149 is late please check'), '10016149');
});

test('wrong item, not received, and Hinglish problems go to the team as support', () => {
  for (const t of ['Wrong colour received', 'I need assistance regarding wrong package received', 'mera product abhi tak nahi aaya hai', 'I want a color change']) {
    assert.equal(classify(t).intent, 'support', t);
  }
  assert.equal(classify('company owner contact dijiye').intent, 'human');
  assert.equal(classify("I don't want automated responses. Please connect me with a human").intent, 'human');
  assert.equal(classify('cash on delivery or not').intent, 'human');
});

test('discount on a listed price is passed to the team, the listed price is not taken as budget', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('Hi! I am about to place an order for the boAt Lunar Discovery Smartwatch listed at ₹1,499. Can you give me a discount?'), deps);
  const t = toCustomer(sent)[0].t;
  assert.match(t, /best price/i);
  assert.doesNotMatch(t, /budget of around/i);
  assert.doesNotMatch(t, /how many pieces/i);
});

test('price and availability of one product is passed on without an interview', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('Amazon firestick 4k plus Price and availability'), deps);
  const t = toCustomer(sent)[0].t;
  assert.match(t, /passing this to our team/i);
  assert.doesNotMatch(t, /how many pieces/i);
});

test('watt is a spec, not a rupee budget', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('I want boat Avante Raga plus 140 watt sound bar'), deps);
  await handleEvent(msg('1 piece'), deps);
  await handleEvent(msg('4999'), deps);
  const all = toCustomer(sent).map((s) => s.t).join('\n');
  assert.doesNotMatch(all, /₹140\b/);
  assert.doesNotMatch(all, /order #4999/i);
});

test('a photo right after an order question is treated as proof, not a new product enquiry', async () => {
  const { sent, deps } = setup();
  deps.state.data.lastIntent = { '919811100003@c.us': { intent: 'tracking', at: Date.now() - 60000, body: 'where is my order' } };
  await handleEvent(msg('', '919811100003@c.us', 'image'), deps);
  const t = sent.filter((s) => s.c === '919811100003@c.us')[0].t;
  assert.match(t, /photo|received/i);
  assert.doesNotMatch(t, /how many pieces|budget/i);
});

test('after a branded complaint the team has the chat and a later photo is passed to them quietly', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('boAt Airdopes wrong colour received', '919811100004@c.us'), deps);
  const before = sent.length;
  await handleEvent(msg('', '919811100004@c.us', 'image'), deps);
  assert.equal(sent.slice(before).filter((s) => s.c === '919811100004@c.us').length, 0);
});

test('complaint with a brand gets one message with that brand service link and the team is told', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('My boAt Airdopes stopped working, need warranty', '919811100005@c.us'), deps);
  const t = sent.find((s) => s.c === '919811100005@c.us').t;
  assert.match(t, /someone will call/i);
  assert.match(t, /warrantyboatlifestyled2d/);
  assert.ok(!sent.some((s) => s.c === '919999900000@c.us'), 'complaints are not sent to the owner');
});

test('complaint without a brand asks which brand, then sends the link', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('Wrong colour received', '919811100006@c.us'), deps);
  assert.match(sent.find((s) => s.c === '919811100006@c.us').t, /Which brand/i);
  await handleEvent(msg('Noise', '919811100006@c.us'), deps);
  const mine = sent.filter((s) => s.c === '919811100006@c.us');
  assert.match(mine[mine.length - 1].t, /help\.gonoise\.com/);
});
