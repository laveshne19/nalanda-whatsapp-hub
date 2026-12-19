'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleEvent } = require('../src/handler');
const { State } = require('../src/state');
const dealers = require('../src/dealers');

const OWNER = '919999900000@c.us';
const IST = (h, m = 0, day = 16) => Date.UTC(2026, 11, day, h, m) - 330 * 60000; // Wed 16 Dec 2026 by default
const LIST = Array.from({ length: 10 }, (_, i) => ({ phone: `98100000${String(i).padStart(2, '0')}`, name: `Dealer ${i}`, market: 'Nehru Place' }));

function setup(now) {
  const sent = [];
  const docs = [];
  const client = { sendText: async (c, t) => { sent.push({ c, t }); return { messageId: `m${sent.length}` }; }, sendDocument: async (c, b64, cap, fn) => { docs.push({ c, cap, fn, bytes: b64.length }); return { messageId: `d${docs.length}` }; }, history: async () => [] };
  const config = { staffChat: OWNER, staffReplyPauses: false, limits: { repliesPerChatPerHour: 20, handoffHours: 12 }, businessHours: '10am to 7pm' };
  const deps = { state: new State(null), openwa: client, giftingClient: client, config, channel: 'gifting', log: () => {}, now: () => now, dealerPauseMs: 0 };
  return { sent, docs, deps };
}
let k = 0;
const msg = (body, from) => ({ event: 'message.received', idempotencyKey: `dl${++k}`, data: { id: `dm${k}`, from, body, type: 'chat', isGroup: false } });

test('load keeps valid 10 digit mobiles once', () => {
  const state = new State(null);
  assert.equal(dealers.load(state, [...LIST, { phone: '9810000000' }, { phone: '12345' }]), 10);
  assert.equal(dealers.load(state, LIST), 0);
});

test('slices of 3 or 4, then a 10 to 20 minute pause, only inside the window', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST);
  assert.equal(await dealers.maybeSendDealerBroadcast(deps), true);
  assert.ok(sent.length >= 3 && sent.length <= 4, `sent ${sent.length}`);
  const gap = (deps.state.data.dealerBroadcast.nextAt - IST(12)) / 60000;
  assert.ok(gap >= 10 && gap <= 20);
  const n = sent.length;
  assert.equal(await dealers.maybeSendDealerBroadcast(deps), false, 'not again straight away');
  assert.equal(sent.length, n);
  deps.now = () => IST(12) + 21 * 60000;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.ok(sent.length > n);
  const early = setup(IST(9));
  dealers.load(early.deps.state, LIST);
  assert.equal(await dealers.maybeSendDealerBroadcast(early.deps), false);
  const sunday = setup(IST(12, 0, 20));
  dealers.load(sunday.deps.state, LIST);
  assert.equal(await dealers.maybeSendDealerBroadcast(sunday.deps), false);
});

test('the intro is short, says rates include GST, offers STOP, and has no em dash', () => {
  const t = dealers.messageFor('9810000001');
  assert.match(t, /GST/);
  assert.match(t, /STOP/);
  assert.doesNotMatch(t, /[–—]/);
  assert.match(t, /Airdopes 219: ₹750/);
  assert.ok(t.split('\n').length <= 16 && t.length < 700, `too long: ${t.length}`);
});

