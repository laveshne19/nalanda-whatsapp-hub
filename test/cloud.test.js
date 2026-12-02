'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createServer } = require('../src/server');
const { State } = require('../src/state');
const { verifyMetaSignature, toEvents, createCloudClient } = require('../src/cloud');

const SECRET = 'appsecret';
const sign = (b) => 'sha256=' + crypto.createHmac('sha256', SECRET).update(b).digest('hex');
const hook = (text, from = '919876543210') => ({ entry: [{ changes: [{ value: { messages: [{ id: 'wamid.1', from, type: 'text', text: { body: text } }] } }] }] });

test('signature check', () => {
  const raw = Buffer.from('{"a":1}');
  assert.ok(verifyMetaSignature(raw, sign(raw), SECRET));
  assert.ok(!verifyMetaSignature(raw, 'sha256=00', SECRET));
  assert.ok(!verifyMetaSignature(raw, sign(raw), ''));
});

test('webhook body becomes handler events', () => {
  const ev = toEvents(hook('hello'));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].data.from, '919876543210@c.us');
  assert.equal(ev[0].data.body, 'hello');
  const img = toEvents({ entry: [{ changes: [{ value: { messages: [{ id: 'w2', from: '9198', type: 'image', image: { caption: 'need this' } }] } }] }] });
  assert.equal(img[0].data.type, 'image');
  assert.equal(img[0].data.body, 'need this');
});

test('client sends text and document through the Graph API', async () => {
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push({ url, body: o.body }); return { ok: true, json: async () => ({ id: 'M1', messages: [{ id: 'wamid.out' }] }) }; };
  const c = createCloudClient({ token: 't', phoneNumberId: '123', fetchImpl });
  const r = await c.sendText('919876543210@c.us', 'hi');
  assert.equal(r.messageId, 'wamid.out');
  assert.match(calls[0].url, /\/123\/messages$/);
  assert.equal(JSON.parse(calls[0].body).to, '919876543210');
  await c.sendDocument('919876543210@c.us', Buffer.from('%PDF').toString('base64'), 'cap', 'a.pdf');
  assert.match(calls[1].url, /\/123\/media$/);
  assert.equal(JSON.parse(calls[2].body).document.id, 'M1');
});

test('server: verification handshake, bad signature, and a customer message answered on the cloud number', async () => {
  const sent = [];
  const cloud = { sendText: async (to, text) => { sent.push({ to, text }); return { messageId: 'x' }; }, sendDocument: async () => ({}), markRead: async () => {} };
  const config = { cloud: { token: 't', phoneNumberId: '1', appSecret: SECRET, verifyToken: 'vt' }, staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, shopify: null };
  const srv = createServer({ config, state: new State(null), openwa: { sendText: async () => ({}) }, fetchImpl: fetch, log: () => {}, cloud });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal(await (await fetch(`${base}/webhook/whatsapp-cloud?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42`)).text(), '42');
    assert.equal((await fetch(`${base}/webhook/whatsapp-cloud?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42`)).status, 403);
    const body = JSON.stringify(hook('hi'));
    assert.equal((await fetch(`${base}/webhook/whatsapp-cloud`, { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=bad' } })).status, 401);
    assert.equal((await fetch(`${base}/webhook/whatsapp-cloud`, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } })).status, 200);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, '919876543210@c.us');
    assert.match(sent[0].text, /Nalanda Enterprises/);
  } finally { srv.close(); }
});
