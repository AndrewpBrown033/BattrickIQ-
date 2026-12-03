/** Run: npm run test:watchpolling */
import assert from 'node:assert/strict';
import { decideWatchPoll, describeWatchPoll, CHECK_WINDOW_MS, MIN_GAP_MS, DISCOVERY_GAP_MS, POST_END_GRACE_MS, POST_END_GAP_MS } from '../src/utils/watchPolling';

let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('  ok  ' + name); }

// Battrick deadlines are GMT wall-clock
const END = Date.UTC(2026, 10, 30, 14, 0, 0); // 30/11/2026 14:00 GMT
const DEADLINE = '30/11/2026 14:00';
const armed = (extra: any = {}) => ({ lastDeadline: DEADLINE, botEnabled: true, maxBid: 250000, status: 'listed', ...extra });
const at = (msBeforeEnd: number) => END - msBeforeEnd;
const iso = (ms: number) => new Date(ms).toISOString();

test('the window is 3 minutes', () => {
  assert.equal(CHECK_WINDOW_MS, 3 * 60_000);
});
test('more than 3 minutes left: no check, and it says when checking starts', () => {
  for (const mins of [4, 10, 60, 24 * 60, 5 * 24 * 60]) {
    const d = decideWatchPoll(armed(), at(mins * 60_000));
    assert.equal(d.due, false, `${mins} min left`);
    assert.equal(d.reason, 'too_early');
    assert.equal(d.msUntilWindow, mins * 60_000 - CHECK_WINDOW_MS);
  }
});
test('the boundary: due from exactly 3:00 left, not at 3:01', () => {
  assert.equal(decideWatchPoll(armed(), at(3 * 60_000 + 1000)).due, false);
  assert.equal(decideWatchPoll(armed(), at(3 * 60_000)).due, true);
  assert.equal(decideWatchPoll(armed(), at(3 * 60_000)).reason, 'window');
  assert.equal(decideWatchPoll(armed(), at(30_000)).due, true);
  assert.equal(decideWatchPoll(armed(), at(1000)).due, true);
});
test('inside the window it never checks more than about once a minute', () => {
  const now = at(2 * 60_000);
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: iso(now - 10_000) }), now).due, false);
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: iso(now - (MIN_GAP_MS - 1000)) }), now).due, false);
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: iso(now - MIN_GAP_MS) }), now).due, true);
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: iso(now - 60_000) }), now).due, true);
});
test('a bot that is not armed, or has no max bid, is never checked automatically', () => {
  assert.equal(decideWatchPoll(armed({ botEnabled: false }), at(60_000)).reason, 'not_armed');
  assert.equal(decideWatchPoll(armed({ maxBid: 0 }), at(60_000)).due, false);
  assert.equal(decideWatchPoll(armed({ botEnabled: undefined }), at(60_000)).due, false);
});
test('sold players are never checked', () => {
  const d = decideWatchPoll(armed({ status: 'sold' }), at(60_000));
  assert.equal(d.due, false); assert.equal(d.reason, 'sold');
});

test('after the end: one confirming check, then it stops once the result is recorded', () => {
  const now = END + 20_000;
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: iso(END - 30_000) }), now).due, true, 'not checked since it ended');
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: iso(END - 30_000) }), now).reason, 'ended_final');
  assert.equal(decideWatchPoll(armed({ status: 'sold', lastBotCheckAt: iso(END + 5_000) }), now).due, false);
});
test('after the end with no result yet (clock difference / slow close): a few sparse looks, then it gives up', () => {
  const lastCheck = iso(END + 5_000); // already looked once since it ended, still shows listed
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: lastCheck }), END + 70_000).due, false, 'not again within 2 minutes');
  assert.equal(decideWatchPoll(armed({ lastBotCheckAt: lastCheck }), END + 5_000 + POST_END_GAP_MS).due, true, 'again after 2 minutes');
  assert.equal(decideWatchPoll(armed(), END + POST_END_GRACE_MS + 1000).due, false, 'gives up after the grace period');
  assert.equal(decideWatchPoll(armed(), END + POST_END_GRACE_MS + 1000).reason, 'ended');
});
test('an extended auction drops back to "too early" once the new deadline is stored', () => {
  assert.equal(decideWatchPoll(armed(), at(60_000)).due, true);
  const extended = armed({ lastDeadline: '30/11/2026 14:10' }); // a check found a later deadline
  const d = decideWatchPoll(extended, at(60_000));
  assert.equal(d.due, false); assert.equal(d.reason, 'too_early');
});

