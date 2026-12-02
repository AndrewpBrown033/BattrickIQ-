/** Run: npm run test:teamnames */
import assert from 'node:assert/strict';
import { normalizeTeamName, teamNameMatch, userSideOfFixture } from '../src/utils/teamNameMatch';

let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('  ok  ' + name); }

test('names are compared ignoring case, punctuation, brackets and spacing', () => {
  assert.equal(normalizeTeamName("  Steve's  XI (bot) "), 'steve s xi');
  assert.equal(teamNameMatch('HairyBeanBags', 'hairybeanbags'), 'exact');
  assert.equal(teamNameMatch('Beyond the Moon  Enjoy', 'beyond the moon enjoy (bot)'), 'exact');
  assert.equal(teamNameMatch('Kangaroo All-Stars', 'Kangaroo All Stars'), 'exact');
  assert.equal(teamNameMatch('Zürich CC', 'Zurich CC'), 'exact');
});
test('a short name does NOT match a longer name that merely contains it (the old bug)', () => {
  assert.equal(teamNameMatch('Steve', 'Stevenage CC'), null);
  assert.equal(teamNameMatch('Steve', "Steve's Army"), null);
  assert.equal(teamNameMatch('Bay', 'Bayside Blasters'), null);
  assert.equal(teamNameMatch('Moon', 'Beyond the Moon Enjoy'), null);
  assert.equal(teamNameMatch('Tigers', 'Tigers United'), null, 'one short word is not distinctive');
});
test('a distinctive subset is a loose match (callers must require it to be unique)', () => {
  assert.equal(teamNameMatch('Atlanta Braves', 'Atlanta Braves CC'), 'loose');
  assert.equal(teamNameMatch('Nunawading Noobs', 'Nunawading Noobs XI'), 'loose');
  assert.equal(teamNameMatch('Nunawading', 'Nunawading Noobs'), 'loose', 'one long word is distinctive');
  assert.equal(teamNameMatch('Atlanta Braves', 'Atlanta Hawks'), null);
});
test('empty / missing names never match', () => {
  assert.equal(teamNameMatch('', 'X Y'), null);
  assert.equal(teamNameMatch(undefined, undefined), null);
});

test('which side is mine: ids first', () => {
  assert.equal(userSideOfFixture({ homeTeamId: '5250', awayTeamId: '777', ownTeamId: '5250' }), 'home');
  assert.equal(userSideOfFixture({ homeTeamId: '777', awayTeamId: '5250', ownTeamId: '5250', homeTeam: 'HairyBeanBags', awayTeam: 'Other', userName: 'HairyBeanBags' }), 'away', 'ids beat names');
});
test('which side is mine: exact name, and a look-alike opponent is not me', () => {
  assert.equal(userSideOfFixture({ homeTeam: 'Rivals', awayTeam: 'HairyBeanBags', userName: 'HairyBeanBags' }), 'away');
  assert.equal(userSideOfFixture({ homeTeam: 'HairyBeanBags 2', awayTeam: 'HairyBeanBags', userName: 'HairyBeanBags' }), 'away', 'exact beats the look-alike');
  assert.equal(userSideOfFixture({ homeTeam: 'HairyBeanBags 2', awayTeam: 'Rivals', userName: 'HairyBeanBags' }), 'home', 'only a loose match and nothing else: still home');
});
test('which side is mine: unknown stays unknown (no guessing)', () => {
  assert.equal(userSideOfFixture({ homeTeam: 'A', awayTeam: 'B', userName: '' }), null);
  assert.equal(userSideOfFixture({ homeTeam: 'Alpha', awayTeam: 'Beta', userName: 'Gamma' }), null);
  assert.equal(userSideOfFixture({ homeTeam: 'Steve', awayTeam: 'Beta', userName: 'Stevenage CC' }), null);
});

console.log(`\n${n} tests passed`);
