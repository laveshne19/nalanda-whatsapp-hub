'use strict';

// Staff reply relay. When the owner or the team swipes to reply to one of the bot's lead alerts in the staff chat,
// what they type goes to that same customer, from the number the customer wrote to. Instructions such as
// "ask is it for export and how many units" are turned into a polite question; anything else is sent as written.
// Rule based like the rest of the hub: nothing is sent to an outside service.

/** Which customer and which number an alert was about. Returns null when the quoted message is not one of our alerts. */
function parseAlert(quotedBody) {
  const t = String(quotedBody || '');
  if (!/^\s*\[/.test(t)) return null;
  const m = t.match(/\bfrom\s+\+(\d{8,15})\b/);
  if (!m) return null;
  return { phone: m[1], gifting: /corporategiftingindia\.co|giftingsolutions\.in|91155 13366|91155 13336/i.test(t), gifting2: /91155 13336/.test(t) };
}

/**
 * A swipe-reply to the combined message. It lists customers as "2. +91... (Gifting 1) what they said"; the reply starts with
 * the number ("2 yes sir, I will send the link"). With a single customer in the list no number is needed.
 * Returns null when the quoted message is not a combined message, { needIndex: true } when it is not clear who is meant.
 */
function parseCombined(quotedBody, replyText) {
  const q = String(quotedBody || '');
  if (!/swipe-reply to this message|Combined update from|came in between 8 PM and 10 AM/i.test(q)) return null;
  const rows = [...q.matchAll(/^\s*(\d+)\.\s+\+(\d{8,15})\s+\(([^)]+)\)/gm)];
  if (!rows.length) return null;
  const t = String(replyText || '').trim();
  let row = null;
  let text = t;
  const m = /^#?(\d{1,2})\s*[.:)\-]?\s+([\s\S]+)$/.exec(t);
  if (m) {
    row = rows.find((r) => Number(r[1]) === Number(m[1])) || null;
    if (row) text = m[2];
  }
  if (!row && rows.length === 1) row = rows[0];
  if (!row) return { needIndex: true };
  return { phone: row[2], gifting: /Gifting/i.test(row[3]), gifting2: /Gifting 2/i.test(row[3]), text };
}

const cap = (s) => s.replace(/^\s*(\S)/, (c) => c.toUpperCase());
const endMark = (s, q = false) => (/[.?!]$/.test(s) ? s : s + (q ? '?' : '.'));

function askPart(part) {
  const p = part.trim().replace(/[.?!]+$/, '');
  if (!p) return null;
  let m;
  if ((m = p.match(/^(?:is|are)\s+it\s+(.+)$/i))) return `Is it ${m[1]}?`;
  if ((m = p.match(/^how\s+(?:much|many)\s*(units?|pieces?|pcs|qty|quantity)?\s*(.*)$/i))) {
    const what = /qty|quantity/i.test(m[1] || '') ? 'quantity do you need' : `${/^pcs$/i.test(m[1] || '') ? 'pieces' : m[1] || 'units'}${m[2] ? ' ' + m[2] : ''} do you need`;
    return `How many ${what}?`;
  }
  if ((m = p.match(/^(what|which|when|where|who|why)\b(.*)$/i))) return `${cap(m[1])}${m[2]}?`;
  if ((m = p.match(/^(?:his|her|their|the|your)?\s*(budget|requirement|requirements|city|location|delivery date|delivery city|company name|name|quantity|model|brand)\b(.*)$/i))) {
    return `What is your ${m[1].toLowerCase()}${m[2] || ''}?`;
  }
  return `Could you tell me ${p}?`;
}

/**
 * @returns {{text:string}|{unclear:true}}
 */
function compose(input) {
  let t = String(input || '').replace(/\s+/g, ' ').trim();
  if (!t) return { unclear: true };
  t = t.replace(/^(please|pls|plz|kindly)\s+/i, '');
  const instruction = /^(reply|respond|write|message|ask|tell|inform|send|share|let\s+(him|her|them)\s+know)\b/i.test(t);
  if (!instruction) {
    // the staff wrote it for the customer already: only tidy it
    t = t
      .replace(/\b(\d{1,2})\s*-\s*(\d{1,2})\s*pm\b/gi, '$1 AM to $2 PM')
      .replace(/\bthe\s+call\s+timings?\b/i, 'our call timings')
      .replace(/(?<!\b(?:we|i|they|team)\s)\bwill\s+call\b/i, 'we will call')
      .replace(/\b(AM|PM)\s+we\s+will\b/, '$1, we will')
      .replace(/^(sure|okay|ok|yes|hello|hi|thanks|thank you)\s+(?=[a-z])/i, (m, w) => `${w},` + ' ');
    return { text: endMark(cap(t)) };
  }
  const out = [];
  const lower = t.toLowerCase();

  const req = lower.match(/share\s+(?:your|his|her|their)?\s*(?:req\w*|details)(?:\s+(?:in|for|of|about|on)\s+([^,.]+?))?(?=\s+and\s+ask|\s+and\s+tell|,|\.|$)/);
  if (req) out.push(req[1] ? `Could you please share your requirement for ${req[1].trim()}?` : 'Could you please share your requirement?');

  const ask = t.match(/\bask(?:\s+(?:him|her|them))?(?:\s+(?:if|whether))?\s+(.+)$/i);
  if (ask) {
    for (const part of ask[1].split(/\s*(?:,|\band\b|\balso\b)\s*/i)) {
      const q = askPart(part);
      if (q) out.push(q);
    }
  }

  const tell = t.match(/\b(?:tell|inform)(?:\s+(?:him|her|them))?\s+(.+?)(?=\s+and\s+ask\b|$)/i);
  if (tell && !ask) out.push(endMark(cap(tell[1].replace(/\bhim|her|them\b/gi, 'you'))));
  else if (tell && ask) out.unshift(endMark(cap(tell[1])));

  if (!out.length) return { unclear: true };
  return { text: `Hello sir. ${out.join(' ')}` };
}

module.exports = { parseAlert, parseCombined, compose };
