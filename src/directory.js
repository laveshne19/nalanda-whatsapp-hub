'use strict';

// Who is this number? A small book of the owner's parties (from Tally and Zoho Books), pushed by the office job.
// Looked up by the last 10 digits of the phone number.
const key10 = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};

function load(state, entries) {
  const dir = {};
  for (const e of entries || []) {
    const k = key10(e.p);
    if (!k || !e.n) continue;
    dir[k] = { n: String(e.n).slice(0, 80), c: String(e.c || '').slice(0, 40), b: Number(e.b) || 0, s: String(e.s || '').slice(0, 40) };
  }
  state.data.directory = dir;
  state.data.directoryAt = Date.now();
  state._save();
  return Object.keys(dir).length;
}

function lookup(state, phone) {
  const k = key10(phone);
  return (k && state.data.directory && state.data.directory[k]) || null;
}

module.exports = { key10, load, lookup };
