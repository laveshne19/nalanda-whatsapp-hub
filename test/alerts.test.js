'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');
const { maybeSendDigest } = require('../src/alerts');
const boatlist = require('../src/boatlist');

const OWNER = '919999900000@c.us';
const IST = (h, m = 0) => Date.UTC(2026, 11, 10, h, m) - 330 * 60000; // 10 Dec 2026, h:m IST
function setup(now, channel = 'main', line) {
  const sent = [];
  const openwa = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: 'a' + sent.length }; }, history: async () => [] };
  const config = { staffChat: OWNER, staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  return { sent, deps: { state: new State(null), openwa, config, channel, line, log: () => {}, now: () => now, digestPauseMs: 0, boatPauseMs: 0 } };
}
let k = 0;
const msg = (body, from = '919811100020@c.us') => ({ event: 'message.received', idempotencyKey: `al${++k}`, data: { id: `m${k}`, from, body, type: 'chat', isGroup: false } });
const alerts = (sent) => sent.filter((s) => s.c === OWNER);

test('main number: a complaint is answered but the owner is not messaged', async () => {
  const { sent, deps } = setup(IST(12));
  await handleEvent(msg('boAt Airdopes stopped working, need warranty'), deps);
  assert.ok(sent.some((s) => s.c !== OWNER), 'customer got a reply');
  assert.equal(alerts(sent).length, 0);
});

test('main number: a bulk need alerts the owner in the day', async () => {
  const { sent, deps } = setup(IST(12));
  await handleEvent(msg('Need 200 pcs boat airdopes wholesale price'), deps);
  await handleEvent(msg('budget 900 each'), deps);
  assert.ok(alerts(sent).length >= 1);
});

test('after 8 PM nothing is sent one by one, at 10 AM one compiled message and then the single alerts', async () => {
  const { sent, deps } = setup(IST(22), 'gifting', 'gifting2');
  await handleEvent(msg('Hi from giftingsolutions.in', '919811100021@c.us'), deps);
  await handleEvent(msg('need 100 steel bottles budget 400 each', '919811100021@c.us'), deps);
  await handleEvent(msg('any good brand is fine', '919811100021@c.us'), deps);
  assert.equal(alerts(sent).length, 0, 'held overnight');
  assert.ok(deps.state.data.digest.length >= 1);
  deps.now = () => IST(10, 5);
  await maybeSendDigest(deps);
  const a = alerts(sent);
  assert.match(a[0].t, /came in between 8 PM and 10 AM/);
  assert.match(a[0].t, /Gifting 2/);
  assert.ok(a.length >= 2, 'the single alert follows');
  assert.equal(deps.state.data.digest.length, 0);
});

test('boAt list goes out at 11:36 once a day and not when the list is old', async () => {
  const { sent, deps } = setup(IST(11, 40));
  const list = '*boAt STOCK LIST – 10 Dec 2026*\n\n' + 'Airdopes 141: 100 pcs\n'.repeat(5) + '\n\nStone: 50 pcs\n';
  assert.ok(boatlist.store(deps.state, list) > 0);
  assert.equal(await boatlist.maybeSendBoatList(deps), true);
  assert.equal(await boatlist.maybeSendBoatList(deps), false);
  assert.match(alerts(sent)[0].t, /boAt STOCK LIST – 10 Dec 2026/);
  const old = setup(IST(16, 40));
  old.deps.state.data.boat = { text: list, made: '2026-12-05', storedAt: 1 };
  await boatlist.maybeSendBoatList(old.deps);
  assert.match(alerts(old.sent)[0].t, /not sent/);
});
