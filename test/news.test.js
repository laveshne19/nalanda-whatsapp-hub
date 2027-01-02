'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { maybeSendNews } = require('../src/news');

const xml = '<rss><item><title>A &amp; B</title><link>https://north24.in/hi/a/</link></item><item><title>X</title><link>https://evil.example/</link></item></rss>';
const fetchImpl = async () => ({ ok: true, text: async () => xml });

test('news goes once an hour, only to the one named group', async () => {
  const sent = [];
  let chats = [{ id: '1@g.us', name: 'Team' }];
  const deps = { state: { data: {}, _save() {} }, openwa: { listChats: async () => chats, sendText: async (...a) => sent.push(a) }, fetchImpl };
  const at = (h) => ({ ...deps, now: new Date(Date.UTC(2027, 0, 2, h, 0)) });

  assert.equal(await maybeSendNews(at(5)), false); // group not there yet
  chats = [...chats, { id: '2@g.us', name: 'North 24 News' }];
  assert.equal(await maybeSendNews(at(5)), true);
  assert.equal(sent[0][0], '2@g.us');
  assert.match(sent[0][1], /A & B\nhttps:\/\/north24\.in\/hi\/a\//);
  assert.doesNotMatch(sent[0][1], /evil/);
  assert.equal(await maybeSendNews(at(5)), false); // same hour
  assert.equal(await maybeSendNews(at(6)), false); // nothing new
  assert.equal(await maybeSendNews(at(20)), false); // 1:30 AM in India
  assert.equal(sent.length, 1);
});

test('the group is found on whichever number has it, admin number first', async () => {
  const has = (id) => ({ listChats: async () => [{ id, name: 'North24 News' }] });
  const none = { listChats: async () => { throw new Error('down'); } };
  const { findGroup } = require('../src/news');
  assert.equal((await findGroup([has('a@g.us'), has('b@g.us')])).id, 'a@g.us');
  assert.equal((await findGroup([null, none, has('b@g.us')])).id, 'b@g.us');
  assert.equal((await findGroup([none])).client, undefined);
});
