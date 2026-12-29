#!/usr/bin/env node
'use strict';
// Sends the daily target messages: reads the small JSON the daily routine prepared from the morning mails,
// builds the messages, picks each person's chat from names (never from numbers kept in this repo) and posts
// them, signed, to the hub, which sends them. Reads its settings from the hosting project at run time.
//
//   NODE_USE_ENV_PROXY=1 node tools/targets/daily-targets.js --input data.json [--dry]
//
// Nothing secret or personal is printed: names only.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { buildAll, resolveChats } = require('../../src/targets');

const HOSTINGER = 'https://developers.hostinger.com/api/vps/v1/virtual-machines/1693296/docker/openwa';
const HUB = 'https://srv1693296.hstgr.cloud';
// how each person's key may appear in the owner's contact names (lowercase parts)
const ALIASES = { devinder: ['devinder', 'dev staff'] };

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const flag = (n) => process.argv.includes(`--${n}`);

async function getJson(url, headers, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (r.ok) return await r.json();
      last = new Error(`HTTP ${r.status}`);
    } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw last;
}

async function main() {
  const file = arg('input');
  if (!file) throw new Error('give --input data.json');
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { messages, skipped } = buildAll(input);
  if (flag('dry')) {
    for (const m of messages) console.log(`--- ${m.name}${m.group ? ' (group)' : ''}\n${m.text}\n`);
    if (skipped.length) console.log('Left out:', skipped.join('; '));
    return;
  }
  if (!messages.length) throw new Error(`nothing to send. ${skipped.join('; ')}`);

  const project = await getJson(HOSTINGER, { authorization: 'Bearer x' });
  const env = {};
  for (const l of String(project.environment || '').split('\n')) { const i = l.indexOf('='); if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const allow = (env.STAFF_UPDATE_ALLOW || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!env.STAFF_UPDATE_SECRET || !allow.length) throw new Error('the hub settings are not readable');

  const sessions = [
    { name: 'hub', id: env.OPENWA_SESSION_ID, key: env.HUB_OPENWA_KEY },
    { name: 'pay', id: env.PAYMENTS_SESSION_ID, key: env.PAYMENTS_OPENWA_KEY },
  ].filter((s) => s.id && s.key);
  const contacts = {};
  const groups = {};
  for (const chat of allow) {
    if (chat.endsWith('@g.us')) {
      for (const s of sessions) {
        const list = await getJson(`${HUB}/api/sessions/${s.id}/chats?limit=300`, { 'x-api-key': s.key }).catch(() => null);
        const hit = Array.isArray(list) && list.find((c) => c.id === chat);
        if (hit && hit.name) groups[chat] = hit.name;
      }
    } else {
      contacts[chat] = [];
      for (const s of sessions) {
        const c = await getJson(`${HUB}/api/sessions/${s.id}/contacts/${encodeURIComponent(chat)}`, { 'x-api-key': s.key }).catch(() => null);
        if (c) for (const n of [c.name, c.pushName, c.pushname]) if (n) contacts[chat].push(String(n));
      }
    }
  }
  const { chats, problems } = resolveChats(messages, contacts, groups, ALIASES);
  const send = messages.filter((m) => chats[m.key]).map((m) => ({ key: m.name, chat: chats[m.key], session: m.group ? 'pay' : 'hub', text: m.text }));
  if (!send.length) throw new Error(`no chat could be matched. ${problems.join('; ')}`);

  const body = JSON.stringify({ asOf: input.date, messages: send });
  const sig = `sha256=${crypto.createHmac('sha256', env.STAFF_UPDATE_SECRET).update(body).digest('hex')}`;
  const res = await fetch(`${HUB}/report/staff-updates`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-update-signature': sig }, signal: AbortSignal.timeout(60000) });
  console.log(`hub answered ${res.status} ${(await res.text()).slice(0, 60)}`);
  console.log(`handed to the hub: ${send.map((m) => m.key).join(', ')}`);
  const left = [...skipped, ...problems];
  if (left.length) console.log(`left out: ${left.join('; ')}`);
  if (res.status !== 200) process.exitCode = 1;
}

main().catch((e) => { console.error(`ERROR: ${e.message}`); process.exit(1); });
