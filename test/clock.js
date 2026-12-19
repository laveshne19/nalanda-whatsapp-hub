'use strict';
// Several tests use the real clock for the "off hours" alert rules (8 PM to 10 AM IST), so they used to fail when the
// suite ran in the evening. Requiring this file pins "now" to a weekday at 12:00 IST and lets it move on from there.
const base = Date.UTC(2026, 11, 16, 6, 30); // Wed 16 Dec 2026, 12:00 IST
const start = Date.now();
const realNow = Date.now.bind(Date);
Date.now = () => base + (realNow() - start);
