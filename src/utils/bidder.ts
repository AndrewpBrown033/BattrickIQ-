/**
 * The high bidder on an auction, and whether that is me.
 *
 * Battrick prints "Current Bid: £96,000 by Wombles CCC Wages for this player during his minimum contract ...": the
 * team name runs straight into the next sentence with no separator, so the old parser saved "Wombles CCC Wages for this
 * player during his minim" as the bidder. And "am I the high bidder?" used a loose "contains" test, so a bidder called
 * "HairyBeanBags 2" counted as me (the bot then sat still while losing the auction), and so did a bidder that was only
 * a piece of my club's name.
 */
import { teamNameMatch } from './teamNameMatch';

const NEXT_LABEL = /\s+(?:wages?\b|deadline\b|asking\b|current\b|age\b|bid\b|min(?:imum)?\b|you\b|place\b)[\s\S]*$/i;

/** The team name only: cut at the sentence that follows it. */
export function cleanBidderName(raw: string | undefined | null): string {
  return String(raw ?? '')
    .replace(NEXT_LABEL, '')
    .replace(/[\s.,:;-]+$/, '')
    .trim();
}

/** Is this bidder my own club? Exact name only (after cleaning): look-alikes and fragments are NOT me. */
export function isMyTeamBidder(bidder: string | undefined | null, myTeamName: string | undefined | null): boolean {
  const mine = String(myTeamName ?? '').trim();
  const theirs = cleanBidderName(bidder);
  if (!mine || !theirs) return false;
  return teamNameMatch(theirs, mine) === 'exact';
}
