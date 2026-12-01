/** Run: npm run test:rollover */
import assert from 'node:assert/strict';
import { applySeasonDetection, rolloverData, undoSeasonRollover, SEASON_ARCHIVE_KEY } from '../src/utils/seasonRollover';
import { loadSeasonState, saveSeasonState, type SeasonState, weekIndexOfMs } from '../src/utils/season';

let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('  ok  ' + name); }
const D = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12);
const mem = (init: Record<string, any> = {}) => {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(init)) o[k] = typeof v === 'string' ? v : JSON.stringify(v);
  return { getItem: (k: string) => o[k] ?? null, setItem: (k: string, v: string) => { o[k] = v; }, removeItem: (k: string) => { delete o[k]; }, data: o } as any;
};
const P = (i: number, age: number): any => ({ id: String(i), name: 'P' + i, age, wage: 1500, btRating: 5000, skills: { batting: 5 }, nets: {} });
const squad = (ages: number[]) => ages.map((a, i) => P(i + 1, a));
const G = (date: string, opp: string, result?: string): any => ({ date, opponent: opp, type: 'First Class', venue: 'Home', result });
const fin = (extra: any = {}): any => ({ cash: 900000, sponsorsIncome: 42500, seasonOpeningBalance: 100000, seasonClosingBalance: 900000, seasonPaymentsIn: 2e6, seasonPaymentsOut: 1.2e6, seasonProfitLoss: 8e5, seasonLabel: 'Showing transactions from 27/07/2026', ...extra });
const pav = (): any => ({ groundName: 'G', firstClassLeague: { name: 'V.7', leagueId: '2749' }, oneDayLeague: { name: 'IV.2', leagueId: '212' }, bt20League: { name: 'IV.51', leagueId: '7532' } });

const calibrated: SeasonState = { season: 69, startWeekIndex: 0, weeks: 14, source: 'finances', updatedAt: '' };

test('pure: a stale squad is aged, stale finances / fixtures / leagues are cleared', () => {
  const r = rolloverData({ squad: squad([20, 25]), finances: fin(), fixtures: [G('01/10/2026', 'Old', 'Won by 5'), G('10/11/2026', 'New')], pavilion: pav() },
    { fromSeason: 69, toSeason: 70, startMs: Date.UTC(2026, 10, 2), reason: 'finances' });
  assert.deepEqual(r.data.squad!.map((p) => p.age), [21, 26]);
  assert.equal(r.data.finances!.cash, 900000, 'cash survives');
  assert.equal((r.data.finances as any).seasonClosingBalance, undefined);
  assert.equal(r.data.finances!.seasonNumber, 70);
  assert.deepEqual(r.data.fixtures!.map((f) => f.opponent), ['New']);
  assert.equal(r.data.pavilion!.firstClassLeague, undefined);
  assert.equal(r.data.pavilion!.groundName, 'G', 'non-league pavilion data survives');
  assert.equal(r.report.agedPlayers, 2); assert.equal(r.report.removedFixtures, 1);
});
test('pure: freshly synced parts are NOT aged / cleared', () => {
  const r = rolloverData({ squad: squad([21, 26]), finances: fin(), fixtures: [G('10/11/2026', 'New')], pavilion: pav() },
    { fromSeason: 69, toSeason: 70, startMs: Date.UTC(2026, 10, 2), reason: 'ages', fresh: { squad: true, finances: true, fixtures: true, pavilion: true } });
  assert.deepEqual(r.data.squad!.map((p) => p.age), [21, 26], 'already the new ages');
  assert.equal((r.data.finances as any).seasonClosingBalance, 900000);
  assert.equal(r.data.fixtures!.length, 1);
  assert.ok(r.data.pavilion!.firstClassLeague);
});
test('pure: fixtures with no readable date are dropped only if they were already played', () => {
  const r = rolloverData({ fixtures: [G('TBC', 'Played', 'Lost by 3'), G('TBC', 'Open', 'Upcoming'), G('', 'Open2')] },
    { fromSeason: 69, toSeason: 70, startMs: Date.UTC(2026, 10, 2), reason: 'x' });
  assert.deepEqual(r.data.fixtures!.map((f) => f.opponent), ['Open', 'Open2']);
});