test('deadline unknown: look once, then only now and then (until it is learned)', () => {
  const noDl = armed({ lastDeadline: undefined });
  const now = at(60 * 60_000);
  assert.equal(decideWatchPoll(noDl, now).due, true, 'never checked: look');
  assert.equal(decideWatchPoll(noDl, now).reason, 'no_deadline');
  assert.equal(decideWatchPoll({ ...noDl, lastBotCheckAt: iso(now - 60_000) }, now).due, false);
  assert.equal(decideWatchPoll({ ...noDl, lastBotCheckAt: iso(now - DISCOVERY_GAP_MS) }, now).due, true);
  assert.equal(decideWatchPoll({ ...noDl, lastDeadline: 'soon-ish' }, now).reason, 'no_deadline', 'unreadable deadline counts as unknown');
});
test('deadline formats the app already understands are read as GMT', () => {
  const now = Date.UTC(2026, 10, 30, 13, 58, 0); // 2 min before 14:00 GMT
  for (const dl of ['30/11/2026 14:00', '30/11/2026 14:00:00', '2026-11-30 14:00', '2026-11-30T14:00:00', '30-11-2026 14:00', 'Deadline: 30/11/2026 14:00 GMT']) {
    assert.equal(decideWatchPoll(armed({ lastDeadline: dl }), now).due, true, dl);
  }
  // a 1-hour mix-up would be a timezone bug: 14:00 is NOT local time
  assert.equal(decideWatchPoll(armed({ lastDeadline: DEADLINE }), Date.UTC(2026, 10, 30, 12, 58, 0)).due, false);
});

test('SIMULATION: 6 hours of a page left open, ticking every 5 seconds', () => {
  let entry: any = armed();
  const start = at(6 * 3600_000);
  const checks: number[] = [];
  for (let t = start; t <= END + 120_000; t += 5000) {
    const d = decideWatchPoll(entry, t);
    if (d.due) {
      checks.push(t);
      entry = { ...entry, lastBotCheckAt: iso(t) };
      if (t >= END) entry = { ...entry, status: 'sold' }; // the check after the end finds it gone
    }
  }
  const secondsLeft = checks.map((t) => Math.round((END - t) / 1000));
  console.log('        checks at (seconds before the end):', secondsLeft.join(', '));
  assert.ok(checks.length >= 3 && checks.length <= 6, `expected a handful of checks, got ${checks.length}`);
  assert.ok(checks.every((t) => t >= END - CHECK_WINDOW_MS - 5000), 'nothing before the last 3 minutes');
  assert.ok(Math.abs(secondsLeft[0] - 180) <= 5, 'the first check lands at the start of the window');
  assert.ok(secondsLeft.some((s) => s < 0), 'and one confirms the result after the end');
  // versus the old behaviour: one check a minute for 6 hours
  assert.ok(checks.length < 360 / 20, `old way would have made 360 checks, now ${checks.length}`);
});
test('SIMULATION: three auctions ending at different times are each checked only in their own last 3 minutes', () => {
  const ends = [END, END + 3600_000, END + 86400_000];
  let entries: any[] = ends.map((e, i) => ({ id: i, end: e, e: armed({ lastDeadline: new Date(e).toISOString().replace('T', ' ').slice(0, 16) }) }));
  const log: Record<number, number[]> = { 0: [], 1: [], 2: [] };
  for (let t = END - 3600_000; t <= END + 3600_000 + 300_000; t += 5000) {
    entries = entries.map((x) => {
      const d = decideWatchPoll(x.e, t);
      if (!d.due) return x;
      log[x.id].push(t);
      return { ...x, e: { ...x.e, lastBotCheckAt: iso(t), ...(t >= x.end ? { status: 'sold' } : {}) } };
    });
  }
  for (const [i, e] of ends.entries()) {
    for (const t of log[i]) assert.ok(t >= e - CHECK_WINDOW_MS - 5000, `auction ${i} checked too early (${Math.round((e - t) / 1000)}s before end)`);
  }
  assert.ok(log[0].length >= 3, 'first auction was checked in its window');
  assert.ok(log[1].length >= 3, 'second auction was checked in its window');
  assert.equal(log[2].length, 0, 'the auction a day away was not touched at all');
});

test('SIMULATION: if Battrick keeps saying "listed" after the end, the looks stay few (not a minute-by-minute poll)', () => {
  let entry: any = armed();
  let after = 0;
  for (let t = at(5 * 60_000); t <= END + 30 * 60_000; t += 5000) {
    const d = decideWatchPoll(entry, t);
    if (d.due) { entry = { ...entry, lastBotCheckAt: iso(t) }; if (t > END) after++; } // status stays 'listed'
  }
  assert.ok(after >= 1 && after <= 4, `expected 1-4 looks after the end, got ${after}`);
  assert.equal(decideWatchPoll(entry, END + 30 * 60_000).due, false);
});

test('status text for the watch card', () => {
  assert.match(describeWatchPoll(decideWatchPoll(armed(), at(2 * 3600_000))), /No checks until the last 3 min · starts in 1h 57m/);
  assert.match(describeWatchPoll(decideWatchPoll(armed(), at(90_000))), /Checking now: last 3 min/);
  assert.match(describeWatchPoll(decideWatchPoll(armed({ lastBotCheckAt: iso(at(90_000) - 5000) }), at(90_000))), /Checked just now/);
  assert.match(describeWatchPoll(decideWatchPoll(armed(), END + 10_000)), /confirming the result/);
  assert.match(describeWatchPoll(decideWatchPoll(armed({ lastDeadline: undefined }), END)), /Deadline not known yet/);
  assert.equal(describeWatchPoll(decideWatchPoll(armed({ botEnabled: false }), END)), '');
});

console.log(`\n${n} tests passed`);
