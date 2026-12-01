/** Run: npm run test:season */
import assert from 'node:assert/strict';
import {
  calendarState, seasonPosition, seasonWeekForMs, detectSeasonChange, agesStepped, parseDateInText, parseSeasonNumber,
  loadSeasonState, saveSeasonState, weekIndexOfMs, DEFAULT_SEASON_WEEKS, isInSeason, type SeasonState,
} from '../src/utils/season';

let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('  ok  ' + name); }
const D = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12);
const mem = () => { const o: Record<string, string> = {}; return { getItem: (k: string) => o[k] ?? null, setItem: (k: string, v: string) => { o[k] = v; } } as any; };

test('a season is 14 weeks, not 16', () => {
  assert.equal(DEFAULT_SEASON_WEEKS, 14);
  const s = calendarState(D(2026, 7, 27));
  assert.equal(s.season, 69);
  const p14 = seasonPosition(s, D(2026, 11, 2));   // 14 weeks after the anchor
  assert.equal(p14.season, 70); assert.equal(p14.week, 1);
  const p13 = seasonPosition(s, D(2026, 10, 30));  // last days of week 14
  assert.equal(p13.season, 69); assert.equal(p13.week, 14);
});
test('today (30 Nov 2026) on the calendar: Season 70, week 5, ~10 weeks left', () => {
  const p = seasonPosition(null, D(2026, 11, 30));
  assert.equal(p.season, 70); assert.equal(p.week, 5); assert.equal(p.weeks, 14);
  assert.ok(p.weeksLeft > 9.8 && p.weeksLeft < 10, String(p.weeksLeft)); // week 5 began Mon 30 Nov 00:00, ~9.9 weeks to go
});
test('weeksLeft reaches the season end exactly (the age-up moment)', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'manual', updatedAt: '' };
  assert.ok(Math.abs(seasonPosition(s, D(2027, 2, 5)).weeksLeft - 2.5 / 7) < 0.02); // Friday noon of the last week: 2.5 days left
  assert.equal(seasonPosition(s, D(2027, 2, 8)).season, 71); // next Monday = new season
});
test('seasonWeekForMs maps any date, including earlier seasons', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'manual', updatedAt: '' };
  assert.deepEqual(seasonWeekForMs(s, D(2026, 11, 2)), { season: 70, week: 1 });
  assert.deepEqual(seasonWeekForMs(s, D(2026, 10, 30)), { season: 69, week: 14 });
  assert.deepEqual(seasonWeekForMs(s, D(2026, 7, 27)), { season: 69, week: 1 });
});

test('reads season text from the finances label', () => {
  assert.equal(parseDateInText('Showing transactions from 02/11/2026'), Date.UTC(2026, 10, 2));
  assert.equal(parseDateInText('from 2026-11-02 to now'), Date.UTC(2026, 10, 2));
  assert.equal(parseDateInText('since 2 Nov 2026'), Date.UTC(2026, 10, 2));
  assert.equal(parseDateInText('since 2nd November 2026'), Date.UTC(2026, 10, 2));
  assert.equal(parseDateInText('nothing here'), undefined);
  assert.equal(parseSeasonNumber('Season 70 account summary'), 70);
  assert.equal(parseSeasonNumber('Showing transactions'), undefined);
});

test('finances label calibrates a calendar guess without rolling the data over', () => {
  const r = detectSeasonChange(null, { financeLabel: 'Showing transactions from 02/11/2026' }, D(2026, 11, 30));
  assert.equal(r.changed, false);
  assert.equal(r.next.season, 70);
  assert.equal(r.next.source, 'finances');
  assert.equal(r.next.startWeekIndex, weekIndexOfMs(D(2026, 11, 2)));
});
test('calendar guess is corrected when the real season started earlier (longer season)', () => {
  // label says the season began 27 Jul -> we are still in Season 69, not 70
  const r = detectSeasonChange(null, { financeLabel: 'Showing transactions from 27/07/2026' }, D(2026, 11, 30));
  assert.equal(r.next.season, 69);
  assert.equal(r.changed, false);
});
test('a later season start on a calibrated state = NEW season, and the real length is learned', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'finances', updatedAt: '' };
  const r = detectSeasonChange(s, { financeLabel: 'Showing transactions from 22/02/2027' }, D(2027, 2, 23)); // 16 weeks after 2 Nov
  assert.equal(r.changed, true);
  assert.equal(r.reason, 'finances');
  assert.equal(r.next.season, 71);
  assert.equal(r.next.weeks, 16, 'learned from the gap between two season starts');
  assert.equal(r.next.startWeekIndex, weekIndexOfMs(D(2027, 2, 22)));
});
test('an explicit season number wins', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'finances', updatedAt: '' };
  const r = detectSeasonChange(s, { financeLabel: 'Season 71 summary, from 15/02/2027' }, D(2027, 2, 16));
  assert.equal(r.changed, true); assert.equal(r.next.season, 71);
});
test('a rolling window label (small step) is NOT mistaken for a new season', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'finances', updatedAt: '' };
  for (const label of ['Showing transactions from 09/11/2026', 'Showing transactions from 23/11/2026', 'Showing transactions from 02/11/2026']) {
    const r = detectSeasonChange(s, { financeLabel: label }, D(2026, 11, 30));
    assert.equal(r.changed, false, label);
    assert.equal(r.next.season, 70);
  }
});
test('an older label never moves a calibrated season backwards', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'finances', updatedAt: '' };
  assert.equal(detectSeasonChange(s, { financeLabel: 'from 27/07/2026' }, D(2026, 11, 30)).changed, false);
});

