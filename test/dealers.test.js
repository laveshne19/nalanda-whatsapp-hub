'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');
const dealers = require('../src/dealers');

const OWNER = '919999900000@c.us';
const IST = (h, m = 0, day = 16) => Date.UTC(2026, 11, day, h, m) - 330 * 60000; // Wed 16 Dec 2026 by default
const LIST = Array.from({ length: 10 }, (_, i) => ({ phone: `98100000${String(i).padStart(2, '0')}`, name: `Dealer ${i}`, market: 'Nehru Place' }));

function setup(now) {
  const sent = [];
  const docs = [];
  const client = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: `m${sent.length}` }; }, sendDocument: async (c, b64, cap, fn) => { docs.push({ c, cap, fn, bytes: b64.length }); return { messageId: `d${docs.length}` }; }, history: async () => [] };
  const config = { staffChat: OWNER, staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa: client, giftingClient: client, config, channel: 'gifting', log: () => {}, now: () => now, dealerPauseMs: 0 };
  return { sent, docs, deps };
}
let k = 0;
const msg = (body, from) => ({ event: 'message.received', idempotencyKey: `dl${++k}`, data: { id: `dm${k}`, from, body, type: 'chat', isGroup: false } });

test('load keeps valid 10 digit mobiles once', () => {
  const state = new State(null);
  assert.equal(dealers.load(state, [...LIST, { phone: '9810000000' }, { phone: '12345' }]), 10);
  assert.equal(dealers.load(state, LIST), 0);
});

test('slices of 3 or 4, then a 10 to 20 minute pause, only inside the window', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST);
  assert.equal(await dealers.maybeSendDealerBroadcast(deps), true);
  assert.ok(sent.length >= 3 && sent.length <= 4, `sent ${sent.length}`);
  const gap = (deps.state.data.dealerBroadcast.nextAt - IST(12)) / 60000;
  assert.ok(gap >= 10 && gap <= 20);
  const n = sent.length;
  assert.equal(await dealers.maybeSendDealerBroadcast(deps), false, 'not again straight away');
  assert.equal(sent.length, n);
  deps.now = () => IST(12) + 21 * 60000;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.ok(sent.length > n);
  const early = setup(IST(9));
  dealers.load(early.deps.state, LIST);
  assert.equal(await dealers.maybeSendDealerBroadcast(early.deps), false);
  const sunday = setup(IST(12, 0, 20));
  dealers.load(sunday.deps.state, LIST);
  assert.equal(await dealers.maybeSendDealerBroadcast(sunday.deps), false);
});

test('the message says rates include GST, offers STOP, and has no em dash', () => {
  const t = dealers.messageFor('9810000001');
  assert.match(t, /GST/);
  assert.match(t, /STOP/);
  assert.doesNotMatch(t, /[–—]/);
  assert.match(t, /Airdopes 219: ₹750/);
});

test('a dealer who says YES gets the PDF once, and the owner sees it in the combined message', async () => {
  const { sent, docs, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000001@c.us';
  const r = await handleEvent(msg('Yes', chat), deps);
  assert.equal(r.action, 'dealer_list_sent');
  assert.equal(docs.length, 1);
  assert.equal(docs[0].fn, 'Market_Rate_Price_List_11_Dec_2026.pdf');
  assert.match(docs[0].cap, /GST/);
  assert.ok(docs[0].bytes > 1000);
  const r2 = await handleEvent(msg('yes', chat), deps);
  assert.equal(r2.action, 'dealer_list_sent');
  assert.equal(docs.length, 1, 'the file is not sent twice');
  assert.ok(sent.some((s) => s.c === chat && /upar bhej di/.test(s.t)));
  assert.equal(sent.filter((s) => s.c === OWNER).length, 0, 'nothing on its own');
  assert.ok(deps.state.data.digest.some((d) => /Dealer wants the list/.test(d.text) && d.line === 'Gifting 1 dealers'));
});

test('STOP from a dealer is honoured and that number is never messaged again', async () => {
  const { sent, docs, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000002@c.us';
  const r = await handleEvent(msg('STOP', chat), deps);
  assert.equal(r.action, 'dealer_stop');
  assert.equal(docs.length, 0);
  assert.equal(deps.state.isOptedOut(chat), true);
  assert.match(sent[sent.length - 1].t, /nahi bhejenge/);
});

test('any other dealer reply is not answered by the bot (no gifting questions), it goes to the owner', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000000@c.us';
  const before = sent.length;
  const r = await handleEvent(msg('Mujhe 200 pcs Airdopes 141 chahiye, kitna discount doge', chat), deps);
  assert.equal(r.action, 'dealer_reply_forwarded');
  assert.ok(!sent.slice(before).some((s) => s.c === chat));
  assert.ok(sent.slice(before).some((s) => s.c === OWNER && /\[Dealer reply\] from \+919810000000/.test(s.t)), 'bulk quantity goes on its own');
});
