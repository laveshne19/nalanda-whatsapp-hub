'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');
const { classify } = require('../src/intents');
const { buildInvoicePdf } = require('../src/invoice');

const CUSTOMER = '919876543210@c.us';
const M = (n) => ({ shopMoney: { amount: String(n) } });
const ORDER = {
  name: '#10016055', createdAt: '2026-11-24T05:17:58Z', taxesIncluded: true, phone: null,
  customer: { defaultPhoneNumber: { phoneNumber: '+91 98765 43210' } },
  shippingAddress: { name: 'A Buyer', address1: '12 Main Road', city: 'Pune', province: 'MH', zip: '411001' },
  billingAddress: null, fulfillments: [],
  lineItems: { edges: [{ node: { name: 'Echo Spot', quantity: 1, originalUnitPriceSet: M(5000), discountedTotalSet: M(4500) } }] },
  taxLines: [{ title: 'IGST', rate: 0.18, priceSet: M(686.44) }],
  subtotalPriceSet: M(4500), totalShippingPriceSet: M(0), totalTaxSet: M(686.44), totalPriceSet: M(4500),
};

function setup() {
  const sent = []; const docs = []; let n = 0;
  const openwa = {
    sendText: async (chatId, text) => { sent.push({ chatId, text }); return { messageId: `B${++n}` }; },
    sendDocument: async (chatId, b64, caption, filename) => { docs.push({ chatId, b64, caption, filename }); return { messageId: `D${++n}` }; },
  };
  const config = { shopify: { domain: 's', token: 't', apiVersion: '2026-10' }, staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 10, handoffHours: 12 }, seller: { name: 'Nalanda Enterprises' } };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ data: { orders: { edges: [{ node: ORDER }] } } }) });
  return { deps: { state: new State(null), openwa, config, fetchImpl, log: () => {} }, sent, docs };
}
let k = 0;
const msg = (body, from = CUSTOMER) => ({ event: 'message.received', idempotencyKey: `i${++k}`, data: { id: `m${k}`, from, body, type: 'chat', isGroup: false } });

test('bill and invoice wording is its own intent', () => {
  for (const t of ['Where is my product bill', 'Bill', 'Ok but my bill', 'send invoice for order 1234', 'GST invoice please']) assert.equal(classify(t).intent, 'invoice', t);
  assert.notEqual(classify('need quotation for 50 pcs with gst invoice').intent, 'invoice');
  assert.equal(classify('where is my order #1234').intent, 'tracking');
});

test('a bare "Bill" finds the customer\'s own recent order and sends the PDF', async () => {
  const { deps, docs } = setup();
  await handleEvent(msg('Where is my product bill'), deps);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].filename, 'Invoice-10016055.pdf');
  assert.equal(Buffer.from(docs[0].b64, 'base64').subarray(0, 4).toString(), '%PDF');
});

test('with an order number it sends that order', async () => {
  const { deps, docs } = setup();
  await handleEvent(msg('send invoice for order 10016055'), deps);
  assert.equal(docs.length, 1);
});

test('another phone gets no invoice', async () => {
  const { deps, docs, sent } = setup();
  await handleEvent(msg('invoice for order 10016055', '918000000000@c.us'), deps);
  assert.equal(docs.length, 0);
  assert.match(sent[0].text, /privacy/);
});

test('pdf builds', async () => {
  const { invoiceData } = { invoiceData: null };
  const buf = await buildInvoicePdf({ name: '#1', date: '2026-11-24', taxesIncluded: false, billTo: null, shipTo: null, items: [{ name: 'X', qty: 2, unit: 10, total: 20 }], subtotal: 20, shipping: 0, tax: 0, taxLines: [], total: 20 });
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});