test('S1 first run after the season already changed: fresh squad is a year older + finance label -> calibrated, stale caches cleared, nothing aged twice', () => {
  const st = mem({ bt_squad: squad([20, 22, 25, 27, 30, 18]), bt_league_fc: { leagueId: '2749' }, bt_league_od: { x: 1 }, bt_transfer_listings: [{ playerId: '1' }] });
  const r = applySeasonDetection(
    { squad: squad([21, 23, 26, 28, 31, 19]), finances: fin({ seasonLabel: 'Showing transactions from 02/11/2026', seasonClosingBalance: 50000 }), fixtures: [G('10/11/2026', 'New')], pavilion: pav() },
    { fresh: { squad: true, finances: true, fixtures: true }, nowMs: D(2026, 11, 30), storage: st });
  assert.deepEqual(r.data.squad!.map((p) => p.age), [21, 23, 26, 28, 31, 19], 'ages left as Battrick gave them');
  assert.equal((r.data.finances as any).seasonClosingBalance, 50000, 'the new season-to-date survives');
  const state = loadSeasonState(st)!;
  assert.equal(state.season, 70); assert.equal(state.source, 'finances');
  assert.equal(state.startWeekIndex, weekIndexOfMs(D(2026, 11, 2)));
  assert.equal(st.getItem('bt_league_fc'), null, 'old league table cleared');
  assert.equal(st.getItem('bt_league_od'), null);
  assert.equal(st.getItem('bt_transfer_listings'), null);
  assert.ok(r.data.pavilion!.firstClassLeague === undefined, 'stale pavilion not fresh -> old leagues cleared');
  assert.equal(JSON.parse(st.getItem(SEASON_ARCHIVE_KEY)!).length, 1);
});

test('S2 normal change detected from a fresh finances page: archived, state moves on, 16-week season learned', () => {
  const st = mem({ bt_squad: squad([20, 25]), bt_season_state: calibrated, bt_finances: fin(), bt_fixtures: [G('01/10/2026', 'Old', 'Won by 5')] });
  const r = applySeasonDetection(
    { squad: squad([20, 25]), finances: fin({ seasonLabel: 'Showing transactions from 16/11/2026', seasonOpeningBalance: 880000, seasonClosingBalance: 880000 }), fixtures: [G('01/10/2026', 'Old', 'Won by 5')] },
    { fresh: { finances: true }, nowMs: D(2026, 11, 17), storage: st });
  // 16/11/2026 is week 16 -> a 16-week season after week 0
  assert.equal(r.change!.changed, true);
  const state = loadSeasonState(st)!;
  assert.equal(state.season, 70); assert.equal(state.weeks, 16);
  assert.deepEqual(r.data.squad!.map((p) => p.age), [21, 26], 'squad not re-read this sync -> aged for the new season');
  assert.equal(r.data.fixtures!.length, 0, 'last season\'s games gone');
  const archive = JSON.parse(st.getItem(SEASON_ARCHIVE_KEY)!);
  assert.equal(archive[0].season, 69);
  assert.equal(archive[0].finances.seasonClosingBalance, 900000, 'the OLD season-to-date is archived, not the incoming one');
  assert.equal(archive[0].fixturesPlayed, 1); assert.equal(archive[0].squadSize, 2);
});

test('S3 same season, ordinary weekly sync: nothing changes', () => {
  const st = mem({ bt_squad: squad([20, 22, 25, 27, 30, 18]), bt_season_state: { ...calibrated, season: 70, startWeekIndex: weekIndexOfMs(D(2026, 11, 2)) } });
  const input = { squad: squad([20, 22, 25, 27, 30, 18]), finances: fin({ seasonLabel: 'Showing transactions from 02/11/2026' }), fixtures: [G('10/11/2026', 'New')], pavilion: pav() };
  const r = applySeasonDetection(input, { fresh: { squad: true, finances: true, fixtures: true, pavilion: true }, nowMs: D(2026, 11, 30), storage: st });
  assert.equal(r.change!.changed, false);
  assert.equal(r.report, undefined);
  assert.deepEqual(r.data, input, 'data is untouched');
  assert.equal(st.getItem(SEASON_ARCHIVE_KEY), null);
});

