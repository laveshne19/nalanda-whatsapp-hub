'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const { maybeWatchDaily, dailyJobs } = require('../src/watch');
const { State } = require('../src/state');

const OWNER = '919999900000@c.us';
const IST = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m) - 330 * 60000; // Dec 2026
function setup(now) {
  const sent = [];
  const deps = {
    state: new State(null), now: () => now, log: () => {},
    config: { staffChat: OWNER, staffUpdates: { secret: 'x'.repeat(20), url: null, hour: 11, lastHour: 19 } },
    openwa: { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: 'm' + sent.length }; } },
  };
  return { deps, sent };
}

test('when no target file and no collection file arrived, the owner is told once, in the morning', async () => {
  const { deps, sent } = setup(IST(28, 12, 5)); // Monday 12:05
  assert.equal(await maybeWatchDaily(deps), true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].t, /target file has not reached the hub/);
  assert.match(sent[0].t, /collection file has reached the hub today|No salesperson collection file/);
  assert.equal(await maybeWatchDaily(deps), false); // not again the same day
  assert.equal(sent.length, 1);
});

test('nothing is said when the files came and went out', async () => {
  const { deps, sent } = setup(IST(28, 12, 5));
  deps.state.data.staffUpdate = { date: '2026-12-28', lastSend: '2026-12-28', asOf: '2026-12-28' };
  deps.state.data.collections = { day: '2026-12-28', done: [0], pending: null };
  assert.equal(await maybeWatchDaily(deps), false);
  assert.equal(sent.length, 0);
});

test('a file that is waiting to be sent is not reported as missing', async () => {
  const { deps, sent } = setup(IST(28, 12, 5));
  deps.state.data.staffUpdate = { pending: { asOf: '2026-12-28', messages: [{ key: 'A' }] } };
  deps.state.data.collections = { day: '2026-12-28', done: [], pending: { day: '2026-12-28', items: [{ name: 'A' }] } };
  await maybeWatchDaily(deps);
  assert.equal(sent.length, 0);
});

test('it waits for the hour, and Sunday is a rest day', async () => {
  const early = setup(IST(28, 9, 0));
  assert.equal(await maybeWatchDaily(early.deps), false);
  const sunday = setup(IST(27, 12, 5)); // Sunday 27 Dec 2026
  assert.equal(await maybeWatchDaily(sunday.deps), false);
  assert.equal(sunday.sent.length, 0);
});

test('the jobs summary has no numbers, links or secrets', () => {
  const { deps } = setup(IST(28, 12, 5));
  deps.state.data.staffUpdate = { date: '2026-12-28', lastSend: '2026-12-28', asOf: '2026-12-28', pending: null };
  deps.state.data.collections = { day: '2026-12-28', done: [0, 1], pending: { day: '2026-12-28', items: [{ name: 'A', chat: '919876543210@c.us', text: 'https://x/#k=abc', done: false }] } };
  const j = dailyJobs(deps.state, IST(28, 12, 5));
  assert.equal(j.targets.status, 'sent');
  assert.equal(j.collections.roundsDoneToday, 2);
  assert.equal(j.collections.waitingFor, 1);
  assert.ok(!/9198765|#k=|abc/.test(JSON.stringify(j)));
});

test('a day that was only marked as handled, with an old file, is not reported as sent', async () => {
  const { deps, sent } = setup(IST(28, 12, 5));
  deps.state.data.staffUpdate = { date: '2026-12-28', asOf: '2026-12-23', hash: 'x' }; // the old code marked the day handled with nothing sent
  assert.equal(dailyJobs(deps.state, IST(28, 12, 5)).targets.status, 'not_received');
  await maybeWatchDaily(deps);
  assert.match(sent[0].t, /last one was for 2026-12-23/);
});
