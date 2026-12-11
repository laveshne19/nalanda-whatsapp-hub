'use strict';
// The boAt stock list: the nightly job uploads the finished text (signed, same secret as the staff updates),
// and the hub sends it to the owner chat itself at 11:36 AM and 4:36 PM IST. Nothing is sent when the list is old.
const { notifyStaff } = require('./notify');

const SLOTS = [{ key: 'am', h: 11, m: 36 }, { key: 'pm', h: 16, m: 36 }];
const WINDOW_MIN = 25; // if the hub was restarting at the exact minute, still send within this window
const HEAD = /\*boAt STOCK LIST – (\d{1,2}) (\w{3}) (\d{4})\*/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ist = (now) => new Date(now + 330 * 60000);
const ymd = (d) => d.toISOString().slice(0, 10);

function store(state, text) {
  const m = HEAD.exec(text);
  if (!m || MONTHS.indexOf(m[2]) < 0) return 0;
  const made = `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  state.data.boat = { text, made, storedAt: Date.now() };
  state._save();
  return text.length;
}

function parts(text, today) {
  const t = text.replace(HEAD, `*boAt STOCK LIST – ${today.getUTCDate()} ${MONTHS[today.getUTCMonth()]} ${today.getUTCFullYear()}*`);
  const out = [];
  let cur = '';
  for (const b of t.split('\n\n')) {
    if (cur && cur.length + b.length + 2 > 3000) { out.push(cur.trimEnd()); cur = ''; }
    cur += b + '\n\n';
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out.map((p, i) => (i === 0 ? p : `*boAt STOCK LIST (contd)*\n\n${p}`));
}

async function maybeSendBoatList(deps) {
  const { state, config } = deps;
  const now = deps.now ? deps.now() : Date.now();
  const b = state.data.boat;
  if (!b || !config.staffChat) return false;
  const d = ist(now);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const slot = SLOTS.find((s) => mins >= s.h * 60 + s.m && mins < s.h * 60 + s.m + WINDOW_MIN);
  if (!slot) return false;
  const key = `${ymd(d)}-${slot.key}`;
  state.data.boatSent = state.data.boatSent || {};
  if (state.data.boatSent[key]) return false;
  state.data.boatSent[key] = true; // marked first, so a slow send is never doubled
  for (const k of Object.keys(state.data.boatSent)) if (k.slice(0, 10) < ymd(new Date(now + 330 * 60000 - 3 * 86400000))) delete state.data.boatSent[k];
  state._save();
  const ageDays = (Date.parse(ymd(d)) - Date.parse(b.made)) / 86400000;
  if (ageDays > 1) {
    await notifyStaff(deps, `The boAt stock list was not sent at ${slot.h}:${slot.m} because the last list is from ${b.made}. The nightly job has not uploaded a new one.`);
    return false;
  }
  for (const p of parts(b.text, d)) {
    await notifyStaff(deps, p);
    await new Promise((r) => setTimeout(r, deps.boatPauseMs != null ? deps.boatPauseMs : 4000));
  }
  return true;
}

module.exports = { store, maybeSendBoatList, parts };