test('a plain YES does not send the list, it asks what the dealer needs; an outright ask for the full list gets the PDF once', async () => {
  const { sent, docs, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000001@c.us';
  const r = await handleEvent(msg('Yes', chat), deps);
  assert.equal(r.action, 'dealer_qualifying');
  assert.equal(docs.length, 0, 'no list yet');
  assert.match(sent[sent.length - 1].t, /quantity|kitne pieces|kitni quantity/i);
  const r2 = await handleEvent(msg('send me the full list please', chat), deps);
  assert.equal(r2.action, 'dealer_list_sent');
  assert.equal(docs.length, 1);
  assert.equal(docs[0].fn, 'Market_Rate_Price_List_11_Dec_2026.pdf');
  assert.match(docs[0].cap, /GST/);
  assert.match(docs[0].cap, /MOQ 1 box/);
  assert.match(docs[0].cap, /^(Here is|Sending)/, 'English ask gets an English caption');
  assert.ok(docs[0].bytes > 1000);
  const r3 = await handleEvent(msg('full list bhejo', chat), deps);
  assert.equal(r3.action, 'dealer_list_sent');
  assert.equal(docs.length, 1, 'the file is not sent twice');
  assert.ok(sent.some((x) => x.c === chat && /upar bhej di thi/.test(x.t)));
});

test('after we ask what they need, an answer that sounds like a bulk buyer gets the list, a retail-only answer does not', async () => {
  const { sent, docs, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const a = '919810000000@c.us';
  const b = '919810000001@c.us';
  await handleEvent(msg('haan ji', a), deps);
  await handleEvent(msg('haan ji', b), deps);
  const ra = await handleEvent(msg('main dealer hoon, har item ka 50 pcs lunga', a), deps);
  assert.equal(ra.action, 'dealer_qualified');
  assert.equal(docs.filter((d) => d.c === a).length, 1);
  const rb = await handleEvent(msg('bas apne liye chahiye', b), deps);
  assert.notEqual(rb.action, 'dealer_qualified');
  assert.equal(docs.filter((d) => d.c === b).length, 0);
  assert.ok(sent.some((x) => x.c === OWNER && /bulk buyer, list sent/.test(x.t)));
});

test('replies follow the dealer language: English gets English, Hinglish gets Hinglish', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  assert.equal(dealers.langOf('what is the price of airdopes 138', {}), 'en');
  assert.equal(dealers.langOf('airdopes 138 ka rate kya hai', {}), 'hi');
  await handleEvent(msg('What is the price of Airdopes 138?', '919810000000@c.us'), deps);
  const en = sent.filter((x) => x.c === '919810000000@c.us').pop().t;
  assert.match(en, /per piece, GST included/);
  assert.doesNotMatch(en, /\bhai\b|\bji\b|chahiye/);
  await handleEvent(msg('airdopes 138 ka rate kya hai', '919810000001@c.us'), deps);
  const hi = sent.filter((x) => x.c === '919810000001@c.us').pop().t;
  assert.match(hi, /hai|ji sir/i);
  assert.doesNotMatch(hi, /[–—]/);
});

test('STOP from a dealer is honoured and that number is never messaged again', async () => {
  const { sent, docs, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000002@c.us';
  const r = await handleEvent(msg('STOP', chat), deps);
  assert.equal(r.action, 'dealer_stop');
  assert.equal(docs.length, 0);
  assert.equal(deps.state.isOptedOut(chat), true);
  assert.match(sent[sent.length - 1].t, /nahi bhejenge/);
});

test('a model name gets its rate from the list, and the owner is told', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000000@c.us';
  const before = sent.length;
  const r = await handleEvent(msg('Eidos 138 price please', chat), deps);
  assert.equal(r.action, 'dealer_price_answered');
  const reply = sent.slice(before).find((s) => s.c === chat);
  assert.ok(reply && /₹727/.test(reply.t) && /GST/.test(reply.t), 'rate and GST in the reply');
  assert.doesNotMatch(reply.t, /[–—]/);
  assert.ok(sent.slice(before).some((s) => s.c === OWNER && /\[Dealer asked a rate/.test(s.t)));
});

test('a whole range gets the list screenshots when the client can send images', async () => {
  const { deps } = setup(IST(12));
  const images = [];
  deps.giftingClient.sendImage = async (c, b64, cap, fn) => { images.push({ c, fn, bytes: b64.length }); return { messageId: `i${images.length}` }; };
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const r = await handleEvent(msg('airdopes rates', '919810000000@c.us'), deps);
  assert.equal(r.action, 'dealer_price_answered');
  assert.ok(images.length >= 1 && images[0].bytes > 1000);
});

test('a delivery question is answered for the dealer city', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, [{ phone: '9810000050', name: 'Ravi', market: 'Bangalore SP Road' }]);
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000050@c.us';
  const r = await handleEvent(msg('delivery kitne din mein hogi', chat), deps);
  assert.equal(r.action, 'dealer_delivery_answered');
  assert.match(sent[sent.length - 1].t, /4 din/);
});

test('something the bot cannot understand gets a holding line and the owner is told exactly what was asked', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000001@c.us';
  const r = await handleEvent(msg('bhai wo kal wala scheme kya hai', chat), deps);
  assert.equal(r.action, 'dealer_not_understood');
  assert.ok(sent.some((s) => s.c === chat && /check|dekh/i.test(s.t)));
  assert.ok(sent.some((s) => s.c === OWNER && /could not understand/.test(s.t) && /scheme/.test(s.t)));
});

