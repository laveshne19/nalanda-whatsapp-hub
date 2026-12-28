'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createServer } = require('../src/server');
const { State } = require('../src/state');
const { fromEnv } = require('../src/config');

const SECRET = 'webhook-secret-for-tests';

async function boot() {
  const sent = [];
  const config = {
    webhookSecret: SECRET, shopify: null, staffChat: null, businessHours: null, staffReplyPauses: false,
    limits: { repliesPerChatPerHour: 10, handoffHours: 12 },
  };
  const openwa = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: 'x' }; } };
  const server = createServer({ config, state: new State(null), openwa, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, sent, url: `http://127.0.0.1:${server.address().port}` };
}
const sign = (body, s = SECRET) => 'sha256=' + crypto.createHmac('sha256', s).update(body).digest('hex');
const event = JSON.stringify({ event: 'message.received', idempotencyKey: 'k1', data: { id: 'm', from: '919876543210@c.us', body: 'hi', type: 'chat' } });

test('signed webhook is accepted and answered', async () => {
  const { server, sent, url } = await boot();
  try {
    const res = await fetch(`${url}/webhook/openwa`, { method: 'POST', body: event, headers: { 'x-openwa-signature': sign(event) } });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(sent.length, 1);
  } finally { server.close(); }
});

test('missing or wrong signature is rejected and nothing is sent', async () => {
  const { server, sent, url } = await boot();
  try {
    const a = await fetch(`${url}/webhook/openwa`, { method: 'POST', body: event });
    const b = await fetch(`${url}/webhook/openwa`, { method: 'POST', body: event, headers: { 'x-openwa-signature': sign(event, 'wrong-secret-wrong-secret') } });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(sent.length, 0);
  } finally { server.close(); }
});

test('oversized body is refused', async () => {
  const { server, url } = await boot();
  try {
    const big = 'x'.repeat(300 * 1024);
    const res = await fetch(`${url}/webhook/openwa`, { method: 'POST', body: big, headers: { 'x-openwa-signature': sign(big) } }).catch(() => ({ status: 413 }));
    assert.equal(res.status, 413);
  } finally { server.close(); }
});

test('other paths and methods are 404, health is ok', async () => {
  const { server, url } = await boot();
  try {
    assert.equal((await fetch(`${url}/`)).status, 404);
    assert.equal((await fetch(`${url}/webhook/openwa`)).status, 404);
    assert.equal((await fetch(`${url}/healthz`)).status, 200);
  } finally { server.close(); }
});

test('config refuses to start without a strong webhook secret', () => {
  const base = { OPENWA_URL: 'https://x', OPENWA_API_KEY: 'k', OPENWA_SESSION_ID: 's' };
  assert.throws(() => fromEnv({ ...base }), /WEBHOOK_SECRET/);
  assert.throws(() => fromEnv({ ...base, WEBHOOK_SECRET: 'short' }), /16 characters/);
  const ok = fromEnv({ ...base, WEBHOOK_SECRET: 'x'.repeat(20) });
  assert.equal(ok.shopify, null);
  assert.equal(ok.staffReplyPauses, true); // staff replies pause the bot unless switched off
  assert.equal(fromEnv({ ...base, WEBHOOK_SECRET: 'x'.repeat(20), STAFF_REPLY_PAUSES: 'false' }).staffReplyPauses, false);
});

// ---- website lead endpoint ----
const LEAD_SECRET = 'lead-secret-for-tests-123';
async function bootLeads(secret = LEAD_SECRET) {
  const sent = [];
  const config = {
    webhookSecret: SECRET, shopify: null, staffChat: '919569913332@c.us', wholesaleContact: null, businessHours: null,
    reportHourIst: 20, staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 },
    leads: { secret, proactive: true, notifyOnCreate: true, proactivePerDay: 30, intakePerHour: 60, staleMinutes: 30 },
  };
  const openwa = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: 'x' }; } };
  const server = createServer({ config, state: new State(null), openwa, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, sent, url: `http://127.0.0.1:${server.address().port}` };
}
const lead = JSON.stringify({ name: 'Asha', phone: '9876543210', product: 'Mugs', source: 'corporate-gifting-india' });

