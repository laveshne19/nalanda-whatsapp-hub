'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { State } = require('../src/state');
const collections = require('../src/collections');

const OWNER = '919999900000@c.us';
const A = '919800000001@c.us';
const B = '919800000002@c.us';
const IST = (h, m = 0, day = 19) => Date.UTC(2026, 11, day, h, m) - 330 * 60000;
const config = { staffChat: OWNER, staffUpdates: { allow: [A, B] } };
const file = (generated, extra = []) => ({
  generated,
  messages: [
    { salesperson: 'Atinder Singh', phone: '9800000001', message: '*Nalanda Enterprises* - 19-Dec-2026\nHi Atinder, Open your app: https://x.github.io/s/atinder/#k=aaa' },
    { salesperson: 'Navneet Gora', phone: '919800000002', message: 'Hi Navneet, Open your app: https://x.github.io/s/navneet/#k=bbb' },
    ...extra,
  ],
});
function setup(now) {
  const sent = [];
  const openwa = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: `m${sent.length}` }; } };
  return { sent, deps: { state: new State(null), openwa, config, now: () => now, collectionPauseMs: 0, sleep: async () => {}, log: () => {} } };
}

test('a file from today is accepted, nothing goes out before 10 AM', async () => {
  const { sent, deps } = setup(IST(9, 40));
  const r = collections.accept(deps.state, config, file('2026-12-19 09:31'), deps.now());
  assert.equal(r.ok, true);
  assert.equal(r.count, 2);
  assert.equal(await collections.maybeSendCollections(deps), 0);
  assert.equal(sent.length, 0);
  deps.now = () => IST(10, 5);
  assert.equal(await collections.maybeSendCollections(deps), 2);
  const toA = sent.find((s) => s.c === A);
  const toB = sent.find((s) => s.c === B);
  assert.match(toA.t, /#k=aaa/);
  assert.doesNotMatch(toA.t, /#k=bbb/);
  assert.match(toB.t, /#k=bbb/);
  assert.doesNotMatch(toB.t, /#k=aaa/);
  assert.ok(sent.some((s) => s.c === OWNER && /sent to 2 of 2/.test(s.t)));
  assert.ok(!sent.filter((s) => s.c === OWNER).some((s) => /#k=/.test(s.t)), 'the owner summary never carries a private link');
  assert.doesNotMatch(JSON.stringify(deps.state.data.collections), /#k=/, 'links are not kept after sending');
});

test('stale data is refused and never sent', () => {
  const { deps } = setup(IST(10, 5));
  const r = collections.accept(deps.state, config, file('2026-12-18 19:15'), deps.now());
  assert.equal(r.ok, false);
  assert.equal(r.status, 409);
  assert.equal(deps.state.data.collections && deps.state.data.collections.pending, undefined);
});

test('pending data that turns old overnight is dropped and the owner is told', async () => {
  const { sent, deps } = setup(IST(8, 0));
  collections.accept(deps.state, config, file('2026-12-19 07:00'), deps.now());
  deps.now = () => IST(10, 30, 20);
  assert.equal(await collections.maybeSendCollections(deps), 0);
  assert.ok(sent.every((s) => s.c === OWNER) && /not from today/.test(sent[0].t));
});

test('a number that is not on the allowed list, a missing number and a double-link message are skipped and reported', async () => {
  const { sent, deps } = setup(IST(10, 5));
  const r = collections.accept(deps.state, config, file('2026-12-19 09:31', [
    { salesperson: 'Stranger', phone: '9811111111', message: 'Hi https://x/#k=zzz' },
    { salesperson: 'No Phone', phone: '', message: 'Hi https://x/#k=yyy' },
    { salesperson: 'Mixed Up', phone: '9800000001', message: 'https://x/#k=1 and https://y/#k=2' },
  ]), deps.now());
  assert.equal(r.count, 2);
  assert.equal(r.missing.length, 3);
  await collections.maybeSendCollections(deps);
  assert.ok(!sent.some((s) => /#k=(zzz|yyy)/.test(s.t)));
  assert.ok(sent.some((s) => s.c === OWNER && /Skipped: Stranger/.test(s.t) && /No Phone/.test(s.t)));
});

test('once sent for the day, a later refresh the same day is not sent again', async () => {
  const { sent, deps } = setup(IST(10, 5));
  collections.accept(deps.state, config, file('2026-12-19 09:31'), deps.now());
  await collections.maybeSendCollections(deps);
  const n = sent.length;
  deps.now = () => IST(13, 0);
  const r = collections.accept(deps.state, config, file('2026-12-19 12:35'), deps.now());
  assert.match(r.note, /already sent/);
  await collections.maybeSendCollections(deps);
  assert.equal(sent.length, n);
});

test('a failed send is retried later and the rest still go', async () => {
  const { sent, deps } = setup(IST(10, 5));
  let fail = true;
  const real = deps.openwa.sendText;
  deps.openwa.sendText = async (c, t) => { if (c === A && fail) throw new Error('reconnecting'); return real(c, t); };
  collections.accept(deps.state, config, file('2026-12-19 09:31'), deps.now());
  assert.equal(await collections.maybeSendCollections(deps), 1);
  assert.ok(sent.some((s) => s.c === B));
  fail = false;
  deps.now = () => IST(10, 30);
  assert.equal(await collections.maybeSendCollections(deps), 1);
  assert.ok(sent.some((s) => s.c === A && /#k=aaa/.test(s.t)));
});

test('phone numbers are read in the usual spellings', () => {
  assert.equal(collections.chatFor('9800000001'), A);
  assert.equal(collections.chatFor('+91 98000 00001'), A);
  assert.equal(collections.chatFor('919800000001'), A);
  assert.equal(collections.chatFor(''), null);
  assert.equal(collections.chatFor('12345'), null);
});
