'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../src/gifting');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');

test('reads several products with their own quantities, budget, occasion, city and date', () => {
  const r = g.parse('Need 100 earbuds and 50 water bottles for Diwali, budget 1000 each, delivery Chandigarh by 20 Dec', null);
  assert.deepEqual(r.items.map((i) => [i.product, i.qty]), [['TWS earbuds', 100], ['water bottle or flask', 50]]);
  assert.equal(r.budgetMax, 1000);
  assert.equal(r.occasion, 'Diwali');
  assert.equal(r.city, 'Chandigarh');
  assert.equal(r.date, '20 Dec');
});

test('list style messages and headcounts', () => {
  const r = g.parse('Smartwatch - 30\nBackpack - 100\nPower bank 150', null);
  assert.deepEqual(r.items.map((i) => i.qty), [30, 100, 150]);
  const h = g.parse('gifts for 200 employees, budget 1500 per head', null);
  assert.equal(h.headcount, 200);
  assert.equal(h.budgetMax, 1500);
  assert.equal(h.audience, 'employees');
});

test('budget ranges and totals', () => {
  assert.deepEqual(Object.entries(g.parse('budget 800 to 1200 per piece', null)).filter(([k]) => k.startsWith('budget')), [['budgetMin', 800], ['budgetMax', 1200]]);
  assert.equal(g.parse('total budget 5 lakh', null).budgetTotal, 500000);
  assert.equal(g.parse('under Rs 2000', null).budgetMax, 2000);
});

test('a question is answered from the website facts, then the chat goes on', () => {
  const r = g.start('Do you give GST invoice? we need 500 bluetooth speakers', 'text', 'a');
  assert.match(r.text, /GST invoice/);
  assert.match(r.text, /500 Bluetooth speakers/);
  assert.match(r.text, /best price/);
  assert.equal(r.done, true); // product and quantity are known, the team takes it from here
});

test('a complete enquiry is closed in one go and handed over with a summary', () => {
  const r = g.start('We are Sharma Pharma Pvt Ltd. Need Borosil gift hampers for 80 doctors under Rs 2000, Ludhiana, before Diwali', 'text', 'a');
  assert.equal(r.done, true);
  assert.match(r.summary, /80 hampers/);
  assert.match(r.summary, /Ludhiana/);
  assert.match(r.summary, /Sharma Pharma Pvt Ltd/);
});

test('the chat never loops forever', () => {
  let r = g.start('hello', 'text', 'x');
  for (let i = 0; i < 12 && !r.done; i++) r = g.step(r.meta, 'ok');
  assert.equal(r.done, true);
});

test('on the gifting number a gift enquiry starts the chat and the team gets a lead note', async () => {
  const sent = [];
  const state = new State(null);
  const deps = {
    state, channel: 'gifting',
    openwa: { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: `m${sent.length}` }; } },
    config: { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, shopify: null },
    log: () => {},
  };
  const ev = (body, n) => ({ event: 'message.received', idempotencyKey: `g${n}`, data: { id: `m${n}`, from: '919876543210@c.us', body, type: 'chat', isGroup: false } });
  await handleEvent(ev('Hi, need 200 Portronics power banks for employees for Diwali, budget 700, Mohali by 10 Dec', 1), deps);
  assert.match(sent[0].t, /Okay sir, 200 power banks/);
  assert.ok(!/logo|custom/i.test(sent[0].t));
  assert.match(sent[1].t, /Corporate gifting lead/);
  assert.match(sent[1].t, /200 power banks/);
});

test('a chat the team has already written in is left alone, a first time writer is answered', async () => {
  const run = async (history) => {
    const sent = [];
    const deps = {
      state: new State(null), channel: 'gifting',
      openwa: { sendText: async (c, t) => { sent.push(t); return { messageId: 'm' }; }, history: async () => history },
      config: { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, shopify: null },
      log: () => {},
    };
    await handleEvent({ event: 'message.received', idempotencyKey: 'k' + Math.random(), data: { id: 'x', from: '919811111111@c.us', body: 'Need 100 power banks for employees', type: 'chat', isGroup: false } }, deps);
    return sent;
  };
  assert.equal((await run([{ id: 'a', fromMe: true, body: 'yes sir' }])).length, 0);
  assert.ok((await run([{ id: 'b', fromMe: false, body: 'hello' }])).length > 0);
});

test('product and quantity known: no quiz, a plain yes, checking the best price, then handed over', () => {
  const r = g.start('Need 50 dinner sets', 'text', 'q');
  assert.equal(r.done, true);
  assert.match(r.text, /Yes sir, noted: 50 dinner sets/);
  assert.match(r.text, /best price/);
  assert.ok(!/logo|custom|budget/i.test(r.text));
  assert.match(r.summary, /50 dinner sets/);
});

