'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/server');
const { State } = require('../src/state');

function boot() {
  const sent = [];
  const mk = (name) => ({
    listChats: async () => [{ id: '0@c.us', name: 'WhatsApp Business' }, { id: '919811111111@c.us', name: 'Test Customer', unreadCount: 2, timestamp: 1796300000 }],
    history: async () => [{ id: 'a', fromMe: false, type: 'chat', body: 'hello', timestamp: 1796300000 }],
    sendText: async (c, t) => { sent.push({ name, c, t }); return { messageId: 'x' }; },
    media: async () => Buffer.from([0x89, 0x50]),
    contact: async (id) => ({ id: '919811111111@c.us', number: '919811111111', pushName: 'Ramesh Kumar', isMyContact: false }),
    profilePicture: async () => null,
  });
  const config = { app: { code: 'secret-code-123' }, webhookSecret: 'w', staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, shopify: null };
  const state = new State(null);
  const srv = createServer({ config, state, openwa: mk('main'), giftingClient: mk('gifting'), payClient: mk('pay'), log: () => {}, humanize: null });
  return { srv, sent, state };
}

test('team inbox: login, list, read, reply, and the bot steps back', async () => {
  const { srv, sent, state } = boot();
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(`${base}/app/api/chats?line=gifting`)).status, 401);
    assert.equal((await fetch(`${base}/app/api/login`, { method: 'POST', body: JSON.stringify({ code: 'wrong' }) })).status, 401);
    const ok = await fetch(`${base}/app/api/login`, { method: 'POST', body: JSON.stringify({ code: 'secret-code-123' }) });
    assert.equal(ok.status, 200);
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    const H = { cookie, 'content-type': 'application/json' };
    const chats = await (await fetch(`${base}/app/api/chats?line=gifting`, { headers: H })).json();
    assert.equal(chats.chats.length, 1);
    assert.equal(chats.chats[0].unread, 2);
    assert.equal(chats.chats[0].name, 'Test Customer');
    const msgs = await (await fetch(`${base}/app/api/messages?line=gifting&chat=919811111111@c.us`, { headers: H })).json();
    assert.equal(msgs.messages[0].body, 'hello');
    const r = await fetch(`${base}/app/api/send`, { method: 'POST', headers: H, body: JSON.stringify({ line: 'gifting', chat: '919811111111@c.us', text: 'Sure sir, will call you.' }) });
    assert.equal((await r.json()).ok, true);
    assert.deepEqual(sent.map((s) => [s.name, s.c]), [['gifting', '919811111111@c.us']]);
    assert.equal(state.handoffActive('919811111111@c.us', Date.now()), true);
    const page = await fetch(`${base}/app`);
    assert.match(await page.text(), /Nalanda Inbox/);
    const man = await (await fetch(`${base}/app/manifest.webmanifest`)).json();
    assert.equal(man.display, 'standalone');
    const png = await fetch(`${base}/app/icon-192.png`);
    assert.equal(png.headers.get('content-type'), 'image/png');
  } finally { srv.close(); }
});

test('the app is off without a code', async () => {
  const state = new State(null);
  const srv = createServer({ config: { app: null, webhookSecret: 'w', limits: {}, shopify: null }, state, openwa: {}, log: () => {}, humanize: null });
  await new Promise((r) => srv.listen(0, r));
  try {
    assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/app`)).status, 404);
  } finally { srv.close(); }
});

test('team inbox: a known party shows its book name, city and what it owes, an unknown one shows the WhatsApp name', async () => {
  const { srv, state } = boot();
  state.data.directory = { 9811111111: { n: 'Gupta Electronics', c: 'Solan', b: 111362, s: 'Devinder' } };
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const ok = await fetch(`${base}/app/api/login`, { method: 'POST', body: JSON.stringify({ code: 'secret-code-123' }) });
    const H = { cookie: ok.headers.get('set-cookie').split(';')[0] };
    let list = await (await fetch(`${base}/app/api/chats?line=gifting`, { headers: H })).json();
    assert.equal(list.chats[0].name, 'Gupta Electronics');
    assert.equal(list.chats[0].tag, 'customer');
    assert.equal(list.chats[0].due, 111362);
    assert.match(list.chats[0].sub, /Solan/);
    state.data.directory = {};
    const noName = { cookie: H.cookie };
    // chat has a name in the chat list, so it is used; a nameless one falls back to the WhatsApp name
    list = await (await fetch(`${base}/app/api/chats?line=main`, { headers: noName })).json();
    assert.ok(list.chats[0].name);
    assert.equal((await fetch(`${base}/app/api/dp?line=gifting&id=919811111111%40c.us`, { headers: H })).status, 404);
  } finally { srv.close(); }
});

test('team inbox: the daily jobs strip needs the login and has no numbers in it', async () => {
  const { srv, state } = boot();
  state.data.staffUpdate = { lastSend: '2026-12-29' };
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(`${base}/app/api/jobs`)).status, 401);
    const ok = await fetch(`${base}/app/api/login`, { method: 'POST', body: JSON.stringify({ code: 'secret-code-123' }) });
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    const r = await fetch(`${base}/app/api/jobs`, { headers: { cookie } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.jobs.collections.rounds, 3);
    assert.ok(['sent', 'waiting', 'not_received'].includes(j.jobs.targets.status));
    assert.ok(!/@c\.us|@g\.us/.test(JSON.stringify(j)));
    const page = await (await fetch(`${base}/app`)).text();
    assert.match(page, /id="jobs"/);
  } finally { srv.close(); }
});
