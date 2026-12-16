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

test('a model name gets its rate from the list, and the owner is told', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000000@c.us';
  const before = sent.length;
  const r = await handleEvent(msg('Eidos 138 price please', chat), deps);
  assert.equal(r.action, 'dealer_price_answered');
  const reply = sent.slice(before).find((s) => s.c === chat);
  assert.ok(reply && /₹727/.test(reply.t) && /GST/.test(reply.t), 'rate and GST in the reply');
  assert.doesNotMatch(reply.t, /[–—]/);
  assert.ok(sent.slice(before).some((s) => s.c === OWNER && /\[Dealer asked a rate/.test(s.t)));
});

test('a whole range gets the list screenshots when the client can send images', async () => {
  const { deps } = setup(IST(12));
  const images = [];
  deps.giftingClient.sendImage = async (c, b64, cap, fn) => { images.push({ c, fn, bytes: b64.length }); return { messageId: `i${images.length}` }; };
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const r = await handleEvent(msg('airdopes rates', '919810000000@c.us'), deps);
  assert.equal(r.action, 'dealer_price_answered');
  assert.ok(images.length >= 1 && images[0].bytes > 1000);
});

test('a delivery question is answered for the dealer city', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, [{ phone: '9810000050', name: 'Ravi', market: 'Bangalore SP Road' }]);
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000050@c.us';
  const r = await handleEvent(msg('delivery kitne din mein hogi', chat), deps);
  assert.equal(r.action, 'dealer_delivery_answered');
  assert.match(sent[sent.length - 1].t, /4 din/);
});

test('something the bot cannot understand gets a holding line and the owner is told exactly what was asked', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000001@c.us';
  const r = await handleEvent(msg('bhai wo kal wala scheme kya hai', chat), deps);
  assert.equal(r.action, 'dealer_not_understood');
  assert.ok(sent.some((s) => s.c === chat && /team se/.test(s.t)));
  assert.ok(sent.some((s) => s.c === OWNER && /could not understand/.test(s.t) && /scheme/.test(s.t)));
});

test('an order with a quantity is acknowledged and reaches the owner on its own', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000002@c.us';
  const r = await handleEvent(msg('order karna hai 200 pcs', chat), deps);
  assert.equal(r.action, 'dealer_order');
  assert.ok(sent.some((s) => s.c === OWNER && /\[Dealer wants to order\]/.test(s.t)));
});

test('quiet dealers get a follow-up after two days, replied ones and STOP ones do not, and a second one later', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const sentTo = Object.keys(deps.state.data.dealers);
  const chatA = sentTo[0];
  await handleEvent(msg('Yes', sentTo[1]), deps); // got the list
  const stopChat = sentTo[2];
  if (stopChat) await handleEvent(msg('stop', stopChat), deps);
  deps.now = () => IST(12) + 20 * 3600000;
  assert.equal(dealers.followUpsDue(deps.state, deps.now()).length, 0, 'too early');
  const later = IST(12, 0, 18) + 3600000; // two days on, inside the window
  deps.now = () => later;
  const due = dealers.followUpsDue(deps.state, later).map((x) => x.chatId);
  assert.ok(due.includes(chatA));
  assert.ok(!due.includes(stopChat), 'STOP is never followed up');
  const n = sent.length;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.ok(sent.length > n, 'follow-ups went out');
  assert.ok(sent.slice(n).every((s) => !/[–—]/.test(s.t)));
  assert.equal(deps.state.data.dealers[chatA].fu, 1);
  const last = later + 4 * 24 * 3600000;
  deps.now = () => last;
  deps.state.data.dealerBroadcast.nextAt = 0;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.equal(deps.state.data.dealers[chatA].fu, 2);
  deps.now = () => last + 10 * 24 * 3600000;
  assert.equal(dealers.followUpsDue(deps.state, deps.now()).filter((x) => x.chatId === chatA).length, 0, 'only two follow-ups');
});

test('the intro message has the trust lines and the delivery days', () => {
  const t = dealers.messageFor('9810000001');
  assert.match(t, /10 saal/);
  assert.match(t, /8 saal/);
  assert.match(t, /Delhi: aaj order, kal delivery/);
  assert.match(t, /Bangalore: 4 din/);
  assert.match(t, /Jaipur \/ Rajasthan: 2 se 3 din/);
});
