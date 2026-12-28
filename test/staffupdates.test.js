'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { maybeSendStaffUpdates, cleanText } = require('../src/staffupdates');
const { State } = require('../src/state');

const file = {
  asOf: '2026-11-24',
  messages: [
    { key: 'Navneet', chat: '918437842722@c.us', session: 'hub', text: 'Hi Navneet, sales 75% of target' },
    { key: 'Team', chat: '120363408432965121@g.us', session: 'pay', text: 'Hi team – sales 27%' },
  ],
};

function setup(over = {}) {
  const sent = [];
  const t = Date.parse('2026-11-25T12:00:00+05:30');
  const mk = (tag) => ({ sendText: async (chat, text) => { sent.push({ tag, chat, text }); return { messageId: tag + sent.length }; } });
  const deps = {
    state: new State(null), now: () => t, sleep: async () => {}, log: () => {},
    config: { staffChat: '919999900000@c.us', staffUpdates: { url: 'https://x/u.json', hour: 11, lastHour: 19 } },
    fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify(file) }),
    openwa: mk('hub'),
    payClient: mk('pay'),
    ...over,
  };
  return { deps, sent };
}

test('cleanText never lets a dash through', () => {
  assert.equal(cleanText('a — b – c'), 'a , b , c');
});

test('sends each message from the right number, once a day, and tells the owner', async () => {
  const { deps, sent } = setup();
  assert.equal(await maybeSendStaffUpdates(deps), 2);
  assert.equal(sent[0].tag, 'hub');
  assert.equal(sent[1].tag, 'pay');
  assert.equal(sent[1].text, 'Hi team , sales 27%');
  assert.match(sent[2].text, /Target messages sent: 2 of 2/);
  assert.equal(deps.state.data.staffUpdate.lastSend, '2026-11-25');
  const n = sent.length;
  assert.equal(await maybeSendStaffUpdates(deps), 0);
  assert.equal(sent.length, n);
});

test('does not send before the hour, or when the file is the same as last time', async () => {
  const early = setup({ now: () => Date.parse('2026-11-25T09:00:00+05:30') });
  assert.equal(await maybeSendStaffUpdates(early.deps), 0);
  assert.equal(early.sent.length, 0);

  const { deps, sent } = setup();
  deps.state.data.staffUpdate = { hash: null, asOf: '2026-11-24', date: '2026-11-24' };
  assert.equal(await maybeSendStaffUpdates(deps), 0);
  assert.equal(sent.length, 0);
});

test('a missing second number is retried later and reported at the end of the day, not crashed on', async () => {
  const { deps, sent } = setup({ payClient: null });
  assert.equal(await maybeSendStaffUpdates(deps), 1);
  assert.equal(sent.length, 1); // no summary yet, that person is still being retried
  assert.equal(deps.state.data.staffUpdate.pending.messages.length, 1);
  deps.now = () => Date.parse('2026-11-25T19:30:00+05:30');
  deps._suAt = 0;
  assert.equal(await maybeSendStaffUpdates(deps), 0);
  assert.match(sent[sent.length - 1].text, /Target messages sent: 1 of 2\. Not sent: Team \(that number is not connected to the hub\)/);
  assert.equal(deps.state.data.staffUpdate.pending, null);
});

test('only the people who did not get it are retried, nobody receives it twice', async () => {
  const { deps, sent } = setup();
  let navneetDown = true;
  deps.openwa = { sendText: async (chat, text) => { if (navneetDown) throw new Error('timeout'); sent.push({ tag: 'hub', chat, text }); return { messageId: 'x' }; } };
  assert.equal(await maybeSendStaffUpdates(deps), 1); // the group went out
  assert.equal(sent.filter((m) => m.tag === 'pay').length, 1);
  assert.deepEqual(deps.state.data.staffUpdate.pending.messages.map((m) => m.key), ['Navneet']);
  assert.ok(!sent.some((m) => /Target messages sent/.test(m.text)));
  navneetDown = false;
  deps._suAt = 0;
  assert.equal(await maybeSendStaffUpdates(deps), 1);
  assert.equal(sent.filter((m) => m.tag === 'pay').length, 1);
  assert.equal(sent.filter((m) => m.chat === '918437842722@c.us').length, 1);
  assert.match(sent[sent.length - 1].text, /Target messages sent: 2 of 2\./);
  assert.equal(deps.state.data.staffUpdate.date, '2026-11-25');
});

test('people left out because their number is not allowed are named in the summary', async () => {
  const { deps, sent } = setup();
  deps.state.data.staffUpdate = { hash: null, asOf: null, date: null, pending: { ...file, skipped: ['Rajeev', 'Sumit'] } };
  await maybeSendStaffUpdates(deps);
  assert.match(sent[sent.length - 1].text, /Left out because the number is not on the allowed list: Rajeev, Sumit\./);
});

test('the owner note still arrives when the main number cannot send', async () => {
  const { deps, sent } = setup();
  deps.giftingClient = { sendText: async (chat, text) => { sent.push({ tag: 'gifting', chat, text }); return { messageId: 'g' }; } };
  deps.openwa = { sendText: async (chat) => { if (chat === deps.config.staffChat) throw new Error('timeout'); sent.push({ tag: 'hub', chat }); return { messageId: 'h' }; } };
  await maybeSendStaffUpdates(deps);
  const note = sent.find((m) => /Target messages sent/.test(m.text || ''));
  assert.ok(note && note.tag === 'gifting');
});

test('numbers pushed by the office job are sent without any link', async () => {
  const { deps, sent } = setup();
  deps.config.staffUpdates = { url: null, secret: 'x'.repeat(20), hour: 11, lastHour: 19 };
  deps.state.data.staffUpdate = { hash: null, asOf: null, date: null, pending: file };
  assert.equal(await maybeSendStaffUpdates(deps), 2);
  assert.equal(deps.state.data.staffUpdate.pending, null);
  assert.equal(await maybeSendStaffUpdates(deps), 0);
});

test('if every send fails the numbers are kept and sent on the next try, not skipped for the day', async () => {
  const { deps, sent } = setup();
  let down = true;
  const flaky = { sendText: async (chat, text) => { if (down) { const e = new Error('HTTP 409'); throw e; } sent.push({ chat, text }); return { messageId: 'x' }; } };
  deps.openwa = flaky;
  deps.payClient = flaky;
  assert.equal(await maybeSendStaffUpdates(deps), 0);
  assert.equal(deps.state.data.staffUpdate.date, null);
  assert.ok(deps.state.data.staffUpdate.pending);
  down = false;
  deps._suAt = 0;
  assert.equal(await maybeSendStaffUpdates(deps), 2);
  assert.equal(deps.state.data.staffUpdate.pending, null);
});
