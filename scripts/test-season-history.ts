/** Run: npm run test:seasonhistory  - history.ts and the player-history stamping follow the season tracker. */
import assert from 'node:assert/strict';

const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };

let n = 0;
async function test(name: string, fn: () => void | Promise<void>) { await fn(); n++; console.log('  ok  ' + name); }

(async () => {
  const { getBattrickDateForString, getCurrentBattrickDate, mergePlayerAndTrackHistory } = await import('../src/utils/history');
  const { weekIndexOfMs, saveSeasonState } = await import('../src/utils/season');
  const D = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12);

  await test('dates map to seasons of 14 weeks (calendar guess), not 16', () => {
    assert.deepEqual(getBattrickDateForString('27/07/2026'), { season: 69, week: 1 });
    assert.deepEqual(getBattrickDateForString('01/11/2026'), { season: 69, week: 14 });
    assert.deepEqual(getBattrickDateForString('02/11/2026'), { season: 70, week: 1 });
  });
  await test('once the season is pinned down by data, dates follow it (a 16-week season 70 starting 2 Nov)', () => {
    saveSeasonState({ season: 70, startWeekIndex: weekIndexOfMs(D(2026, 11, 2)), weeks: 16, source: 'finances', updatedAt: '' });
    assert.deepEqual(getBattrickDateForString('02/11/2026'), { season: 70, week: 1 });
    assert.deepEqual(getBattrickDateForString('15/02/2027'), { season: 70, week: 16 });
    assert.deepEqual(getBattrickDateForString('22/02/2027'), { season: 71, week: 1 });
    assert.deepEqual(getBattrickDateForString('01/11/2026'), { season: 69, week: 16 });
  });
  await test('the current season/week comes from the tracker', () => {
    const now = getCurrentBattrickDate();
    assert.ok(now.season >= 69 && now.week >= 1 && now.week <= 18);
  });
  await test('new player history entries are stamped with the CURRENT season/week, not the old hard-coded 65/10', () => {
    const base: any = { id: '1', name: 'A', age: 20, btRating: 5000, wage: 1500, form: 5, fitness: 8, skills: { batting: 5, bowling: 1, keeping: 1, stamina: 5, concentration: 4, consistency: 4, fielding: 3, leadership: 3, experience: 3 }, nets: {}, history: [{ season: 60, week: 1, btRating: 4000, wage: 1000, form: 5, fitness: 8, skills: { batting: 4, bowling: 1, keeping: 1, stamina: 5, concentration: 4, consistency: 4, fielding: 3, leadership: 3, experience: 3 } }] };
    const next = { ...base, skills: { ...base.skills, batting: 6 }, btRating: 5600 };
    const merged = mergePlayerAndTrackHistory(base, next);
    const last = merged.history![merged.history!.length - 1];
    const now = getCurrentBattrickDate();
    assert.equal(last.season, now.season);
    assert.equal(last.week, now.week);
    assert.ok(!(last.season === 65 && last.week === 10), 'must not be the hard-coded default');
  });
  console.log(`\n${n} tests passed`);
})();
