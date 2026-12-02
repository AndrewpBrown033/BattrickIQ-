/**
 * Run: npm run test:fixtureids
 * Team numbers (ids) shown on the fixtures page. The page-level cases need jsdom and are skipped with a note if it
 * is not installed (npm i -D jsdom).
 */
import assert from 'node:assert/strict';

let n = 0;
async function test(name: string, fn: () => void | Promise<void>) { await fn(); n++; console.log('  ok  ' + name); }

(async () => {
  let JSDOM: any = null;
  try { const mod = 'jsdom'; JSDOM = (await import(mod)).JSDOM; } catch { /* optional */ }
  const mem: Record<string, string> = {};
  const g: any = globalThis;
  if (JSDOM) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
    for (const k of ['window', 'document', 'navigator', 'DOMParser', 'HTMLElement', 'Node', 'Event', 'CustomEvent']) {
      try { Object.defineProperty(g, k, { value: (dom.window as any)[k], configurable: true, writable: true }); } catch {}
    }
  }
  Object.defineProperty(g, 'localStorage', { value: { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } }, configurable: true, writable: true });
  const reset = (init: Record<string, any> = {}) => { for (const k of Object.keys(mem)) delete mem[k]; for (const [k, v] of Object.entries(init)) mem[k] = typeof v === 'string' ? v : JSON.stringify(v); };

  const { getKnownTeamIdByName, parseBattrickPage } = await import('../src/parser');

  // ---- name -> number lookup (no DOM needed) ----
  await test('a short name does not pick up a longer team\'s number', () => {
    reset({ bt_team_name: 'HairyBeanBags', bt_team_id: '5250', bt_league_fc: { teams: [{ teamName: 'Stevenage CC', teamId: '888' }] } });
    assert.equal(getKnownTeamIdByName('Steve'), null);
    assert.equal(getKnownTeamIdByName('Stevenage CC'), '888');
  });
  await test('an opponent whose name contains my club\'s name does NOT get my number', () => {
    reset({ bt_team_name: 'HairyBeanBags', bt_team_id: '5250', bt_league_fc: { teams: [{ teamName: 'HairyBeanBags 2', teamId: '999' }] } });
    assert.equal(getKnownTeamIdByName('HairyBeanBags'), '5250');
    assert.equal(getKnownTeamIdByName('HairyBeanBags 2'), '999');
    reset({ bt_team_name: 'HairyBeanBags', bt_team_id: '5250' });
    assert.equal(getKnownTeamIdByName('HairyBeanBags 2'), null, 'unknown opponent: blank, never my number');
  });
  await test('one name belonging to two different teams is unknown, not a guess', () => {
    reset({ bt_league_fc: { teams: [{ teamName: 'Bushrangers', teamId: '108' }] }, bt_league_od: { teams: [{ teamName: 'Bushrangers', teamId: '4242' }] } });
    assert.equal(getKnownTeamIdByName('Bushrangers'), null);
  });
  await test('the built-in opponent registry (someone else\'s league) is demo-only', () => {
    reset({ bt_team_name: 'Mine', bt_team_id: '1' });
    assert.equal(getKnownTeamIdByName('Sandshoe Crushers'), null, 'its 32194 is a truncated match id, not a team number');
    reset({ bt_is_demo: 'true' });
    assert.ok(getKnownTeamIdByName('Bluejays'), 'demo club still works');
  });
  await test('exact names are found in saved fixtures; a unique distinctive loose match is allowed', () => {
    reset({ bt_fixtures: [{ homeTeam: 'Nunawading Noobs', homeTeamId: '5950', awayTeam: 'X', awayTeamId: '1', opponent: 'X' }] });
    assert.equal(getKnownTeamIdByName('Nunawading Noobs'), '5950');
    assert.equal(getKnownTeamIdByName('Nunawading Noobs XI'), '5950', 'single distinctive loose match');
  });

  if (!JSDOM) { console.log('  --  page-level fixture tests skipped (install jsdom to run them: npm i -D jsdom)'); console.log(`\n${n} tests passed`); process.exit(0); }

  // ---- fixtures page ----
  const li = (cls: string, matchId: number, date: string, title: string, links: [string, string][] = [], result = '') =>
    `<li data-class="${cls}">\n<span class="altcol">${date}</span>\n<a href="matchinfo.asp?matchID=${matchId}">${title}</a>\n${links.map(([id, name]) => `<a href="team.asp?teamID=${id}">${name}</a>`).join('\n')}\n${result ? `<span class="won">${result}</span>` : ''}\n</li>\n`;
  const page = (rows: string) => `<html><body><div id="pagetitle"><a href="office.asp?teamID=5250">HairyBeanBags</a></div><h2 id="upcomingmatches">Upcoming matches</h2><ul class="fixtures">\n${rows}</ul></body></html>`;
  const fixturesOf = (html: string) => (parseBattrickPage(html, 'fixtures') as any).fixtures as any[];
  const own = { bt_team_name: 'HairyBeanBags', bt_team_id: '5250' };

  await test('home game with two links: opponent is the away team', () => {
    reset(own);
    const [f] = fixturesOf(page(li('FC', 900001, '10/11/2026 10:00', 'HairyBeanBags v Rival Club', [['5250', 'HairyBeanBags'], ['777', 'Rival Club']])));
    assert.equal(f.venue, 'Home'); assert.equal(f.opponentTeamId, '777'); assert.equal(f.homeTeamId, '5250'); assert.equal(f.awayTeamId, '777');
  });
  await test('AWAY game with two links: opponent is the HOME team (never my own number)', () => {
    reset(own);
    const [f] = fixturesOf(page(li('FC', 900002, '17/11/2026 10:00', 'Rival Club v HairyBeanBags', [['777', 'Rival Club'], ['5250', 'HairyBeanBags']])));
    assert.equal(f.venue, 'Away'); assert.equal(f.opponent, 'Rival Club'); assert.equal(f.opponentTeamId, '777'); assert.notEqual(f.opponentTeamId, '5250');
  });
  await test('away game, only the opponent has a link', () => {
    reset(own);
    const [f] = fixturesOf(page(li('OD', 900003, '24/11/2026 10:00', 'Rival Club v HairyBeanBags', [['777', 'Rival Club']])));
    assert.equal(f.venue, 'Away'); assert.equal(f.opponentTeamId, '777'); assert.equal(f.homeTeamId, '777');
  });
  await test('away game with NO links: ids come only from sure lookups, and are never my own number for the opponent', () => {
    reset({ ...own, bt_league_fc: { teams: [{ teamName: 'Rival Club', teamId: '777' }] } });
    const [f] = fixturesOf(page(li('FC', 900004, '01/12/2026 10:00', 'Rival Club v HairyBeanBags')));
    assert.equal(f.venue, 'Away'); assert.equal(f.opponentTeamId, '777'); assert.equal(f.awayTeamId, '5250');
  });
  await test('opponent "HairyBeanBags 2" is not mistaken for me', () => {
    reset({ ...own, bt_league_fc: { teams: [{ teamName: 'HairyBeanBags 2', teamId: '999' }] } });
    const [f] = fixturesOf(page(li('FC', 900005, '08/12/2026 10:00', 'HairyBeanBags 2 v HairyBeanBags')));
    assert.equal(f.venue, 'Away'); assert.equal(f.opponent, 'HairyBeanBags 2'); assert.equal(f.opponentTeamId, '999');
  });
  await test('a short opponent name ("Steve") is not matched to "Stevenage CC"; the number stays blank', () => {
    reset({ ...own, bt_league_fc: { teams: [{ teamName: 'Stevenage CC', teamId: '888' }] } });
    const [f] = fixturesOf(page(li('FC', 900006, '15/12/2026 10:00', 'HairyBeanBags v Steve')));
    assert.equal(f.opponent, 'Steve'); assert.notEqual(f.opponentTeamId, '888'); assert.equal(f.opponentTeamId, undefined);
  });
  await test('no own team id saved: no invented default (the old hard-coded 5250)', () => {
    reset({ bt_team_name: 'Some Other Club' });
    const [f] = fixturesOf(page(li('FC', 900007, '22/12/2026 10:00', 'Some Other Club v Rival Club', [['111', 'Some Other Club'], ['777', 'Rival Club']])));
    assert.notEqual(f.homeTeamId, '5250'); assert.notEqual(f.opponentTeamId, '5250');
    assert.equal(f.opponentTeamId, '777');
  });

  // ---- club identity: the saved identity wins over guesses, and is repaired from certain evidence ----
  const noTitle = (rows: string) => `<html><body><h2 id="upcomingmatches">Upcoming matches</h2><ul class="fixtures">\n${rows}</ul></body></html>`;

  await test('a single-fixture page does not make the opponent "me" (the old guess overwrote the saved club name)', () => {
    reset(own);
    const [f] = fixturesOf(noTitle(li('FC', 900010, '10/11/2026 10:00', 'Rival Club v HairyBeanBags', [['777', 'Rival Club']])));
    assert.equal(mem.bt_team_name, 'HairyBeanBags', 'saved club name must not be replaced by a guess');
    assert.equal(f.venue, 'Away'); assert.equal(f.opponentTeamId, '777');
  });
  await test('a wrong saved club name is repaired from the page title (same team number)', () => {
    reset({ bt_team_name: 'Rival Club', bt_team_id: '5250' }); // corrupted earlier
    const [f] = fixturesOf(page(li('FC', 900011, '10/11/2026 10:00', 'Rival Club v HairyBeanBags', [['777', 'Rival Club'], ['5250', 'HairyBeanBags']])));
    assert.equal(mem.bt_team_name, 'HairyBeanBags');
    assert.equal(f.venue, 'Away'); assert.equal(f.opponentTeamId, '777');
  });
  await test('a wrong saved club name is repaired from a team link that carries my own number', () => {
    reset({ bt_team_name: 'Rival Club', bt_team_id: '5250' });
    const [f] = fixturesOf(noTitle(li('FC', 900012, '10/11/2026 10:00', 'Rival Club v HairyBeanBags', [['777', 'Rival Club'], ['5250', 'HairyBeanBags']])));
    assert.equal(mem.bt_team_name, 'HairyBeanBags');
    assert.equal(f.venue, 'Away'); assert.equal(f.opponentTeamId, '777');
  });
  await test('another club\'s page (different team number AND name) never replaces my identity', () => {
    reset(own);
    const otherClubPage = `<html><body><div id="pagetitle"><a href="office.asp?teamID=777">Rival Club</a></div><h2 id="upcomingmatches">Upcoming</h2><ul class="fixtures">\n${li('FC', 900013, '10/11/2026 10:00', 'Rival Club v Somebody', [['777', 'Rival Club'], ['321', 'Somebody']])}</ul></body></html>`;
    parseBattrickPage(otherClubPage, 'fixtures');
    assert.equal(mem.bt_team_id, '5250'); assert.equal(mem.bt_team_name, 'HairyBeanBags');
  });
  await test('first ever sync: the page title sets the club name and number', () => {
    reset({});
    fixturesOf(page(li('FC', 900014, '10/11/2026 10:00', 'HairyBeanBags v Rival Club', [['5250', 'HairyBeanBags'], ['777', 'Rival Club']])));
    assert.equal(mem.bt_team_id, '5250'); assert.equal(mem.bt_team_name, 'HairyBeanBags');
  });
  await test('same club name but a wrong saved number is corrected from the page title', () => {
    reset({ bt_team_name: 'HairyBeanBags', bt_team_id: '4242' });
    fixturesOf(page(li('FC', 900015, '10/11/2026 10:00', 'HairyBeanBags v Rival Club', [['5250', 'HairyBeanBags'], ['777', 'Rival Club']])));
    assert.equal(mem.bt_team_id, '5250');
  });

  console.log(`\n${n} tests passed`);
  process.exit(0);
})();