test('an order with a quantity is acknowledged and reaches the owner on its own', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000002@c.us';
  const r = await handleEvent(msg('order karna hai 200 pcs', chat), deps);
  assert.equal(r.action, 'dealer_order');
  assert.ok(sent.some((s) => s.c === OWNER && /\[Dealer wants to order\]/.test(s.t)));
});

test('only dealers who read our message get a follow-up, after two days, and never after a reply or STOP', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 4));
  await dealers.maybeSendDealerBroadcast(deps);
  const chats = Object.keys(deps.state.data.dealers);
  assert.ok(chats.length >= 3);
  const [readQuiet, unread, replied, stopped] = chats;
  const ack = (chat, status) => handleEvent({ event: 'message.ack', idempotencyKey: `ack${++k}`, data: { messageId: (deps.state.data.dealers[chat].ids || [])[0], status, chatId: chat } }, deps);
  await ack(readQuiet, 'read');
  await ack(unread, 'delivered'); // delivered only: not read
  await ack(replied, 'read');
  deps.now = () => IST(12) + 10 * 60000; // ten minutes on: the dealer writes back, our answer goes after their read
  await handleEvent(msg('send full list', replied), deps);
  if (stopped) { await ack(stopped, 'read'); await handleEvent(msg('stop', stopped), deps); }
  deps.now = () => IST(12) + 20 * 3600000;
  assert.equal(dealers.followUpsDue(deps.state, deps.now()).length, 0, 'too early');
  const later = IST(12, 0, 18) + 3600000; // two days on, inside the window
  deps.now = () => later;
  deps.state.data.dealerBroadcast.queue = []; // follow-ups go once the new dealers are all done
  const due = dealers.followUpsDue(deps.state, later).map((x) => x.chatId);
  assert.ok(due.includes(readQuiet), 'read and quiet');
  assert.ok(!due.includes(unread), 'delivered but not read');
  assert.ok(!due.includes(stopped), 'stopped');
  const n = sent.length;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.ok(sent.slice(n).some((x) => x.c === readQuiet));
  assert.ok(sent.slice(n).every((x) => x.c !== unread && !/[–—]/.test(x.t)));
  assert.equal(deps.state.data.dealers[readQuiet].fu, 1);
  // a second follow-up needs a read of the first one
  const last = later + 4 * 24 * 3600000;
  deps.now = () => last;
  deps.state.data.dealerBroadcast.nextAt = 0;
  assert.equal(dealers.followUpsDue(deps.state, last).length, 0, 'follow-up 1 was not read');
  deps.state.data.dealers[readQuiet].ids.push('fu1');
  await handleEvent({ event: 'message.ack', idempotencyKey: `ack${++k}`, data: { messageId: 'fu1', status: 'read', chatId: readQuiet } }, { ...deps, now: () => last - 1000 });
  deps.state.data.dealers[readQuiet].readAt = last - 1000;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.equal(deps.state.data.dealers[readQuiet].fu, 2);
  deps.now = () => last + 10 * 24 * 3600000;
  deps.state.data.dealers[readQuiet].readAt = last + 9 * 24 * 3600000;
  assert.equal(dealers.followUpsDue(deps.state, deps.now()).length, 0, 'only two follow-ups');
  assert.equal(dealers.status(deps.state, deps.now()).read >= 1, true);
});


test('the intro says bulk only, MOQ 1 box, many more items, and has the trust lines and delivery days', () => {
  const t = dealers.messageFor('9810000001');
  assert.match(t, /MOQ 1 box/);
  assert.match(t, /sirf sample/i);
  assert.match(t, /bahut items/);
  assert.match(t, /1-2 piece nahi dete/);
  assert.match(t, /10 saal/);
  assert.match(t, /8 saal/);
  assert.match(t, /Delhi mein aaj order to kal delivery/);
  assert.match(t, /Jaipur 2-3 din/);
  assert.match(t, /Bangalore aur Mumbai 4 din/);
  assert.doesNotMatch(t, /[–—]/);
});