test('a rolling "transactions from" window does not trigger a roll-over', () => {
  const st = mem({ bt_season_state: { ...calibrated, season: 70, startWeekIndex: weekIndexOfMs(D(2026, 11, 2)) } });
  for (const d of ['09/11/2026', '16/11/2026', '23/11/2026']) {
    const r = applySeasonDetection({ finances: fin({ seasonLabel: `Showing transactions from ${d}` }) }, { fresh: { finances: true }, nowMs: D(2026, 11, 30), storage: st });
    assert.equal(r.change!.changed, false, d);
  }
});

test('undo puts back ages, fixtures, finance fields, leagues, tables and the old season', () => {
  const st = mem({
    bt_squad: squad([20, 25]), bt_season_state: calibrated, bt_league_fc: { leagueId: '2749' },
    bt_transfer_watchlist: [{ playerId: '9', age: 22 }],
  });
  const before = { squad: squad([20, 25]), finances: fin(), fixtures: [G('01/10/2026', 'Old', 'Won by 5')], pavilion: pav() };
  const r = applySeasonDetection(before, { fresh: { finances: true }, nowMs: D(2026, 11, 17), storage: st }); // fresh finances w/ no label -> need a change signal
  // force a roll-over using a label signal instead
  const st2 = mem({ bt_squad: squad([20, 25]), bt_season_state: calibrated, bt_league_fc: { leagueId: '2749' }, bt_transfer_watchlist: [{ playerId: '9', age: 22 }], bt_fixtures: before.fixtures, bt_pavilion: before.pavilion, bt_finances: before.finances });
  const r2 = applySeasonDetection({ ...before, finances: fin({ seasonLabel: 'Showing transactions from 16/11/2026' }) }, { fresh: { finances: true }, nowMs: D(2026, 11, 17), storage: st2 });
  assert.equal(r2.change!.changed, true);
  // persist what the sync would save
  st2.setItem('bt_squad', JSON.stringify(r2.data.squad)); st2.setItem('bt_fixtures', JSON.stringify(r2.data.fixtures)); st2.setItem('bt_pavilion', JSON.stringify(r2.data.pavilion)); st2.setItem('bt_finances', JSON.stringify(r2.data.finances));
  assert.equal(JSON.parse(st2.getItem('bt_transfer_watchlist')!)[0].age, 23, 'watched player a year older');
  assert.equal(st2.getItem('bt_league_fc'), null);
  assert.equal(undoSeasonRollover(st2), true);
  assert.deepEqual(JSON.parse(st2.getItem('bt_squad')!).map((p: any) => p.age), [20, 25]);
  assert.equal(JSON.parse(st2.getItem('bt_fixtures')!).length, 1);
  assert.ok(JSON.parse(st2.getItem('bt_pavilion')!).firstClassLeague);
  assert.equal(JSON.parse(st2.getItem('bt_finances')!).seasonClosingBalance, 900000);
  assert.equal(JSON.parse(st2.getItem('bt_transfer_watchlist')!)[0].age, 22);
  assert.ok(st2.getItem('bt_league_fc'));
  assert.equal(loadSeasonState(st2)!.season, 69);
  assert.equal(JSON.parse(st2.getItem(SEASON_ARCHIVE_KEY)!).length, 0);
  assert.equal(undoSeasonRollover(st2), false, 'nothing left to undo');
});

test('garbage storage never throws', () => {
  const st = mem({ bt_squad: '{bad', bt_season_state: '{bad', bt_transfer_watchlist: '{bad', bt_season_archive: '[[' });
  assert.doesNotThrow(() => applySeasonDetection({ squad: squad([20]), finances: fin({ seasonLabel: 'from 16/11/2026' }) }, { fresh: { finances: true, squad: true }, nowMs: D(2026, 11, 30), storage: st }));
  assert.doesNotThrow(() => undoSeasonRollover(mem({ bt_season_backup: '{bad' })));
});

console.log(`\n${n} tests passed`);
