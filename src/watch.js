'use strict';
const { notifyStaff } = require('./notify');
const { istDate, istHour } = require('./util');

// The daily target and collection messages depend on files the office PC posts. If a file has not arrived,
// say so early in the day (once per job per day), so it never fails silently.
const TARGETS_CHECK_HOUR_OFFSET = 1; // an hour after the send hour
const COLLECTIONS_CHECK_HOUR = 11;

const istDow = (now) => new Date(now + 330 * 60000).getUTCDay();

function targetsStatus(state, today) {
  const su = state.data.staffUpdate || {};
  if (su.lastSend === today) return 'sent';
  if (su.progress || su.pending) return 'waiting';
  return 'not_received';
}

function collectionsStatus(state, today) {
  const c = state.data.collections;
  if (c && c.day === today && c.done && c.done.length) return 'sent';
  if (c && c.pending && c.pending.day === today) return 'waiting';
  return 'not_received';
}

async function maybeWatchDaily(deps) {
  const { state, config } = deps;
  const now = deps.now ? deps.now() : Date.now();
  if (!config.staffChat || istDow(now) === 0) return false; // Sunday is a rest day
  const today = istDate(now);
  const h = istHour(now);
  const w = state.data.watch || (state.data.watch = {});
  const notes = [];

  const tcfg = config.staffUpdates;
  if (tcfg && (tcfg.url || tcfg.secret) && w.targets !== today && h >= (tcfg.hour || 11) + TARGETS_CHECK_HOUR_OFFSET && h < 20) {
    w.targets = today;
    if (targetsStatus(state, today) === 'not_received') {
      const su = state.data.staffUpdate || {};
      notes.push(`Today's target file has not reached the hub yet (the last one was for ${su.asOf || 'an earlier day'}), so no target messages have gone out. Please check that the office PC job ran. It sends as soon as the file arrives.`);
    }
  }
  if (tcfg && tcfg.secret && w.collections !== today && h >= COLLECTIONS_CHECK_HOUR && h < 20) {
    w.collections = today;
    if (collectionsStatus(state, today) === 'not_received') {
      notes.push('No salesperson collection file has reached the hub today, so those messages have not gone out. Please check the statements app refresh and the upload from the office PC.');
    }
  }
  if (!notes.length) {
    state._save();
    return false;
  }
  state._save();
  await notifyStaff(deps, notes.join('\n\n'));
  return true;
}

/** A plain summary of the daily jobs for the report and the status call. No numbers, links or secrets. */
function dailyJobs(state, now = Date.now()) {
  const today = istDate(now);
  const su = state.data.staffUpdate || {};
  const c = state.data.collections || {};
  return {
    today,
    targets: { status: targetsStatus(state, today), lastFileDate: su.asOf || null, lastSentDay: su.lastSend || null, waitingFor: su.pending ? (su.pending.messages || []).length : 0, retrying: su.progress ? Object.keys(su.progress.problems || {}) : [] },
    collections: { status: collectionsStatus(state, today), roundsDoneToday: c.day === today ? (c.done || []).length : 0, rounds: 3, waitingFor: c.pending ? (c.pending.items || []).filter((i) => !i.done).length : 0 },
    digestQueued: (state.data.digest || []).length,
    numbers: Object.fromEntries(Object.entries((state.data.health && state.data.health.lines) || {}).map(([k, v]) => [k, v.status])),
  };
}

module.exports = { maybeWatchDaily, dailyJobs, targetsStatus, collectionsStatus };
