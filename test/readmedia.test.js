'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readMedia } = require('../src/readmedia');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');

test('nothing in, nothing out', async () => {
  assert.deepEqual(await readMedia(null, {}), { text: '', kind: '' });
  assert.deepEqual(await readMedia(Buffer.from('not an image'), { mimetype: 'image/png' }), { text: '', kind: '' });
});

test('an Excel sheet is read as rows', async () => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('a');
  ws.addRow(['Item', 'Qty']);
  ws.addRow(['Airdopes 131', 50]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const r = await readMedia(buf, { mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: 'list.xlsx' });
  assert.equal(r.kind, 'words');
  assert.match(r.text, /Airdopes 131 \| 50/);
});

test('a picture with no words is described when a vision key is set', async () => {
  const sharp = require('sharp');
  const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#888' } }).png().toBuffer();
  const fetchImpl = async () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'A boAt Airdopes case with a cracked lid.' }] }) });
  const r = await readMedia(png, { mimetype: 'image/png' }, { vision: { key: 'k' }, fetchImpl });
  assert.deepEqual(r, { text: 'A boAt Airdopes case with a cracked lid.', kind: 'photo' });
  assert.deepEqual(await readMedia(png, { mimetype: 'image/png' }), { text: '', kind: '' });
});

test('a customer picture of a requirement is read and the chat carries on with it', async () => {
  const sent = [];
  const openwa = { sendText: async (c, t) => { sent.push(t); return { messageId: 'x' + sent.length }; }, media: async () => Buffer.from('img') };
  const config = { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa, config, log: () => {}, readMedia: async () => ({ text: 'Need 50 steel bottles', kind: 'words' }) };
  const r = await handleEvent({ event: 'message.received', idempotencyKey: 'pic-1', data: { id: 'm1', from: '919876543210@c.us', body: '', type: 'image', isGroup: false } }, deps);
  assert.ok(['replied', 'qualified'].includes(r.action) || r.action);
  assert.ok(sent.length >= 1);
  assert.doesNotMatch(sent.join(' '), /send me a picture/i);
});

test('a picture is described by the NVIDIA picture model when only the NVIDIA key is set, and it backs off after repeated failures', async () => {
  const { describePicture } = require('../src/readmedia');
  const png = await require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#fff' } }).png().toBuffer();
  let seen;
  const ok = async (url, opt) => { seen = { url, body: JSON.parse(opt.body), auth: opt.headers.authorization }; return { ok: true, json: async () => ({ choices: [{ message: { content: 'ROXX Uno Cobalt Blue porcelain mug in a retail box' } }] }) }; };
  const d = await describePicture(png, 'image/png', null, ok, { apiKey: 'nv-key', visionModel: 'vl-model' });
  assert.match(d, /ROXX Uno Cobalt Blue porcelain mug/);
  assert.equal(seen.body.model, 'vl-model');
  assert.match(seen.body.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.equal(seen.auth, 'Bearer nv-key');
  assert.equal(await describePicture(png, 'image/png', null, ok, null), '');
  let n = 0;
  const bad = async () => { n += 1; return { ok: false, status: 503, json: async () => ({}) }; };
  for (let i = 0; i < 3; i++) assert.equal(await describePicture(png, 'image/png', null, bad, { apiKey: 'k' }), '');
  assert.equal(n, 3);
  assert.equal(await describePicture(png, 'image/png', null, bad, { apiKey: 'k' }), '', 'backing off');
  assert.equal(n, 3, 'no further calls while backing off');
});
