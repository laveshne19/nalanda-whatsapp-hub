'use strict';

// Makes replies feel like a person at the shop wrote them: a short typing pause that grows with the
// length of the message, a gap between consecutive messages, and different wording from chat to chat.
// Nothing here changes what is said, only when and how it is phrased.

function hash(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/** Same chat gets the same pick within a day, different chats get different wording. */
function pickVariant(seed, options, day = new Date().toISOString().slice(0, 10)) {
  return options[hash(`${seed || ''}|${day}`) % options.length];
}

function typingMs(text, rand = Math.random) {
  const len = String(text || '').length;
  return Math.round(1200 + rand() * 1800 + Math.min(len * 15, 3500)); // about 1.5 to 6 seconds, long messages a little longer
}

function createHumanizer({ minGapMs = 2500, rand = Math.random, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  let chain = Promise.resolve();
  let last = 0;
  return {
    /** Wait like someone typing. Sends are queued so two chats never get replies in the same second. */
    beforeSend(text) {
      const run = chain.then(async () => {
        const typing = typingMs(text, rand);
        const gap = Math.max(0, last + minGapMs - now());
        await sleep(Math.max(typing, gap));
        last = now();
      });
      chain = run.catch(() => {});
      return run;
    },
  };
}

module.exports = { pickVariant, typingMs, createHumanizer };