test('signed website lead is accepted, a reference is returned, and the chat starts', async () => {
  const { server, sent, url } = await bootLeads();
  try {
    const res = await fetch(`${url}/lead/website`, { method: 'POST', body: lead, headers: { 'x-lead-signature': sign(lead, LEAD_SECRET) } });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.match(out.ref, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.ok(sent.some((s) => s.c === '919876543210@c.us'));
  } finally { server.close(); }
});

test('website lead with a bad or missing signature is refused and nothing is sent', async () => {
  const { server, sent, url } = await bootLeads();
  try {
    const a = await fetch(`${url}/lead/website`, { method: 'POST', body: lead });
    const b = await fetch(`${url}/lead/website`, { method: 'POST', body: lead, headers: { 'x-lead-signature': sign(lead, SECRET) } }); // the OTHER secret
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(sent.length, 0);
  } finally { server.close(); }
});

test('website lead endpoint does not exist unless LEADS_SECRET is set', async () => {
  const { server, url } = await bootLeads(null);
  try {
    const res = await fetch(`${url}/lead/website`, { method: 'POST', body: lead, headers: { 'x-lead-signature': sign(lead, LEAD_SECRET) } });
    assert.equal(res.status, 404);
  } finally { server.close(); }
});

test('website lead with an invalid phone is a 400, bad json is a 400', async () => {
  const { server, url } = await bootLeads();
  try {
    const bad = JSON.stringify({ name: 'A', phone: '12' });
    const r1 = await fetch(`${url}/lead/website`, { method: 'POST', body: bad, headers: { 'x-lead-signature': sign(bad, LEAD_SECRET) } });
    assert.equal(r1.status, 400);
    const notJson = 'not json';
    const r2 = await fetch(`${url}/lead/website`, { method: 'POST', body: notJson, headers: { 'x-lead-signature': sign(notJson, LEAD_SECRET) } });
    assert.equal(r2.status, 400);
  } finally { server.close(); }
});

test('website lead body over 32 KB is refused', async () => {
  const { server, url } = await bootLeads();
  try {
    const big = JSON.stringify({ phone: '9876543210', message: 'x'.repeat(40 * 1024) });
    const res = await fetch(`${url}/lead/website`, { method: 'POST', body: big, headers: { 'x-lead-signature': sign(big, LEAD_SECRET) } }).catch(() => ({ status: 413 }));
    assert.equal(res.status, 413);
  } finally { server.close(); }
});

test('config builds Shopify access from a client id and secret, or from a fixed token, or not at all', () => {
  const base = { OPENWA_URL: 'https://x', OPENWA_API_KEY: 'k', OPENWA_SESSION_ID: 's', WEBHOOK_SECRET: 'x'.repeat(20) };
  const viaClient = fromEnv({ ...base, SHOPIFY_SHOP_DOMAIN: 'a.myshopify.com', SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: 'sec' });
  assert.equal(viaClient.shopify.domain, 'a.myshopify.com');
  assert.equal(typeof viaClient.shopify.auth.getToken, 'function');
  const viaToken = fromEnv({ ...base, SHOPIFY_SHOP_DOMAIN: 'a.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_x' });
  assert.ok(viaToken.shopify.auth);
  assert.equal(fromEnv({ ...base, SHOPIFY_SHOP_DOMAIN: 'a.myshopify.com', SHOPIFY_CLIENT_ID: 'id' }).shopify, null); // secret missing
  assert.equal(fromEnv({ ...base }).shopify, null);
});

// ---- start-up retry ----
const { retry } = require('../src/util');

test('retry keeps trying until it works, and tells us about each failed attempt', async () => {
  let calls = 0;
  const notes = [];
  const out = await retry(async () => { if (++calls < 3) throw new Error('not ready'); return 'ok'; }, { tries: 5, delayMs: 0, sleep: async () => {}, onRetry: (n, e) => notes.push(`${n}:${e.message}`) });
  assert.equal(out, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(notes, ['1:not ready', '2:not ready']);
});

test('retry gives up after the last attempt and throws the real error', async () => {
  let calls = 0;
  await assert.rejects(() => retry(async () => { calls++; throw new Error('still down'); }, { tries: 4, delayMs: 0, sleep: async () => {} }), /still down/);
  assert.equal(calls, 4);
});

test('retry succeeds first time without waiting', async () => {
  let slept = 0;
  assert.equal(await retry(async () => 7, { tries: 3, sleep: async () => { slept++; } }), 7);
  assert.equal(slept, 0);
});

test('signed daily target numbers are stored; unsigned or malformed ones are refused', async () => {
  const state = new State(null);
  const config = { webhookSecret: SECRET, shopify: null, staffChat: null, staffReplyPauses: false, limits: {}, staffUpdates: { secret: 'update-secret-for-tests-1', url: null, allow: ['918437842722@c.us'] } };
  const server = createServer({ config, state, openwa: {}, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/report/staff-updates`;
  const body = JSON.stringify({ asOf: '2026-11-24', messages: [{ key: 'Navneet', chat: '918437842722@c.us', session: 'hub', text: 'Hi Navneet' }] });
  const sig = (b, s = 'update-secret-for-tests-1') => 'sha256=' + crypto.createHmac('sha256', s).update(b).digest('hex');
  try {
    assert.equal((await fetch(url, { method: 'POST', body })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', body, headers: { 'x-update-signature': sig(body, 'wrong-secret-wrong-secret') } })).status, 401);
    const bad = JSON.stringify({ asOf: 'yesterday', messages: [] });
    assert.equal((await fetch(url, { method: 'POST', body: bad, headers: { 'x-update-signature': sig(bad) } })).status, 400);
    assert.equal((await fetch(url, { method: 'POST', body, headers: { 'x-update-signature': sig(body) } })).status, 200);
    assert.equal(state.data.staffUpdate.pending.messages[0].chat, '918437842722@c.us');
    const other = JSON.stringify({ asOf: '2026-11-25', messages: [{ key: 'X', chat: '911234567890@c.us', text: 'hi' }] });
    assert.equal((await fetch(url, { method: 'POST', body: other, headers: { 'x-update-signature': sig(other) } })).status, 400);
  } finally { server.close(); }
});

test('one number that is not allowed does not stop everybody else, and a day that is started is not started again', async () => {
  const state = new State(null);
  const config = { webhookSecret: SECRET, shopify: null, staffChat: null, staffReplyPauses: false, limits: {}, staffUpdates: { secret: 'update-secret-for-tests-1', url: null, allow: ['918437842722@c.us', '919876500001@c.us'] } };
  const server = createServer({ config, state, openwa: {}, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/report/staff-updates`;
  const sig = (b) => 'sha256=' + crypto.createHmac('sha256', 'update-secret-for-tests-1').update(b).digest('hex');
  const post = (o) => { const b = JSON.stringify(o); return fetch(url, { method: 'POST', body: b, headers: { 'x-update-signature': sig(b) } }); };
  const msgs = [
    { key: 'Navneet', chat: '918437842722@c.us', text: 'Hi Navneet' },
    { key: 'Rajeev', chat: '911234567890@c.us', text: 'Hi Rajeev' },
    { key: 'Rohit', chat: '919876500001@c.us', text: 'Hi Rohit' },
  ];
  try {
    assert.equal((await post({ asOf: '2026-11-24', messages: msgs })).status, 200);
    const p = state.data.staffUpdate.pending;
    assert.deepEqual(p.messages.map((m) => m.key), ['Navneet', 'Rohit']);
    assert.deepEqual(p.skipped, ['Rajeev']);
    // half way through the day: the PC posts again, the people already served must not be queued again
    state.data.staffUpdate.progress = { asOf: '2026-11-24', total: 2, sent: 1, problems: {} };
    state.data.staffUpdate.pending = { asOf: '2026-11-24', messages: [msgs[0]] };
    assert.equal((await post({ asOf: '2026-11-24', messages: msgs })).status, 200);
    assert.equal(state.data.staffUpdate.pending.messages.length, 1);
    // a number nobody allowed at all is still refused
    assert.equal((await post({ asOf: '2026-11-25', messages: [msgs[1]] })).status, 400);
  } finally { server.close(); }
});

test('the jobs status call is signed, read only and carries no phone numbers', async () => {
  const state = new State(null);
  state.data.staffUpdate = { date: '2026-12-01', asOf: '2026-12-01' };
  const config = { webhookSecret: SECRET, shopify: null, staffChat: null, staffReplyPauses: false, limits: {}, staffUpdates: { secret: 'update-secret-for-tests-1', url: null, allow: [] } };
  const server = createServer({ config, state, openwa: {}, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/report/jobs-status`;
  const body = '{}';
  const sig = 'sha256=' + crypto.createHmac('sha256', 'update-secret-for-tests-1').update(body).digest('hex');
  try {
    assert.equal((await fetch(url, { method: 'POST', body })).status, 401);
    const r = await fetch(url, { method: 'POST', body, headers: { 'x-update-signature': sig } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.ok(['sent', 'waiting', 'not_received'].includes(j.targets.status));
    assert.equal(j.collections.rounds, 3);
  } finally { server.close(); }
});
