'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pickVariant, typingMs, createHumanizer } = require('../src/humanize');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');

test('different chats get different wording, the same chat is stable', () => {
  const opts = ['a', 'b', 'c'];
  const picks = new Set(['1@c.us', '2@c.us', '3@c.us', '4@c.us', '5@c.us', '6@c.us'].map((c) => pickVariant(c, opts, '2026-12-02')));
  assert.ok(picks.size > 1);
  assert.equal(pickVariant('1@c.us', opts, '2026-12-02'), pickVariant('1@c.us', opts, '2026-12-02'));
});

test('typing pause grows with length and is never instant', () => {
  assert.ok(typingMs('ok', () => 0) >= 2500);
  assert.ok(typingMs('x'.repeat(300), () => 0) > typingMs('x'.repeat(20), () => 0));
});

test('sends are spaced out one after another', async () => {
  let t = 0; const waits = [];
  const h = createHumanizer({ minGapMs: 6000, rand: () => 0, now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } });
  await Promise.all([h.beforeSend('hi'), h.beforeSend('hi')]);
  assert.equal(waits.length, 2);
  assert.ok(waits[1] >= 2500);
});

test('if a person starts chatting during the pause, the bot does not send', async () => {
  const sent = [];
  const state = new State(null);
  const humanize = { beforeSend: async () => { state.startHandoff('919876543210@c.us', 3600000, Date.now()); } };
  const deps = { state, humanize, openwa: { sendText: async (c, t) => { sent.push(t); return {}; } }, config: { staffChat: '919999900000@c.us', limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, shopify: null }, log: () => {} };
  await handleEvent({ event: 'message.received', idempotencyKey: 'h1', data: { id: 'm', from: '919876543210@c.us', body: 'hi', type: 'chat', isGroup: false } }, deps);
  assert.equal(sent.length, 0);
});
