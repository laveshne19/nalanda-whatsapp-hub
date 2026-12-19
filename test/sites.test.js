'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');

function setup() {
  const sent = [];
  const openwa = { sendText: async (c, t) => { sent.push(t); return { messageId: 'b' + sent.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, businessHours: '10am to 7pm' };
  return { sent, deps: { state: new State(null), openwa, config, channel: 'gifting', log: () => {} } };
}
let k = 0;
const msg = (body, from = '919811100001@c.us') => ({ event: 'message.received', idempotencyKey: `s${++k}`, data: { id: `m${k}`, from, body, type: 'chat', isGroup: false } });

test('a bare hi only gets asked how we can help', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('Hi'), deps);
  assert.match(sent[0], /how (may|can) I help|how I can help/i);
  assert.doesNotMatch(sent[0], /pieces|quantity/i);
});

test('a website stamp with nothing else is treated like a hello', async () => {
  const { sent, deps } = setup();
  await handleEvent(msg('Hi, I am messaging from giftingsolutions.in'), deps);
  assert.match(sent[0], /how (may|can) I help|how I can help/i);
});

test('the staff alert names the website the customer came from', async () => {
  const sent = [];
  const out = [];
  const openwa = { sendText: async (c, t) => { out.push({ c, t }); return { messageId: 'b' + out.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa, config, channel: 'gifting', log: () => {} };
  await handleEvent(msg('Hi from giftingsolutions.in'), deps);
  await handleEvent(msg('need 100 steel bottles budget 400 each'), deps);
  await handleEvent(msg('any good brand is fine'), deps);
  const alert = out.find((o) => o.c === '919999900000@c.us');
  assert.ok(alert, 'staff got an alert');
  assert.match(alert.t, /giftingsolutions\.in/);
  assert.doesNotMatch(alert.t, /corporategiftingindia\.co or/);
  void sent;
});

test('main number: asking the minimum order is passed on, not answered with more questions', async () => {
  const out = [];
  const openwa = { sendText: async (c, t) => { out.push({ c, t }); return { messageId: 'q' + out.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa, config, log: () => {} };
  await handleEvent(msg('Which is MOQ sir', '919822200003@c.us'), deps);
  assert.match(out[0].t, /share the minimum order quantity/);
  assert.ok(out.some((o) => o.c === '919999900000@c.us' && /Customer asked/.test(o.t)));
});

test('a bare number while we are asking for quantity is the quantity, not an order number', async () => {
  const out = [];
  const openwa = { sendText: async (c, t) => { out.push({ c, t }); return { messageId: 'n' + out.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa, config, log: () => {} };
  await handleEvent(msg('I need earbuds for dealers', '919822200004@c.us'), deps);
  await handleEvent(msg('500', '919822200004@c.us'), deps);
  assert.ok(out.every((o) => !/order #?500|could not check/i.test(o.t)));
  assert.ok(out.some((o) => /500/.test(o.t)));
});

test('main number: gadgets or accessories, talk first, then the catalogue (dealer list only when rates are asked)', async () => {
  const out = [];
  const openwa = { sendText: async (c, t) => { out.push('T:' + t); return { messageId: 't' + out.length }; }, sendDocument: async (c, b, cap, fn) => { out.push('D:' + fn); return { messageId: 'd' + out.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa, config, log: () => {} };
  await handleEvent(msg('do you have gadgets and mobile accessories', '919822200005@c.us'), deps);
  assert.ok(out[0].startsWith('T:') && /what kind of items|which items/i.test(out[0]));
  assert.ok(!out.some((o) => o.startsWith('D:')), 'no file before we talked');
  await handleEvent(msg('earbuds and chargers', '919822200005@c.us'), deps);
  const docs = out.filter((o) => o.startsWith('D:'));
  assert.deepEqual(docs, ['D:Nalanda_Category_Catalogue_MRP_List_Oct2026.pdf']);
  assert.ok(deps.state.data.digest.some((d) => /Catalogue sent/.test(d.text)), 'goes into the combined message');

  const out2 = out.length;
  await handleEvent(msg('send me earbuds catalogue with dealer rates', '919822200006@c.us'), deps);
  const docs2 = out.slice(out2).filter((o) => o.startsWith('D:'));
  assert.equal(docs2.length, 2);
});

test('second gifting line: alerts name giftingsolutions.in and the second number, and a hello gets the same greeting', async () => {
  const out = [];
  const openwa = { sendText: async (c, t) => { out.push({ c, t }); return { messageId: 'g2' + out.length }; }, history: async () => [] };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa, config, channel: 'gifting', line: 'gifting2', log: () => {} };
  await handleEvent(msg('Hi'), deps);
  assert.match(out[0].t, /how (may|can) I help|how I can help/i);
  await handleEvent(msg('need 100 steel bottles budget 400 each'), deps);
  await handleEvent(msg('any good brand is fine'), deps);
  const alert = out.find((o) => o.c === '919999900000@c.us');
  assert.ok(alert, 'staff got an alert');
  assert.match(alert.t, /giftingsolutions\.in/);
  assert.match(alert.t, /91155 13336/);
  assert.doesNotMatch(alert.t, /91155 13366/);
});