test('a product with no quantity still asks for the quantity, once and plainly', () => {
  let r = g.start('Need dinner sets', 'text', 'q');
  assert.equal(r.done, false);
  assert.match(r.text, /how many/i);
  r = g.step(r.meta, '200 nos');
  assert.equal(r.done, true);
  assert.match(r.text, /Yes sir, noted: 200 dinner sets/);
});

test('quantities written the Indian way are read: 400 nos, 400 no\'s, 400 no’s, 400 numbers', () => {
  for (const t of ['400 nos', "400 no's", '400 no’s', '400 numbers', '400 No.', '400 pcs']) assert.equal(g.parse(t, null).qty, 400, t);
  assert.equal(g.parse('250 ml mug', null).items[0].qty, null, 'a size is not a quantity');
});

test('mugs and other gifting items are understood, with the brand from a picture', () => {
  assert.equal(g.parse('Just spoke regarding mugs', null).items[0].product, 'mug or cup');
  assert.equal(g.parse('ROXX UNO COBALT BLUE PORCELAIN MUG', null).items[0].product, 'mug or cup');
  assert.equal(g.parse('need 100 diaries and 100 pens', null).items[0].product, 'diary, notebook or pen');
  assert.equal(g.parse('pen drive 64gb', null).items, undefined);
});

test('a budget followed by a city name is not read as lakhs', () => {
  assert.equal(g.parse('under Rs 2000, Ludhiana', null).budgetMax, 2000);
});

test('every lead alert says where it came from, so the team knows which number to call back from', async () => {
  const sent = [];
  const deps = {
    state: new State(null), channel: 'gifting',
    openwa: { sendText: async (c, t) => { sent.push(t); return { messageId: 'm' + sent.length }; } },
    config: { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, shopify: null },
    log: () => {},
  };
  await handleEvent({ event: 'message.received', idempotencyKey: 'src1', data: { id: 's', from: '919876543210@c.us', body: 'Need 50 Larah dinner sets, budget 3000', type: 'chat', isGroup: false } }, deps);
  const alert = sent.find((t) => /Corporate gifting lead/.test(t));
  assert.match(alert, /Source: corporategiftingindia\.co/);
  assert.match(alert, /WhatsApp \+91 91155 13366/);
});

test('a lone 50 after a quantity and budget question is the quantity, not a budget of 50 rupees', () => {
  let r = g.start('I need dinner sets', 'text', 'k');
  assert.equal(r.done, false);
  r = g.step(r.meta, '50');
  assert.equal(r.meta.have.budgetMax, undefined);
  assert.equal(r.meta.have.items[0].qty, 50);
  r = g.step(r.meta, 'around 900 to 1000');
  assert.equal(r.meta.have.budgetMin, 900);
});

test('a plain request for the shop location is answered with the address and flagged for the team', () => {
  const r = g.start('Sir ek baar location send kr dijiye', 'text', 'k');
  assert.match(r.text, /Sector 19D, Chandigarh/);
  assert.match(g.summary(r.meta), /location/);
});

test('phone models are separate items and "100 units for each model" applies to all of them', () => {
  let r = g.start('Do you do wholesale', 'text', 'w');
  assert.match(r.text, /bulk and wholesale/);
  r = g.step(r.meta, 'Samsung A17 5g');
  r = g.step(r.meta, 'Samsung A16 5g');
  r = g.step(r.meta, '100unit for each model');
  const items = r.meta.have.items;
  assert.deepEqual(items.map((i) => i.qty), [100, 100]);
  assert.match(g.summary(r.meta), /Samsung A17 5g/i);
  assert.match(g.summary(r.meta), /Samsung A16 5g/i);
});

function chatDeps(extra = {}) {
  const sent = [];
  const deps = {
    state: new State(null), channel: 'gifting',
    openwa: { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: `m${sent.length}` }; }, media: async () => Buffer.from('x'), ...(extra.openwa || {}) },
    config: { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, shopify: null },
    log: () => {},
    ...(extra.rest || {}),
  };
  const ev = (body, n, type = 'chat') => ({ event: 'message.received', idempotencyKey: `c${n}`, data: { id: `c${n}`, from: '919876543210@c.us', body, type, isGroup: false } });
  return { sent, deps, ev };
}

test('a request for someone else details is passed to the team, no product questions', async () => {
  const { sent, deps, ev } = chatDeps();
  await handleEvent(ev('Rapido ki details share karva do', 1), deps);
  const toCustomer = sent.filter((m) => m.c.startsWith('919876543210'));
  assert.equal(toCustomer.length, 1);
  assert.ok(!/which products|kitne pieces|budget|how many/i.test(toCustomer[0].t));
  assert.match(toCustomer[0].t, /team|dekh/i);
  assert.ok(deps.state.data.digest.some((d) => /could not place/i.test(d.text)));
});

