'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkHealth } = require('../src/health');
const { State } = require('../src/state');

function setup(statuses) {
  const sent = [];
  const mk = (key) => ({
    status: async () => { const s = statuses[key]; if (s instanceof Error) throw s; return s; },
    sendText: async (c, t) => { sent.push({ key, c, t }); return { messageId: `m${sent.length}` }; },
  });
  const deps = {
    state: new State(null),
    config: { staffChat: '919999900000@c.us' },
    openwa: mk('main'), giftingClient: mk('gifting'), gifting2Client: mk('gifting2'), payClient: mk('pay'),
    log: () => {},
  };
  return { sent, deps };
}
const MIN = 60000;
const noon = Date.now();

test('a number that stays down is reported once, from a number that is still connected', async () => {
  const st = { main: 'disconnected', gifting: 'ready', gifting2: 'ready', pay: 'ready' };
  const { sent, deps } = setup(st);
  assert.equal(await checkHealth(deps, noon), 'quiet'); // just noticed, wait before telling anyone
  assert.equal(await checkHealth(deps, noon + 5 * MIN), 'sent');
  assert.equal(sent.length, 1);
  assert.match(sent[0].t, /main number \(Shopify\) is disconnected/);
  assert.equal(sent[0].key, 'gifting');
  assert.equal(await checkHealth(deps, noon + 8 * MIN), 'quiet'); // no second message for the same outage
  assert.equal(sent.length, 1);
});

test('a quick reconnect stays quiet, and coming back is announced after an alert', async () => {
  const st = { main: 'disconnected', gifting: 'ready', gifting2: 'ready', pay: 'ready' };
  const { sent, deps } = setup(st);
  await checkHealth(deps, noon);
  st.main = 'ready';
  await checkHealth(deps, noon + 3 * MIN);
  assert.equal(sent.length, 0);
  st.main = 'disconnected';
  await checkHealth(deps, noon + 6 * MIN);
  await checkHealth(deps, noon + 11 * MIN);
  assert.equal(sent.length, 1);
  st.main = 'ready';
  await checkHealth(deps, noon + 14 * MIN);
  assert.equal(sent.length, 2);
  assert.match(sent[1].t, /is back online/);
});

test('nothing is sent when the server does not answer, or when no number is left to send from', async () => {
  const down = new Error('connection reset');
  const a = setup({ main: down, gifting: down, gifting2: down, pay: down });
  assert.equal(await checkHealth(a.deps, noon), 'no_answer');
  assert.equal(a.sent.length, 0);
  const b = setup({ main: 'disconnected', gifting: 'disconnected', gifting2: 'disconnected', pay: 'disconnected' });
  await checkHealth(b.deps, noon);
  assert.equal(await checkHealth(b.deps, noon + 5 * MIN), 'quiet');
  assert.equal(b.sent.length, 0);
});

test('night time alerts wait for the morning', async () => {
  const night = Date.UTC(2026, 11, 16, 19, 0); // 00:30 IST
  const { sent, deps } = setup({ main: 'disconnected', gifting: 'ready', gifting2: 'ready', pay: 'ready' });
  await checkHealth(deps, night);
  assert.equal(await checkHealth(deps, night + 5 * MIN), 'quiet');
  assert.equal(sent.length, 0);
});