test('the warehouse video follows the intro, and a video failure does not undo the intro', async () => {
  const { sent, deps } = setup(IST(12));
  const videos = [];
  deps.giftingClient.sendVideo = async (c, b64, cap, fn) => { videos.push({ c, cap, fn, bytes: b64.length }); return { messageId: `v${videos.length}` }; };
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  assert.equal(videos.length, 3);
  assert.ok(videos[0].bytes > 100000 && /warehouse/i.test(videos[0].cap));
  const fail = setup(IST(12));
  fail.deps.giftingClient.sendVideo = async () => { throw new Error('boom'); };
  dealers.load(fail.deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(fail.deps);
  assert.equal(Object.keys(fail.deps.state.data.dealerBroadcast.done).length, fail.sent.length);
});

test('a dealer asking for 1 or 2 pieces is told the MOQ is one box, and the owner is not bothered', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  const chat = '919810000000@c.us';
  const r = await handleEvent(msg('Airdopes 141 ka 2 pcs milega kya', chat), deps);
  assert.equal(r.action, 'dealer_single_piece');
  assert.match(sent.filter((x) => x.c === chat).pop().t, /MOQ 1 box/);
  assert.equal(sent.filter((s) => s.c === OWNER).length, 0, 'not sent on its own');
});

test('a rate reply says it is a bulk rate with MOQ 1 box', async () => {
  const { sent, deps } = setup(IST(12));
  dealers.load(deps.state, LIST.slice(0, 3));
  await dealers.maybeSendDealerBroadcast(deps);
  await handleEvent(msg('rockerz 203 rate', '919810000001@c.us'), deps);
  assert.match(sent.filter((x) => x.c === '919810000001@c.us').pop().t, /MOQ 1 box/);
});

test('after a reconnect the failed numbers go back in the queue, and each contacted dealer gets the new reel once', async () => {
  const { sent, deps } = setup(IST(12));
  const videos = [];
  deps.giftingClient.sendVideo = async (c, b64, cap) => { videos.push({ c, cap }); return { messageId: `v${videos.length}` }; };
  dealers.load(deps.state, LIST);
  const b = deps.state.data.dealerBroadcast;
  // pretend the first 3 were sent with the old video, 2 replied or said stop, and 4 failed while the phone was offline
  const phones = LIST.map((d) => d.phone);
  b.queue = [];
  for (const p of phones.slice(0, 5)) { b.done[p] = IST(10); deps.state.data.dealers = deps.state.data.dealers || {}; deps.state.data.dealers[`91${p}@c.us`] = { at: IST(10), lastOut: IST(10), fu: 0, ids: [] }; }
  deps.state.data.dealers[`91${phones[3]}@c.us`].replied = IST(11);
  deps.state.data.dealers[`91${phones[4]}@c.us`].stopped = true;
  for (const p of phones.slice(5, 9)) b.failed[p] = 'session not ready';
  assert.equal(dealers.requeueFailed(deps.state), 4);
  assert.deepEqual(Object.keys(b.failed), []);
  assert.equal(b.queue.length, 4);
  // new dealers first: intro then the reel
  await dealers.maybeSendDealerBroadcast(deps);
  assert.ok(videos.length >= 3 && videos.length <= 4);
  // when the queue is empty the contacted dealers get the reel alone, never the ones who replied or stopped
  deps.now = () => IST(12) + 25 * 60000;
  await dealers.maybeSendDealerBroadcast(deps);
  deps.now = () => IST(12) + 50 * 60000;
  await dealers.maybeSendDealerBroadcast(deps);
  deps.now = () => IST(12) + 75 * 60000;
  await dealers.maybeSendDealerBroadcast(deps);
  const reelTo = new Set(videos.map((v) => v.c));
  assert.ok(reelTo.has(`91${phones[0]}@c.us`) && reelTo.has(`91${phones[1]}@c.us`) && reelTo.has(`91${phones[2]}@c.us`));
  assert.ok(!reelTo.has(`91${phones[3]}@c.us`), 'a dealer who replied is not sent the reel by the broadcast');
  assert.ok(!reelTo.has(`91${phones[4]}@c.us`), 'STOP means no more');
  const count = videos.length;
  deps.now = () => IST(12) + 100 * 60000;
  await dealers.maybeSendDealerBroadcast(deps);
  assert.equal(videos.filter((v) => v.c === `91${phones[0]}@c.us`).length, 1, 'the reel goes out once per dealer');
  assert.ok(videos.length >= count);
  assert.doesNotMatch(videos[videos.length - 1].cap, /[–—]/);
});

test('a follow-up that failed while the phone was offline gets its turn back', () => {
  const state = new State(null);
  state.data.dealers = { 'a@c.us': { at: 5, lastOut: 5, fu: 1 }, 'b@c.us': { at: 5, lastOut: 99, fu: 1 } };
  assert.equal(dealers.repairFollowUps(state), 1);
  assert.equal(state.data.dealers['a@c.us'].fu, 0);
  assert.equal(state.data.dealers['b@c.us'].fu, 1);
});