test('a picture of our own invoice is not a new enquiry', async () => {
  const { sent, deps, ev } = chatDeps({ rest: { readMedia: async () => ({ text: 'TAX INVOICE Nalanda Enterprises Invoice No 1234 Power bank Smart watch Total 41000 Chandigarh', kind: 'photo' }) } });
  await handleEvent(ev('', 1, 'image'), deps);
  const toCustomer = sent.filter((m) => m.c.startsWith('919876543210'));
  assert.equal(toCustomer.length, 1);
  assert.ok(!/budget|which products|how many pieces|phones/i.test(toCustomer[0].t));
  assert.ok(deps.state.data.digest.some((d) => /own bills or papers/i.test(d.text)));
});

test('a real product enquiry still gets the questions', async () => {
  const { sent, deps, ev } = chatDeps();
  await handleEvent(ev('Need 100 earbuds for employees, Chandigarh', 1), deps);
  assert.ok(sent.some((m) => /earbuds/i.test(m.t)));
});

test('a message the rules cannot place is read by the model: a product need gets the questions', async () => {
  const { sent, deps, ev } = chatDeps({ rest: { llm: { read: async () => ({ kind: 'product_enquiry', lang: 'en' }) } } });
  await handleEvent(ev('looking for something nice for our clients this season', 1), deps);
  const toCustomer = sent.filter((m) => m.c.startsWith('919876543210'));
  assert.equal(toCustomer.length, 1);
  assert.ok(!/team ko bhej|passing this to the team/i.test(toCustomer[0].t));
});

test('the model calling a message another request still sends it to the team', async () => {
  const { sent, deps, ev } = chatDeps({ rest: { llm: { read: async () => ({ kind: 'other_request', lang: 'en' }) } } });
  await handleEvent(ev('please share the details of your accountant person', 1), deps);
  const toCustomer = sent.filter((m) => m.c.startsWith('919876543210'));
  assert.equal(toCustomer.length, 1);
  assert.match(toCustomer[0].t, /team|check/i);
});

test('chitchat that the rules cannot place gets no reply', async () => {
  const { sent, deps, ev } = chatDeps({ rest: { llm: { read: async () => ({ kind: 'chitchat', lang: 'en' }) } } });
  await handleEvent(ev('ok great thanks a lot for that', 1), deps);
  assert.equal(sent.filter((m) => m.c.startsWith('919876543210')).length, 0);
});

test('with the model switched off, the old behaviour stays', async () => {
  const { sent, deps, ev } = chatDeps();
  await handleEvent(ev('please share the details of your accountant person', 1), deps);
  assert.equal(sent.filter((m) => m.c.startsWith('919876543210')).length, 1);
});

test('the Roxx mug chat: a picture, "spoke regarding mugs", "400 no\'s" ends with yes, checking the best price, never an apology', async () => {
  const { sent, deps, ev } = chatDeps({ rest: { readMedia: async () => ({ text: 'ROOC uno cosa sive / Always Special PORCELAIN MUG / roxx.in roxxhome', kind: 'words' }) } });
  await handleEvent(ev('Hi', 1), deps);
  await handleEvent(ev('', 2, 'image'), deps);
  await handleEvent(ev('Just spoke regarding mugs', 3), deps);
  await handleEvent(ev("400 no’s", 4), deps);
  const out = sent.filter((m) => m.c.startsWith('919876543210')).map((m) => m.t);
  assert.ok(out.length >= 2);
  assert.ok(!out.some((t) => /sorry|not able to follow|did not get/i.test(t)), out.join(' | '));
  const last = out[out.length - 1];
  assert.match(last, /Yes sir, noted: 400 mugs/);
  assert.match(last, /best price/);
  assert.ok(deps.state.data.digest.some((d) => /400 mugs/i.test(d.text)) || sent.some((m) => m.c === '919999900000@c.us' && /400 mugs/i.test(m.t)));
});

test('a product the rules do not know is read by the model, and the customer gets a plain yes', async () => {
  const llm = { extract: async () => ({ product: 'kulhad', qty: 400 }) };
  const { sent, deps, ev } = chatDeps({ rest: { llm } });
  await handleEvent(ev('Roxx ke 400 chai ke kulhad chahiye bhai', 1), deps);
  const out = sent.filter((m) => m.c.startsWith('919876543210')).map((m) => m.t);
  assert.ok(out.length >= 1);
  assert.ok(!out.some((t) => /sorry|not able to follow|did not get/i.test(t)));
  assert.match(out[out.length - 1], /400 kulhad/i);
});
