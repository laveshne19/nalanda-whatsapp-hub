'use strict';
// Which customer messages reach the owner on WhatsApp, and how.
//   * Bulk needs (10+ pieces, bulk words, a website form, a cancellation that must be done in Shopify) arrive as a single
//     message each, so swipe-reply works. Between 8 PM and 10 AM they wait and come at 10 AM.
//   * Everything else worth knowing (small gifting enquiries, what a customer says after the team has been told)
//     is never sent one by one. It is merged per customer into ONE combined message, about once an hour.
//   * Complaints, tracking and "call me" on the main number are handled by the bot and the inbox: no alert at all.
//   * A customer the team is already chatting with on the phone is not forwarded here at all, the team can see it.
const { notifyStaff } = require('./notify');

const OFF_FROM = 20; // 8 PM IST
const OFF_TO = 10; // 10 AM IST
const BULK_MIN = 10;
const MAX_HELD = 300;
const MAX_SINGLES = 15;
const COMBINE_AFTER_MS = 60 * 60000; // daytime combined message goes out when the oldest item is this old

const istHour = (now) => new Date(now + 330 * 60000).getUTCHours();
const istDay = (now) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const isOffHours = (now) => istHour(now) >= OFF_FROM || istHour(now) < OFF_TO;

const BULK_WORDS = /\b(moq|minimum order|min\.? ?order|bulk|wholesale|dealer(ship)?|distributor|reseller|thok|10\+|25\+|\d{2,}\s*(pcs|pieces|units|nos))\b/i;
// things the bot handles and the inbox shows: never worth waking the owner for
const HANDLED = /\b(support or return|needs a person|invoice|tracking|order status|photo or file|customer says the brand|brand not known)\b/i;

const LABEL = /^\s*\[([^\]]*)\]/;
const SOURCE_TAIL = /\s*\[Source:[^\]]*\]\s*$/;

/** What the customer actually said, without the alert label and the "[Source: ...]" tail. */
function bodyOf(text) {
  return String(text || '').replace(LABEL, '').replace(SOURCE_TAIL, '').replace(/^\s*from\s+\+?[\d ]+:?\s*/i, '');
}

function quantityIn(text) {
  const t = String(text || '');
  let m = /quantity:\s*(\d[\d,]*)/i.exec(t) || /\b(\d[\d,]*)\s*(?:pcs|pieces|units|nos)\b/i.exec(t);
  if (m) return Number(m[1].replace(/,/g, ''));
  // "items: 30 smartwatches, 20 powerbanks": add up the numbers inside the items part only
  const items = /items?:\s*([^\n]*?)(?=,\s*(?:quantity|for about|budget|total budget|occasion|for|city|needed|product preference|asked|gifts|company):|\n|$)/i.exec(t);
  if (items) {
    let sum = 0;
    for (const n of items[1].matchAll(/\b(\d[\d,]*)\s+[a-z]{3,}/gi)) sum += Number(n[1].replace(/,/g, ''));
    if (sum) return sum;
  }
  return null;
}

/** True when the customer's own words (or the alert's label) point to a bulk need. */
function isBulky(text, kind) {
  const label = ((LABEL.exec(String(text || '')) || [])[1] || '') + ' ' + (kind || '');
  if (/\b(10|25)\+|bulk|wholesale/i.test(label)) return true;
  const body = bodyOf(text);
  const qty = quantityIn(body);
  return BULK_WORDS.test(body) || (qty != null && qty >= BULK_MIN);
}

