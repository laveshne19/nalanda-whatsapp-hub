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
  assert.match(a[0].t, /bulk enquir/);
  assert.ok(a.length >= 2, 'the single bulk alert follows');
  assert.match(a[1].t, /giftingsolutions\.in/);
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

test('non-bulk gifting enquiries are not sent one by one: one combined message an hour later, each customer once', async () => {
  const { sent, deps } = setup(IST(13), 'gifting', 'gifting2');
  const c = '919811100030@c.us';
  await handleEvent(msg('Hi', c), deps);
  await handleEvent(msg('need 4 steel bottles budget 300 each', c), deps);
  await handleEvent(msg('any colour', c), deps);
  assert.equal(alerts(sent).length, 0, 'nothing on its own');
  await maybeSendDigest(deps);
  assert.equal(alerts(sent).length, 0, 'not yet, an hour has not passed');
  deps.now = () => IST(14, 5);
  await maybeSendDigest(deps);
  const a = alerts(sent);
  assert.equal(a.length, 1);
  assert.match(a[0].t, /^Combined update/);
  assert.match(a[0].t, /1\. \+919811100030 \(Gifting 2\)/);
  assert.match(a[0].t, /swipe-reply/);
  assert.equal(deps.state.data.digest.length, 0);
});

test('a swipe-reply to the combined message goes to the customer whose number it starts with', async () => {
  const { sent, deps } = setup(IST(15), 'main');
  const combined = 'Combined update from your WhatsApp numbers:\n\nGifting 1:\n1. +919811100031 (Gifting 1) share link / price?\n2. +919811100032 (Gifting 2) rate for 5 bottles\n\nTo reply to one of them, swipe-reply to this message and start with the number.';
  const ev = (body) => ({ event: 'message.received', idempotencyKey: `cr${++k}`, data: { id: `o${k}`, from: OWNER, body, type: 'chat', isGroup: false, quotedMessage: { body: combined } } });
  deps.giftingClient = { sendText: async (c, t) => { sent.push({ c, t, via: 'g1' }); return { messageId: 'g' + k }; } };
  deps.gifting2Client = { sendText: async (c, t) => { sent.push({ c, t, via: 'g2' }); return { messageId: 'h' + k }; } };
  const r = await handleEvent(ev('2 Hello sir, for 5 bottles the rate is 450 each'), deps);
  assert.equal(r.action, 'relayed');
  const out = sent.find((s) => s.c === '919811100032@c.us');
  assert.equal(out.via, 'g2');
  assert.match(out.t, /rate is 450 each/);
  const r2 = await handleEvent(ev('yes it is available'), deps);
  assert.equal(r2.action, 'relay_unclear');
  assert.ok(sent.some((s) => s.c === OWNER && /Which customer is this for/.test(s.t)));
});

test('another company chatbot (JioMart style) is never answered, never alerted, and stays muted', async () => {
  const { sent, deps } = setup(IST(12), 'gifting');
  const bot = '917676892622@c.us';
  const r1 = await handleEvent({ event: 'message.received', idempotencyKey: 'jm1', data: { id: 'jm1', from: bot, body: '', type: 'unknown', isGroup: false } }, deps);
  assert.equal(r1.action, 'ignored_unsupported');
  const r2 = await handleEvent(msg('Great to have you here! Here’s what’s waiting for you today:', bot), deps);
  assert.equal(r2.action, 'ignored_automated');
  const r3 = await handleEvent(msg('Looking for information about products?', bot), deps);
  assert.equal(r3.action, 'ignored_muted');
  const r4 = await handleEvent({ event: 'message.received', idempotencyKey: 'jm4', data: { id: 'jm4', from: bot, body: '', type: 'image', isGroup: false } }, deps);
  assert.equal(r4.action, 'ignored_muted');
  assert.equal(sent.length, 0);
});

test('a customer the team is already chatting with on the phone is not forwarded to the owner', async () => {
  const { sent, deps } = setup(IST(12), 'gifting');
  deps.config.staffReplyPauses = true;
  const c = '918872087070@c.us';
  await handleEvent(msg('Need 30 smartwatches budget 1200 each', c), deps);
  await handleEvent(msg('this one or similar', c), deps);
  const before = sent.length;
  await handleEvent({ event: 'message.sent', data: { id: 'phone1', to: c, chatId: c, body: 'astra 4 model available' } }, deps);
  await handleEvent(msg('share link', c), deps);
  await handleEvent(msg('rubber strap ?', c), deps);
  assert.equal(sent.length, before);
  assert.equal((deps.state.data.digest || []).filter((d) => /share link|rubber strap/.test(d.text)).length, 0);
});

test('a link with tracking codes does not turn into a quantity', async () => {
  const { sent, deps } = setup(IST(12), 'gifting');
  const c = '918872087071@c.us';
  await handleEvent(msg('https://www.boat-lifestyle.com/products/wave-sigma-smartwatch?srsltid=AY6E960a9TfeMw1iyGa5vJi8SmmlOxOWFEkROcAVSu9p22uTfRPpCclc', c), deps);
  assert.ok(sent.length >= 1);
  assert.doesNotMatch(sent[0].t, /\b(60|960)\b/);
});

test('two messages in a row we cannot follow: stop asking and hand it to the team', async () => {
  const { sent, deps } = setup(IST(12), 'gifting');
  const c = '919811100040@c.us';
  await handleEvent(msg('need gifts for diwali', c), deps);
  await handleEvent(msg('ok', c), deps);
  const n1 = sent.length;
  await handleEvent(msg('hmm', c), deps);
  const lastText = sent[sent.length - 1].t;
  assert.match(lastText, /noted|team/i);
  assert.ok(sent.length >= n1);
});

test('a combined update that cannot be delivered is kept and sent on the next try, never lost', async () => {
  const { sent, deps } = setup(IST(14), 'gifting', 'gifting2');
  deps.state.data.digest = [{ at: IST(14), tier: 'other', line: 'Gifting 2', text: '[Customer] +91 98111 00022 wrote: need a quote for staff gifts' }];
  let down = true;
  deps.openwa = { sendText: async (c, t) => { if (down && c === OWNER) throw new Error('timeout'); sent.push({ c, t }); return { messageId: 'z' + sent.length }; }, history: async () => [] };
  deps.now = () => IST(16);
  assert.equal(await maybeSendDigest(deps), false);
  assert.equal(alerts(sent).length, 0);
  assert.equal(deps.state.data.digest.length, 1, 'the message is still queued');
  down = false;
  assert.equal(await maybeSendDigest(deps), true);
  assert.equal(alerts(sent).length, 1);
  assert.equal(deps.state.data.digest.length, 0);
});
