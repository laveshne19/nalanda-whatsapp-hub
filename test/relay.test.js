'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const relay = require('../src/relay');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');

test('alerts are recognised, other messages are not', () => {
  assert.deepEqual(relay.parseAlert('[Corporate gifting lead] from +22585952861: x [Source: corporategiftingindia.co, customer wrote on WhatsApp +91 91155 13366.]'), { phone: '22585952861', gifting: true, gifting2: false });
  assert.deepEqual(relay.parseAlert('[Needs a person] from +917302761279: hi [Source: WhatsApp +91 91151 13331, Nalanda Enterprises.]'), { phone: '917302761279', gifting: false, gifting2: false });
  assert.equal(relay.parseAlert('hello from +9199999999999'), null);
});

test('instructions become polite questions, written replies are only tidied', () => {
  assert.equal(relay.compose('Please reply to share your requrment in samsung and ask is it for export and how much units').text,
    'Hello sir. Could you please share your requirement for samsung? Is it for export? How many units do you need?');
  assert.equal(relay.compose('Sure the call timings are 11-7 pm will call in a while').text, 'Sure, our call timings are 11 AM to 7 PM, we will call in a while.');
  assert.equal(relay.compose('ask his budget and delivery city').text, 'Hello sir. What is your budget? What is your delivery city?');
  assert.ok(relay.compose('send').unclear);
});

function setup() {
  const mainSent = []; const gSent = [];
  const deps = {
    state: new State(null),
    openwa: { sendText: async (c, t) => { mainSent.push({ c, t }); return { messageId: 'm' + mainSent.length }; } },
    giftingClient: { sendText: async (c, t) => { gSent.push({ c, t }); return { messageId: 'g' + gSent.length }; } },
    config: { staffChat: '919569913332@c.us', staffReplyPauses: true, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, shopify: null },
    log: () => {},
  };
  return { deps, mainSent, gSent };
}
const owner = (body, quoted, n) => ({ event: 'message.received', idempotencyKey: 'o' + n, data: { id: 'x' + n, from: '231022063014107@lid', chatId: '919569913332@c.us', body, type: 'text', isGroup: false, quotedMessage: { id: 'q', body: quoted } } });

test('a swipe reply under a gifting alert goes to that customer from the gifting number', async () => {
  const { deps, mainSent, gSent } = setup();
  await handleEvent(owner('Sure the call timings are 11-7 pm will call in a while', '[Needs a person] from +917302761279: Ask some one to call me [Source: corporategiftingindia.co, customer wrote on WhatsApp +91 91155 13366. Call back from the +91 91155 13366 line.]', 1), deps);
  assert.equal(gSent.length, 1);
  assert.equal(gSent[0].c, '917302761279@c.us');
  assert.match(gSent[0].t, /11 AM to 7 PM/);
  assert.match(mainSent[0].t, /^Sent to \+917302761279 from the gifting number/);
});

test('a swipe reply under a main number alert goes out from the main number', async () => {
  const { deps, mainSent, gSent } = setup();
  await handleEvent(owner('ask what quantity', '[Bulk or wholesale enquiry] from +919876543210: need rates [Source: WhatsApp +91 91151 13331, Nalanda Enterprises.]', 2), deps);
  assert.equal(gSent.length, 0);
  assert.equal(mainSent[0].c, '919876543210@c.us');
});

test('something the bot cannot turn into a message is not sent, the owner is told', async () => {
  const { deps, mainSent, gSent } = setup();
  await handleEvent(owner('send', '[Needs a person] from +917302761279: hi [Source: corporategiftingindia.co, WhatsApp +91 91155 13366.]', 3), deps);
  assert.equal(gSent.length, 0);
  assert.match(mainSent[0].t, /could not turn that into a message/);
});

test('after a lead is handed over, more messages from the customer reach the staff chat', async () => {
  const sent = [];
  const state = new State(null);
  const deps = {
    state, channel: 'gifting',
    openwa: { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: 'm' + sent.length }; } },
    config: { staffChat: '919999900000@c.us', staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, shopify: null },
    log: () => {},
  };
  const ev = (body, n) => ({ event: 'message.received', idempotencyKey: 'f' + n, data: { id: 'f' + n, from: '919812345678@c.us', body, type: 'chat', isGroup: false } });
  await handleEvent(ev('Need 100 Samsung A17 phones, budget 14000, Larah no', 1), deps);
  const before = sent.length;
  await handleEvent(ev('can you also share the colour options', 2), deps);
  assert.equal(sent.length, before, 'a small follow-up is not sent on its own');
  assert.ok(state.data.digest.some((d) => /\[Follow-up\] from \+919812345678: can you also share the colour options/.test(d.text)));
  await handleEvent(ev('also 50 pcs more of the A16 please', 3), deps);
  assert.equal(sent.length, before + 1, 'a bulk follow-up is');
  assert.match(sent[sent.length - 1].t, /\[Follow-up\] from \+919812345678: also 50 pcs more of the A16/);
});