/** 'bulk' (single message now) | 'other' (goes into the combined message) | 'skip' (no alert). Pure, so it can be tested. */
function tierOf(deps, text, kind, opts = {}) {
  if (opts.force) return opts.tier || 'bulk'; // website forms and stale-lead reminders are bulk by nature
  if (/cancellation/i.test(kind || '')) return 'bulk'; // the owner has to cancel it in Shopify
  if (deps.channel === 'gifting') return isBulky(text, kind) ? 'bulk' : 'other';
  if (/^catalogue sent/i.test(kind || '') && !isBulky(text, kind)) return 'other'; // a catalogue went out: worth a line in the combined message
  if (HANDLED.test(kind || '') || /^\[(Support|Needs a person|Photo)/i.test(text || '')) return 'skip';
  return isBulky(text, kind) ? 'bulk' : 'skip';
}

const lineName = (deps) => (deps.channel === 'gifting' ? (deps.line === 'gifting2' ? 'Gifting 2' : 'Gifting 1') : deps.leadSource ? 'Website forms' : 'Main number');

/**
 * Alert the owner about a customer, following the rules above. Returns 'sent' | 'held' | 'skipped'.
 * opts: { kind, force, tier, line } force skips the check (website leads are bulk by nature), tier picks 'bulk' or 'other' then.
 */
async function alertStaff(deps, text, opts = {}) {
  const now = deps.now ? deps.now() : Date.now();
  const tier = tierOf(deps, text, opts.kind, opts);
  if (tier === 'skip') {
    deps.state.bump('alert_skipped', now);
    return 'skipped';
  }
  if (tier === 'bulk' && !isOffHours(now)) {
    await notifyStaff(deps, text);
    return 'sent';
  }
  const q = (deps.state.data.digest = deps.state.data.digest || []);
  q.push({ line: opts.line || lineName(deps), text, tier, at: now });
  if (q.length > MAX_HELD) q.splice(0, q.length - MAX_HELD);
  deps.state._save();
  return 'held';
}

function oneLine(text, n = 160) {
  return bodyOf(text).replace(/\s+/g, ' ').slice(0, n);
}

/** Pull "who" out of an alert: the phone, and a short label such as "lead" or "follow-up". */
function who(text) {
  const t = String(text || '');
  const phone = (/\bfrom\s+\+(\d{8,15})\b/.exec(t) || /\+(\d{10,15})/.exec(t) || [])[1] || '';
  const label = ((LABEL.exec(t) || [])[1] || '').replace(/\s*\(.*$/, '').trim();
  return { phone, label };
}

const fmtPhone = (p) => (p ? `+${p}` : 'unknown number');

/** The combined message for all the 'other' items: one entry per customer, their messages joined. Returns { text, people }. */
function compileOther(items, heading) {
  const people = new Map();
  for (const it of items) {
    const w = who(it.text);
    const key = `${it.line}|${w.phone || it.text.slice(0, 20)}`;
    if (!people.has(key)) people.set(key, { line: it.line, phone: w.phone, parts: [], label: w.label });
    const p = people.get(key);
    const said = oneLine(it.text);
    if (said && !p.parts.includes(said)) p.parts.push(said);
  }
  const list = [...people.values()];
  const out = [heading];
  const byLine = new Map();
  for (const p of list) {
    if (!byLine.has(p.line)) byLine.set(p.line, []);
    byLine.get(p.line).push(p);
  }
  let n = 0;
  for (const [line, ps] of byLine) {
    out.push('', `${line}:`);
    for (const p of ps) out.push(`${++n}. ${fmtPhone(p.phone)} (${line}) ${p.parts.join(' / ').slice(0, 320)}`);
  }
  if (n > 1) out.push('', 'To reply to one of them, swipe-reply to this message and start with the number, like: 2 yes sir, I will send the link.');
  else if (n === 1) out.push('', 'To reply, swipe-reply to this message and type what you want to say.');
  return { text: out.join('\n'), people: list };
}

function splitParts(text) {
  const parts = [];
  let cur = '';
  for (const l of text.split('\n')) {
    if (cur && cur.length + l.length + 1 > 3000) { parts.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + l;
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * Called every minute. On hours only:
 *   - what waited overnight: one combined message (non-bulk) then the bulk ones one by one,
 *   - what came in during the day: one combined message once the oldest item is an hour old.
 */
async function maybeSendDigest(deps) {
  const now = deps.now ? deps.now() : Date.now();
  const q = deps.state.data.digest;
  if (!q || !q.length || isOffHours(now)) return false;
  const bulk = q.filter((i) => i.tier === 'bulk');
  const dealerLine = 'Gifting 1 dealers';
  const dealerItems = q.filter((i) => i.tier !== 'bulk' && i.line === dealerLine); // dealer broadcast replies get their own message
  const other = q.filter((i) => i.tier !== 'bulk' && i.line !== dealerLine);
  const oldest = Math.min(...q.map((i) => i.at));
  if (!bulk.length && now - oldest < COMBINE_AFTER_MS) return false; // keep collecting, one message an hour
  deps.state.data.digest = []; // taken now, so a slow send is never doubled
  deps.state._save();
  const overnight = bulk.length > 0;
  const pause = () => new Promise((r) => setTimeout(r, deps.digestPauseMs != null ? deps.digestPauseMs : 5000));
  const notDelivered = [];
  // each group is sent in order; if one cannot be delivered (every number was down, say) its messages go back in the queue
  const sendGroup = async (texts, items, gap) => {
    for (let i = 0; i < texts.length; i++) {
      if (!(await notifyStaff(deps, texts[i]))) {
        notDelivered.push(...items);
        return;
      }
      if (gap && i < texts.length - 1) await pause();
    }
  };
  if (dealerItems.length) {
    const lines = dealerItems.map((i, n) => `${n + 1}. ${i.text.replace(/\s*Wrote on 91155 13366\.?$/, '')}`);
    await sendGroup(splitParts(['Dealer broadcast update (91155 13366):', '', ...lines].join('\n')), dealerItems, false);
  }
  if (other.length) {
    const head = overnight ? `Good morning. ${other.length} message${other.length === 1 ? '' : 's'} from customers came in between 8 PM and 10 AM${bulk.length ? `, plus ${bulk.length} bulk enquir${bulk.length === 1 ? 'y' : 'ies'} which follow separately` : ''}:` : 'Combined update from your WhatsApp numbers:';
    await sendGroup(splitParts(compileOther(other, head).text), other, false);
  }
  if (bulk.length) {
    const texts = [];
    if (!other.length) texts.push(`Good morning. ${bulk.length} bulk enquir${bulk.length === 1 ? 'y' : 'ies'} came in between 8 PM and 10 AM, here ${bulk.length === 1 ? 'it is' : 'they are'}:`);
    for (const it of bulk.slice(0, MAX_SINGLES)) texts.push(it.text);
    if (bulk.length > MAX_SINGLES) texts.push(`${bulk.length - MAX_SINGLES} more bulk enquiries are in the team inbox.`);
    await sendGroup(texts, bulk, true);
  }
  const keep = deps.config.staffChat ? notDelivered.filter((i) => now - i.at < 24 * 60 * 60 * 1000) : [];
  if (keep.length) {
    deps.state.data.digest = [...keep, ...(deps.state.data.digest || [])];
    deps.state._save();
    (deps.log || (() => {}))(`[digest] ${keep.length} message(s) could not be delivered, will try again`);
    return false;
  }
  return true;
}

module.exports = { alertStaff, maybeSendDigest, tierOf, isBulky, isOffHours, istDay, compileOther, quantityIn, bodyOf };
