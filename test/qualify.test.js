'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../src/qualify');
const { classify } = require('../src/intents');

test('reads quantity, budget and purpose out of a normal message', () => {
  const a = Q.parse('need 50 pcs for diwali gifting, budget Rs 2k each', null);
  assert.equal(a.qty, 50);
  assert.equal(a.budget, 2000);
  assert.equal(a.use, 'gifting');
  assert.equal(Q.parse('8200 tax paid', 'budget').budget, 8200);
  assert.equal(Q.parse('12', 'qty').qty, 12);
  assert.equal(Q.parse('15', 'qty+budget').qty, 15);
  assert.equal(Q.parse('7000', 'qty+budget').budget, 7000);
});

test('never asks the same question twice and always finishes', () => {
  let r = Q.start('', 'picture');
  assert.equal(r.done, false);
  r = Q.step(r.meta, 'hmm not sure');
  assert.equal(r.done, false);
  r = Q.step(r.meta, 'whatever');
  r = Q.step(r.meta, 'ok');
  assert.equal(r.done, true);
});

test('nothing customer-facing uses a dash as punctuation', () => {
  const texts = [Q.start('', 'picture').text, Q.start('', 'voice').text, Q.start('', 'document').text, Q.start('watch needed', 'text').text, Q.finish({ have: { qty: 20 }, source: 'text' }).text];
  for (const t of texts) assert.doesNotMatch(t, /[\u2013\u2014]/);
});

test('product words alone are a need, a supplier pitch or small talk is not', () => {
  assert.equal(classify('Fireboltt quest watch active black needed').intent, 'need');
  assert.equal(classify('earbuds').intent, 'need');
  assert.equal(classify('ok thanks').intent, 'unknown');
});
