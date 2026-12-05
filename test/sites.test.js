'use strict';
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