const squad = (ages: number[]) => ages.map((age, i) => ({ id: String(i + 1), age }));
test('whole squad a year older = new season', () => {
  assert.equal(agesStepped(squad([20, 22, 25, 27, 30, 18]), squad([21, 23, 26, 28, 31, 19])), true);
  assert.equal(agesStepped(squad([20, 22, 25, 27, 30, 18]), squad([20, 22, 25, 27, 30, 18])), false);
  assert.equal(agesStepped(squad([20, 22, 25, 27, 30, 18]), squad([21, 22, 25, 27, 30, 18])), false, 'one birthday is not a season');
  assert.equal(agesStepped(squad([20, 22]), squad([21, 23])), false, 'needs at least 5 matched players');
  assert.equal(agesStepped(squad([20, 22, 25, 27, 30, 18]), squad([21, 23, 26, 28, 31, 17])), false, 'an age going DOWN is not ageing');
});
test('ages signal starts a new season when the finances page gave no label', () => {
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 14, source: 'finances', updatedAt: '' };
  const r = detectSeasonChange(s, { squadBefore: squad([20, 22, 25, 27, 30, 18]), squadAfter: squad([21, 23, 26, 28, 31, 19]) }, D(2027, 2, 9));
  assert.equal(r.changed, true); assert.equal(r.reason, 'ages'); assert.equal(r.next.season, 71);
});
test('first run (calendar guess only): ages going up marks the boundary of the CURRENT season, not the next one', () => {
  const r = detectSeasonChange(null, { squadBefore: squad([20, 22, 25, 27, 30, 18]), squadAfter: squad([21, 23, 26, 28, 31, 19]) }, D(2026, 11, 30));
  assert.equal(r.changed, true); assert.equal(r.reason, 'ages');
  assert.equal(r.next.season, 70, 'calendar already says Season 70 on 30 Nov; do not bump to 71');
  assert.equal(r.next.startWeekIndex, weekIndexOfMs(D(2026, 11, 30)), 'calendar says week 5, so the real start is later: start now');
  const early = detectSeasonChange(null, { squadBefore: squad([20, 22, 25, 27, 30, 18]), squadAfter: squad([21, 23, 26, 28, 31, 19]) }, D(2026, 11, 4));
  assert.equal(early.next.startWeekIndex, weekIndexOfMs(D(2026, 11, 2)), 'within the first 3 weeks of the calendar season: keep the calendar start');
});
test('ages signal right after a season started is ignored (no double roll-over)', () => {
  const s: SeasonState = { season: 70, startWeekIndex: weekIndexOfMs(D(2026, 11, 2)), weeks: 14, source: 'finances', updatedAt: '' };
  const r = detectSeasonChange(s, { squadBefore: squad([20, 22, 25, 27, 30, 18]), squadAfter: squad([21, 23, 26, 28, 31, 19]) }, D(2026, 11, 9));
  assert.equal(r.changed, false);
});
test('no signals = no change', () => {
  assert.equal(detectSeasonChange(null, {}, D(2026, 11, 30)).changed, false);
});
test('state round-trips through storage', () => {
  const st = mem();
  assert.equal(loadSeasonState(st), null);
  const s: SeasonState = { season: 70, startWeekIndex: 14, weeks: 15, source: 'manual', updatedAt: 'x' };
  saveSeasonState(s, st);
  assert.deepEqual(loadSeasonState(st), s);
  st.setItem('bt_season_state', '{broken');
  assert.equal(loadSeasonState(st), null);
});

test('isInSeason keeps this season\'s entries, drops older ones, keeps undated ones', () => {
  const start = Date.UTC(2026, 10, 2);
  assert.equal(isInSeason('02/11/2026', start), true);
  assert.equal(isInSeason('15/11/2026', start), true);
  assert.equal(isInSeason('01/11/2026', start), false);
  assert.equal(isInSeason('30/09/2026', start), false);
  assert.equal(isInSeason('', start), true);
  assert.equal(isInSeason('week 3', start), true);
});

console.log(`\n${n} tests passed`);
