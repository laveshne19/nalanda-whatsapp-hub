'use strict';
require('./clock');
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAll, resolveChats, indian, money, daysLeft } = require('../src/targets');

// made-up people and numbers, nothing real
const input = () => ({
  date: '2026-12-29', dataThrough: '2026-12-28', daysInMonth: 31,
  people: [
    { key: 'asha', name: 'Asha', salesTarget: 1000000, salesAchieved: 600000, collectionTarget: 500000, collected: 150000, outstanding: 2500000, over30: 1800000,
      topParties: [{ name: 'Blue Star Traders', due: 450000 }, { name: 'City Mobiles', due: 300000 }], incentive: { payable: 150, aEarned: 2000, aOverallPct: 21, gaps: ['Item One', 'Item Two', 'Item Three'] } },
    { key: 'bimal', name: 'Bimal', salesTarget: 800000, salesAchieved: 900000, collectionTarget: 600000, collected: 620000, outstanding: 1000000, over30: 400000, topParties: [], incentive: { payable: 0, aEarned: 5000, aOverallPct: 57, gaps: [] } },
    { key: 'ludhiana', name: 'Ravi, Sunil', group: true, salesTarget: 1000000, salesAchieved: 90000, collectionTarget: 500000, collected: 20000, outstanding: 1300000, over30: 1100000,
      topParties: [{ name: 'Secret Party', due: 100000 }], incentive: { payable: 9999, aEarned: 1, aOverallPct: 5, gaps: ['Hidden Item'] } },
  ],
});

test('amounts read the way people say them', () => {
  assert.equal(indian(4355542), '43,55,542');
  assert.equal(money(550000), '₹5.5 lakh');
  assert.equal(money(4355542), '₹43.56 lakh');
  assert.equal(money(93855), '₹93,855');
  assert.equal(daysLeft(input()), 3);
});

test('a salesperson gets sales, collection, parties to chase and incentive, in plain Hinglish with no dashes', () => {
  const { messages, skipped } = buildAll(input());
  assert.equal(skipped.length, 0);
  const t = messages.find((m) => m.key === 'asha').text;
  assert.match(t, /^Namaste Asha ji, 29 Dec ka update\./);
  assert.match(t, /Sales: target ₹10 lakh, ho gaya ₹6 lakh \(60%\)\. Baaki ₹4 lakh\. 3 din bache hain, roz ≈ ₹1,33,333/);
  assert.match(t, /Collection: target ₹5 lakh, aaya ₹1.5 lakh \(30%\)\. Outstanding ₹25 lakh, isme ₹18 lakh 30 din se purana hai\./);
  assert.match(t, /Blue Star Traders ₹4.5 lakh, City Mobiles ₹3 lakh/);
  assert.match(t, /Incentive: abhi payable ₹150\..*lock hai\..*Sabse zyada gap: Item One, Item Two\./);
  assert.ok(!/[–—]/.test(t));
  assert.ok(!/Item Three/.test(t));
});

test('a finished target is congratulated, and a near gate is called out', () => {
  const t = buildAll(input()).messages.find((m) => m.key === 'bimal').text;
  assert.match(t, /target ₹8 lakh poora ho gaya, ₹9 lakh ho chuka hai \(113%\)/);
  assert.match(t, /Collection: target ₹6 lakh poora ho gaya/);
  assert.match(t, /60% gate sirf 3% door hai/);
});

test('a shared group gets numbers only, never party names or incentive details', () => {
  const t = buildAll(input()).messages.find((m) => m.key === 'ludhiana').text;
  assert.match(t, /^Namaste team \(Ravi, Sunil\)/);
  assert.match(t, /Sales: target/);
  assert.match(t, /Collection: target ₹5 lakh, aaya 4%/);
  assert.ok(!/Secret Party|Hidden Item|9,999|Outstanding/.test(t));
});

test('a person with bad numbers is left out and named, the rest still go', () => {
  const i = input();
  i.people[0].salesAchieved = 99999999; // typo
  i.people[1].collected = undefined;
  const { messages, skipped } = buildAll(i);
  assert.deepEqual(messages.map((m) => m.key), ['ludhiana']);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0], /Asha: sales achieved is over 5 times/);
  assert.match(skipped[1], /Bimal: collection numbers missing/);
  assert.equal(buildAll({ date: 'x' }).messages.length, 0);
});

test('a figure that does not match the percentage printed in the mail is held back', () => {
  const i = input();
  i.people[0].salesPctCheck = 60; // the real figure is 60, so this passes
  i.people[0].collectionPctCheck = 60; // 150000 of 500000 is 30, so this fails
  i.people[1].salesPctCheck = 113; // 900000 of 800000
  const { messages, skipped } = buildAll(i);
  assert.deepEqual(messages.map((m) => m.key).sort(), ['bimal', 'ludhiana']);
  assert.match(skipped[0], /Asha: collection 30% does not match the 60% in the mail/);
});

test('chats are chosen by name, exactly one match, otherwise the person is named and left out', () => {
  const { messages } = buildAll(input());
  const contacts = { c1: ['Asha Office'], c2: ['bimal', 'Bimal Sir'], c3: ['Asha Home'] };
  const groups = { g1: 'Brand X Mivi Team' };
  const r = resolveChats(messages, contacts, groups, {});
  assert.equal(r.chats.bimal, 'c2');
  assert.equal(r.chats.ludhiana, 'g1');
  assert.equal(r.chats.asha, undefined);
  assert.deepEqual(r.problems, ['Asha: more than one number matches']);
  const none = resolveChats(messages, {}, {}, {});
  assert.equal(none.problems.length, 3);
});
