/** Run: npm run test:trainingforecast */
import assert from 'node:assert/strict';
import { weeksAcrossSeasonEnd, projectPops, levelAfterWeeks } from '../src/utils/trainingForecast';
import { estimateWeeksToNextLevel } from '../src/parser';

let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('  ok  ' + name); }
const batAt = (level: number) => (age: number) => estimateWeeksToNextLevel(level, age, 1, 9, 'batting');

test('a pop that finishes inside the season keeps its age (no change)', () => {
  const w = batAt(8)(22);
  assert.equal(weeksAcrossSeasonEnd(batAt(8), 22, w + 5), w);
  assert.equal(weeksAcrossSeasonEnd(batAt(8), 22, null), w);
  assert.equal(weeksAcrossSeasonEnd(batAt(8), 22, undefined), w);
});
test('a pop that straddles the season end takes LONGER because he turns a year older', () => {
  const age = 20, left = 3; // young player, short wait: exactly one season end is crossed
  const w0 = batAt(5)(age), w1 = batAt(5)(age + 1);
  assert.ok(w0 > left && left + w1 <= 14 + left, `w0 ${w0}, w1 ${w1}`);
  const across = weeksAcrossSeasonEnd(batAt(5), age, left);
  assert.ok(across > w0, `${across} should exceed ${w0}`);
  assert.ok(across < left + w1, 'progress already earned counts, so it is less than starting over');
  const expected = Math.round((left + (1 - left / w0) * w1) * 10) / 10;
  assert.equal(across, expected);
});
test('a very long wait crosses SEVERAL season ends, ageing each time', () => {
  const slow = (age: number) => 30 * Math.pow(1.22, age - 30); // ~30 weeks per level at 30
  const one = weeksAcrossSeasonEnd(slow, 30, 4, 14);
  assert.ok(one > 30, String(one));
  // hand-check: 4w at age 30 (13.3%), 14w at age 31 (11.5%), 14w at age 32 (9.4% ...)
  let need = 1, t = 0, a = 30, left = 4;
  for (;;) { const w = slow(a); if (need * w <= left) { t += need * w; break; } need -= left / w; t += left; a++; left = 14; }
  assert.equal(one, Math.round(t * 10) / 10);
});
test('the day before the season ends is slower than the middle of it', () => {
  const mid = weeksAcrossSeasonEnd(batAt(8), 24, 10);
  const late = weeksAcrossSeasonEnd(batAt(8), 24, 1);
  assert.ok(late >= mid, `${late} vs ${mid}`);
});
test('ages that do not change the speed (squad stamina) are unaffected', () => {
  const sta = (age: number) => estimateWeeksToNextLevel(4, age, 0, 9, 'stamina', true);
  assert.equal(sta(20), 5.5); assert.equal(sta(30), 5.5);
  assert.equal(weeksAcrossSeasonEnd(sta, 25, 2), 5.5);
});
test('no nets / maxed skill pass straight through', () => {
  assert.equal(weeksAcrossSeasonEnd((a) => estimateWeeksToNextLevel(5, a, 0, 9, 'batting'), 24, 3), Infinity);
  assert.equal(weeksAcrossSeasonEnd((a) => estimateWeeksToNextLevel(20, a, 1, 9, 'batting'), 24, 3), 0);
});

test('projectPops: later pops are slower, and ages step at each season boundary', () => {
  const pops = projectPops({
    level: 8, age: 22, weeksLeftInSeason: 6, seasonWeeks: 14,
    weeksAtLevel: (lvl, age) => estimateWeeksToNextLevel(lvl, age, 1, 9, 'batting'),
    horizonWeeks: 80, maxPops: 6,
  });
  assert.ok(pops.length >= 2);
  for (let i = 1; i < pops.length; i++) assert.ok(pops[i].atWeek > pops[i - 1].atWeek);
  assert.equal(pops[0].age, 22 + (pops[0].atWeek > 6 ? 1 : 0));
  const last = pops[pops.length - 1];
  const seasonsCrossed = last.atWeek <= 6 ? 0 : 1 + Math.floor((last.atWeek - 6) / 14);
  assert.equal(last.age, 22 + seasonsCrossed, 'age = start age + season boundaries crossed');
});
test('projectPops matches the single-pop answer for the first level', () => {
  const opts = { level: 8, age: 24, weeksLeftInSeason: 5, seasonWeeks: 14, weeksAtLevel: (l: number, a: number) => estimateWeeksToNextLevel(l, a, 1, 9, 'batting'), horizonWeeks: 200, maxPops: 1 };
  const [first] = projectPops(opts);
  assert.ok(Math.abs(first.atWeek - weeksAcrossSeasonEnd(batAt(8), 24, 5)) < 0.15, `${first.atWeek} vs ${weeksAcrossSeasonEnd(batAt(8), 24, 5)}`);
});
test('projectPops stops at max level and at the horizon', () => {
  const capped = projectPops({ level: 19, age: 20, weeksLeftInSeason: 14, seasonWeeks: 14, weeksAtLevel: (l, a) => estimateWeeksToNextLevel(l, a, 2, 9, 'batting'), horizonWeeks: 500, maxPops: 10 });
  assert.equal(capped[capped.length - 1].level, 20);
  assert.ok(capped.length <= 1);
  const none = projectPops({ level: 5, age: 24, weeksLeftInSeason: 14, seasonWeeks: 14, weeksAtLevel: () => Infinity });
  assert.deepEqual(none, []);
});

test('levelAfterWeeks: more weeks = higher level, and the age step costs progress', () => {
  const at = (l: number, a: number) => estimateWeeksToNextLevel(l, a, 1, 9, 'batting');
  const base = { level: 6, age: 22, seasonWeeks: 14, weeksAtLevel: at };
  const noStep = levelAfterWeeks({ ...base, weeks: 14, weeksLeftInSeason: 100 });      // season never ends in the window
  const withStep = levelAfterWeeks({ ...base, weeks: 14, weeksLeftInSeason: 3 });      // turns a year older after 3 weeks
  assert.ok(noStep > 6, String(noStep));
  assert.ok(withStep <= noStep + 1e-9, `${withStep} should not beat ${noStep}`);
  assert.ok(levelAfterWeeks({ ...base, weeks: 28, weeksLeftInSeason: 3 }) > withStep);
  assert.equal(levelAfterWeeks({ ...base, weeks: 0, weeksLeftInSeason: 3 }), 6);
});
test('levelAfterWeeks: no net / maxed stays put', () => {
  assert.equal(levelAfterWeeks({ level: 5, age: 22, weeks: 14, weeksLeftInSeason: 14, seasonWeeks: 14, weeksAtLevel: () => Infinity }), 5);
  assert.equal(levelAfterWeeks({ level: 20, age: 22, weeks: 14, weeksLeftInSeason: 14, seasonWeeks: 14, weeksAtLevel: (l, a) => estimateWeeksToNextLevel(l, a, 2, 9, 'batting') }), 20);
});

console.log(`\n${n} tests passed`);
