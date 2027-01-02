'use strict';
// Hourly news digest to one WhatsApp group, found by its exact name. Nothing is sent until that group exists.

const FEED = 'https://north24.in/hi/rss.xml';
const GROUP = 'North 24 News';

const unescape = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&(amp|lt|gt|quot|#39|apos);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[k]).trim();

function parseFeed(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map(([, item]) => ({
      title: unescape((item.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ''),
      link: unescape((item.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || ''),
    }))
    .filter((x) => x.title && x.link.startsWith('https://north24.in/'));
}

const compose = (items, time) => [`*नॉर्थ 24 | ${time} की बड़ी खबरें*`, ...items.map((x, i) => `${i + 1}. ${x.title}\n${x.link}`), 'सभी खबरें: https://north24.in'].join('\n\n');

// The group may sit on any of our numbers: the first number that has it sends, the main admin number first.
async function findGroup(clients) {
  const plain = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const seen = [];
  for (const client of clients.filter(Boolean)) {
    let chats;
    try { chats = await client.listChats(300); } catch (e) { seen.push(e.message); continue; }
    const groups = chats.filter((c) => /@g\.us$/.test(String(c.id)) && plain(c.name) === plain(GROUP));
    if (groups.length === 1) return { client, id: String(groups[0].id) };
    seen.push(`${groups.length} of ${chats.length} chats`); // two with the same name: never guess
  }
  return { seen };
}

async function maybeSendNews({ state, openwa, giftingClient, payClient, gifting2Client, log = () => {}, fetchImpl = fetch, now = new Date() }) {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString();
  const hour = Number(ist.slice(11, 13));
  if (hour < 7 || hour > 22) return false; // no messages at night
  const key = ist.slice(0, 13);
  const news = state.data.news || (state.data.news = { hour: null, sent: [] });
  if (news.hour === key) return false;

  const found = await findGroup([giftingClient, openwa, gifting2Client, payClient]);
  if (!found.client) {
    if (news.missed !== key) {
      news.missed = key;
      log(`[news] waiting: no number has one group named "${GROUP}" (${found.seen.join('; ')})`);
    }
    return false;
  }

  const res = await fetchImpl(FEED, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`news feed HTTP ${res.status}`);
  const items = parseFeed(await res.text()).filter((x) => !news.sent.includes(x.link)).slice(0, 10);
  if (!items.length) return false;

  if (news.hour === key) return false; // another tick got here first
  news.hour = key; // saved before sending, so a slow or failed send is never repeated
  news.sent = [...news.sent, ...items.map((x) => x.link)].slice(-300);
  state._save();
  await found.client.sendText(found.id, compose(items, ist.slice(11, 16)), 90000); // typing a long message takes a while
  log(`[news] sent ${items.length} stories`);
  return true;
}

module.exports = { maybeSendNews, parseFeed, compose, findGroup };
