'use strict';

// Builds the daily target messages for the salespeople. The input is a small JSON that the daily routine fills
// from the owner's morning mails (Owner Overview and the collection mails). Plain data in, plain text out, no network.
//
// input = { date: "YYYY-MM-DD", daysInMonth: 31, dataThrough: "YYYY-MM-DD",
//           people: [{ key, name, group?, salesTarget, salesAchieved, collectionTarget, collected,
//                      outstanding, over30, topParties: [{ name, due }], incentive: { payable, aEarned, aOverallPct, gaps: [..] } }] }

/** 4355542 -> "43,55,542" (Indian grouping). */
function indian(n) {
  const s = String(Math.round(n));
  if (s.length <= 3) return s;
  return `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${s.slice(-3)}`;
}

/** Big amounts in lakh, small ones in full rupees. */
function money(n) {
  if (n >= 100000) return `₹${Math.round(n / 1000) / 100} lakh`;
  return `₹${indian(n)}`;
}

const pct = (a, t) => (t > 0 ? Math.round((a / t) * 100) : 0);
const dayLabel = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const CLOSERS = [
  'Aaj top dealers ko call karo, purane paise ke saath naya order bhi book karo.',
  'Aaj ka plan simple hai: pehle purani collection, phir naye orders.',
  'Har dealer se ek order aur ek payment ki baat zaroor karo.',
  'Month end paas hai, thoda extra push karte hain.',
];
const pickBy = (arr, seed) => arr[[...String(seed)].reduce((a, c) => a + c.charCodeAt(0), 0) % arr.length];

/** Days left in the month after the date the figures run to. */
function daysLeft(input) {
  const through = new Date(`${input.dataThrough}T00:00:00Z`).getUTCDate();
  return Math.max(0, Number(input.daysInMonth) - through);
}

function salesLine(p, left) {
  const t = p.salesTarget;
  const a = p.salesAchieved;
  if (a >= t) return `Sales: target ${money(t)} poora ho gaya, ${money(a)} ho chuka hai (${pct(a, t)}%). Shabash, ab jo bhi bikega woh extra hai.`;
  const pending = t - a;
  const per = left > 0 ? ` ${left} din bache hain, roz ≈ ₹${indian(pending / left)} ka billing chahiye.` : ' Month end aa gaya, jitna ho sake bill karo.';
  return `Sales: target ${money(t)}, ho gaya ${money(a)} (${pct(a, t)}%). Baaki ${money(pending)}.${per}`;
}

function collectionLine(p, group) {
  const t = p.collectionTarget;
  const c = p.collected;
  if (group) {
    if (c >= t) return `Collection: target ${money(t)} poora ho gaya (${pct(c, t)}%).`;
    return `Collection: target ${money(t)}, aaya ${pct(c, t)}%. Baaki ${money(t - c)}.`;
  }
  const head = c >= t ? `Collection: target ${money(t)} poora ho gaya, ${money(c)} aa chuka hai (${pct(c, t)}%).` : `Collection: target ${money(t)}, aaya ${money(c)} (${pct(c, t)}%).`;
  const out = p.outstanding ? ` Outstanding ${money(p.outstanding)}${p.over30 ? `, isme ${money(p.over30)} 30 din se purana hai` : ''}.` : '';
  return head + out;
}

function incentiveLine(inc) {
  if (!inc) return null;
  const bits = [`Incentive: abhi payable ${money(inc.payable || 0)}.`];
  if (inc.aEarned && inc.aOverallPct != null) {
    if (inc.aOverallPct >= 60) bits.push(`Focus model ka ${money(inc.aEarned)} khula hua hai.`);
    else if (inc.aOverallPct >= 45) bits.push(`Focus model ka ${money(inc.aEarned)} bana hai, 60% gate sirf ${60 - inc.aOverallPct}% door hai, thoda push karo to khul jayega.`);
    else bits.push(`Focus model ka ${money(inc.aEarned)} bana hai par 60% gate (abhi ${inc.aOverallPct}%) ke neeche hai, isliye lock hai.`);
  }
  if (inc.gaps && inc.gaps.length) bits.push(`Sabse zyada gap: ${inc.gaps.slice(0, 2).join(', ')}.`);
  return bits.join(' ');
}

