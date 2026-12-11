/** Run: npm run test:bidder  - who the high bidder is, and whether the bot keeps bidding. */
import assert from 'node:assert/strict';
import { cleanBidderName, isMyTeamBidder } from '../src/utils/bidder';
import { parseTransferPanelFromHtml, planBotBid } from '../src/utils/bidBot';
import { parseWageFromText } from '../src/utils/wageParse';

let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('  ok  ' + name); }

// the strings from a real watch list (what the old parser saved as the bidder)
const REAL = [
  ['Wombles CCC Wages for this player during his minim', 'Wombles CCC'],
  ['Castries Calypso Wages for this player during his', 'Castries Calypso'],
  ['YNWA CC 2nd XI Wages for this player during his mi', 'YNWA CC 2nd XI'],
  ['HairyBeanBags Wages for this player during his min', 'HairyBeanBags'],
];
test('the bidder name is cut off before the sentence that follows it (real saved values)', () => {
  for (const [raw, want] of REAL) assert.equal(cleanBidderName(raw), want, raw);
});
test('clean names and odd input are left alone', () => {
  assert.equal(cleanBidderName('Wombles CCC'), 'Wombles CCC');
  assert.equal(cleanBidderName("St. John's XI"), "St. John's XI");
  assert.equal(cleanBidderName('Bidders United Deadline: 07/12/2026 18:27'), 'Bidders United');
  assert.equal(cleanBidderName(undefined), '');
  assert.equal(cleanBidderName(''), '');
});

test('I am the high bidder only when the name is exactly mine', () => {
  assert.equal(isMyTeamBidder('HairyBeanBags', 'HairyBeanBags'), true);
  assert.equal(isMyTeamBidder('hairybeanbags', 'HairyBeanBags'), true, 'case does not matter');
  assert.equal(isMyTeamBidder('HairyBeanBags Wages for this player during his min', 'HairyBeanBags'), true, 'old saved junk still resolves to me');
});
test('a look-alike or a fragment of my name is NOT me (the old "contains" test said it was)', () => {
  assert.equal(isMyTeamBidder('HairyBeanBags 2', 'HairyBeanBags'), false);
  assert.equal(isMyTeamBidder('Not HairyBeanBags', 'HairyBeanBags'), false);
  assert.equal(isMyTeamBidder('Hairy', 'HairyBeanBags'), false, 'a fragment of my name');
  assert.equal(isMyTeamBidder('Bags', 'HairyBeanBags'), false);
  assert.equal(isMyTeamBidder('Wombles CCC', 'HairyBeanBags'), false);
});
test('unknown bidder or unknown me: never "me"', () => {
  assert.equal(isMyTeamBidder('', 'HairyBeanBags'), false);
  assert.equal(isMyTeamBidder('Wombles CCC', ''), false);
  assert.equal(isMyTeamBidder(undefined, undefined), false);
});

const page = (bidder: string) => `<html><head><title>Battrick - Nathaniel Thomson » x</title></head><body><h2>Nathaniel Thomson (5756780)</h2>
<p>Age: 26</p><p>Wage: £15,518</p><p>Batting: wonderful</p>
<p>Asking Price: £0</p><p>Current Bid: £96,000 by ${bidder} Wages for this player during his minimum contract of 6 weeks will be at least £15,518</p>
<p>Deadline: 07/12/2026 18:27</p><form name="makeBid"><input name="bidValue" value="98000"></form></body></html>`;
const armed: any = { playerId: '5756780', name: 'Nathaniel Thomson', botEnabled: true, maxBid: 503640, status: 'listed', lastCost: 96000, addedAt: '', reason: '' };

test('the real page text: bidder, wage and minimum-contract wage are all read cleanly', () => {
  const p = parseTransferPanelFromHtml(page('Wombles CCC'));
  assert.equal(p.bidderTeam, 'Wombles CCC');
  assert.equal(p.wage, 15518);
  assert.equal(p.wagesMinContract, 15518);
  assert.equal(p.currentBid, 96000);
});
test('the minimum-contract wage is never a number of weeks (it was saved as 6)', () => {
  for (const t of [
    'Wages for this player during his minimum 6 weeks: £15,518',
    'Wages for this player during his minimum of 6 weeks at £15,518 per week',
    'Wages for this player during his minimum contract of 6 weeks will be at least £15,518',
  ]) assert.equal(parseWageFromText(t).minContractWage, 15518, t);
  assert.equal(parseWageFromText('Wages for this player during his minimum 6 weeks').minContractWage, undefined, 'weeks alone are not money');
  assert.equal(parseWageFromText('Your bid must be at least £51,000. Age: 24').minContractWage, undefined, 'the minimum BID is not a wage');
});

test('BOT: when another club is the high bidder it keeps bidding', () => {
  const plan = planBotBid(armed, parseTransferPanelFromHtml(page('Wombles CCC')), { myTeamName: 'HairyBeanBags' });
  assert.equal(plan.action, 'bid_placed');
  assert.equal(plan.nextBid, 98000);
});
test('BOT: when I am the high bidder it sits still', () => {
  const plan = planBotBid(armed, parseTransferPanelFromHtml(page('HairyBeanBags')), { myTeamName: 'HairyBeanBags' });
  assert.equal(plan.action, 'already_leading');
});
test('BOT: outbid by "HairyBeanBags 2" (a different club) it still bids; the old test thought it was winning', () => {
  const plan = planBotBid(armed, parseTransferPanelFromHtml(page('HairyBeanBags 2')), { myTeamName: 'HairyBeanBags' });
  assert.equal(plan.action, 'bid_placed');
});
test('BOT: still stops at the max', () => {
  const plan = planBotBid({ ...armed, maxBid: 97000 }, parseTransferPanelFromHtml(page('Wombles CCC')), { myTeamName: 'HairyBeanBags' });
  assert.equal(plan.action, 'outbid_over_max');
});

console.log(`\n${n} tests passed`);