function build(p, input) {
  const left = daysLeft(input);
  const d = dayLabel(input.date);
  const lines = [p.group ? `Namaste team (${p.name}), ${d} ka update.` : `Namaste ${p.name} ji, ${d} ka update.`];
  if (p.salesTarget > 0) lines.push('', salesLine(p, left));
  if (p.collectionTarget > 0) lines.push('', collectionLine(p, p.group));
  // party names and incentive details stay out of shared groups
  if (!p.group) {
    const top = (p.topParties || []).slice(0, 3);
    if (top.length) lines.push('', `Pehle in parties se paisa nikalwao: ${top.map((x) => `${x.name} ${money(x.due)}`).join(', ')}.`);
    const inc = incentiveLine(p.incentive);
    if (inc) lines.push('', inc);
  }
  lines.push('', pickBy(CLOSERS, p.key + input.date));
  return lines.join('\n').replace(/[–—]/g, ',');
}

/** Checks one person's numbers. Returns a list of problems, empty when fine. */
function problems(p) {
  const out = [];
  const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!p.key || !p.name) out.push('missing name');
  if (!num(p.salesTarget) || !num(p.salesAchieved)) out.push('sales numbers missing');
  if (!num(p.collectionTarget) || !num(p.collected)) out.push('collection numbers missing');
  if (num(p.salesTarget) && p.salesTarget > 0 && num(p.salesAchieved) && p.salesAchieved > p.salesTarget * 5) out.push('sales achieved is over 5 times the target, please check');
  if (num(p.collectionTarget) && p.collectionTarget > 0 && num(p.collected) && p.collected > p.collectionTarget * 5) out.push('collection is over 5 times the target, please check');
  // the figures are compared with the percentages printed in the owner's mail, so a typo or an old target never goes out
  const off = (a, t, check) => check != null && t > 0 && Math.abs((a / t) * 100 - check) > 1.5;
  if (num(p.salesTarget) && num(p.salesAchieved) && off(p.salesAchieved, p.salesTarget, p.salesPctCheck)) out.push(`sales ${pct(p.salesAchieved, p.salesTarget)}% does not match the ${p.salesPctCheck}% in the mail`);
  if (num(p.collectionTarget) && num(p.collected) && off(p.collected, p.collectionTarget, p.collectionPctCheck)) out.push(`collection ${pct(p.collected, p.collectionTarget)}% does not match the ${p.collectionPctCheck}% in the mail`);
  return out;
}

/** [{ key, name, group, text }] for every person with sound numbers, plus the ones that were left out and why. */
function buildAll(input) {
  const out = { messages: [], skipped: [] };
  if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(String(input.date)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(input.dataThrough)) || !Array.isArray(input.people)) {
    out.skipped.push('the input file is not in the expected shape');
    return out;
  }
  for (const p of input.people) {
    const bad = problems(p);
    if (bad.length) {
      out.skipped.push(`${p && p.name ? p.name : 'someone'}: ${bad.join(', ')}`);
      continue;
    }
    out.messages.push({ key: p.key, name: p.name, group: Boolean(p.group), text: build(p, input) });
  }
  return out;
}

/**
 * Pick the chat for each message from names only.
 * contacts: { chatId: [names it is saved under] } for the allowed single chats, groups: { chatId: groupName }.
 * aliases: { key: [lowercase name parts] }. Exactly one match is required, otherwise that person is left out and named.
 */
function resolveChats(messages, contacts, groups, aliases) {
  const chats = {};
  const problemsOut = [];
  for (const m of messages) {
    if (m.group) {
      const hit = Object.entries(groups || {}).filter(([, n]) => /mivi/i.test(n));
      if (hit.length === 1) chats[m.key] = hit[0][0];
      else problemsOut.push(`${m.name}: ${hit.length ? 'more than one matching group' : 'group not found on the allowed list'}`);
      continue;
    }
    const parts = (aliases && aliases[m.key]) || [m.key];
    const hit = Object.entries(contacts || {}).filter(([, names]) => names.some((n) => parts.some((x) => String(n).toLowerCase().includes(x))));
    if (hit.length === 1) chats[m.key] = hit[0][0];
    else problemsOut.push(`${m.name}: ${hit.length ? 'more than one number matches' : 'no allowed number matches'}`);
  }
  return { chats, problems: problemsOut };
}

module.exports = { buildAll, build, resolveChats, problems, daysLeft, indian, money };
