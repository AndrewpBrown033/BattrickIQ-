/**
 * When should the Transfer Watch bot look at an auction?
 *
 * It used to check EVERY armed auction every minute for as long as the page was open. An auction can run for
 * days, and nothing useful can happen on it until the very end, so that was a lot of pointless traffic to Battrick.
 *
 * Now an armed auction is only checked in its LAST 3 MINUTES (and once more after it ends, to confirm the result).
 * Before that the page does no network work for it at all; it just counts down locally.
 *
 *  - the deadline is Battrick Time (GMT), read with utils/auctionDeadline;
 *  - inside the window a check is due about every 50 seconds, so a 3-minute window gives checks at roughly
 *    3:00, 2:10, 1:20 and 0:30 left, plus one just after the end to confirm the result;
 *  - if the deadline is not known yet, look occasionally until it is (it is normally learned when the player is
 *    added, or from the first check);
 *  - a check updates the stored deadline, so an auction that gets extended simply drops back to "too early".
 *
 * Manual actions (Check now, arming the bot, adding a player, the Jarvis check) are not governed by this.
 * They are things the manager asks for, so they always run.
 *
 * Pure: the clock is passed in, so it can be tested.
 */
import { parseDeadlineGmtMs } from './auctionDeadline';

/** Only check an auction when it has this long (or less) left. */
export const CHECK_WINDOW_MS = 3 * 60_000;
/** Never check the same auction more often than this (about every 50 seconds inside the window). */
export const MIN_GAP_MS = 50_000;
/** Deadline unknown: look again at most this often until we learn it. */
export const DISCOVERY_GAP_MS = 10 * 60_000;
/**
 * After the deadline: confirm the result, then (only if the page still says "listed", e.g. clocks differ a little or
 * Battrick is slow to close it) look again every 2 minutes, for at most 6 minutes in all.
 */
export const POST_END_GAP_MS = 2 * 60_000;
export const POST_END_GRACE_MS = 6 * 60_000;

export type PollReason = 'window' | 'too_early' | 'ended_final' | 'ended' | 'no_deadline' | 'recent' | 'not_armed' | 'sold';

export interface PollableEntry {
  lastDeadline?: string;
  lastBotCheckAt?: string;
  status?: string;
  botEnabled?: boolean;
  maxBid?: number;
}

export interface PollDecision {
  /** Go and fetch the auction now. */
  due: boolean;
  reason: PollReason;
  /** Milliseconds until the auction ends (negative once it has), when the deadline is known. */
  msLeft?: number;
  /** Milliseconds until checking starts, when it is too early. */
  msUntilWindow?: number;
}

export interface PollOptions {
  windowMs?: number;
  minGapMs?: number;
  discoveryGapMs?: number;
  graceMs?: number;
  postEndGapMs?: number;
}

export function decideWatchPoll(entry: PollableEntry, nowMs: number, opts: PollOptions = {}): PollDecision {
  const windowMs = opts.windowMs ?? CHECK_WINDOW_MS;
  const minGapMs = opts.minGapMs ?? MIN_GAP_MS;
  const discoveryGapMs = opts.discoveryGapMs ?? DISCOVERY_GAP_MS;
  const graceMs = opts.graceMs ?? POST_END_GRACE_MS;
  const postEndGapMs = opts.postEndGapMs ?? POST_END_GAP_MS;

  if (!entry.botEnabled || !entry.maxBid) return { due: false, reason: 'not_armed' };
  if (entry.status === 'sold') return { due: false, reason: 'sold' };

  const lastCheck = entry.lastBotCheckAt ? Date.parse(entry.lastBotCheckAt) : NaN;
  const sinceLast = Number.isFinite(lastCheck) ? nowMs - lastCheck : Infinity;

  const endMs = parseDeadlineGmtMs(entry.lastDeadline);
  if (endMs == null) {
    // Deadline unknown: we cannot tell when "late" is, so look now and then until it is learned.
    return sinceLast >= discoveryGapMs ? { due: true, reason: 'no_deadline' } : { due: false, reason: 'recent' };
  }

  const msLeft = endMs - nowMs;

  if (msLeft <= 0) {
    // Over. Confirm the result (won / lost / sold), for a short while only.
    if (-msLeft > graceMs) return { due: false, reason: 'ended', msLeft };
    const checkedSinceEnd = Number.isFinite(lastCheck) && lastCheck >= endMs + 1000;
    // a check after the end that recorded the result is the last one needed
    if (checkedSinceEnd && entry.status === 'sold') return { due: false, reason: 'ended', msLeft };
    // first look after the end as soon as the usual gap allows; any further looks are sparse
    const gap = checkedSinceEnd ? postEndGapMs : minGapMs;
    return sinceLast >= gap ? { due: true, reason: 'ended_final', msLeft } : { due: false, reason: 'recent', msLeft };
  }

  if (msLeft > windowMs) return { due: false, reason: 'too_early', msLeft, msUntilWindow: msLeft - windowMs };

  return sinceLast >= minGapMs ? { due: true, reason: 'window', msLeft } : { due: false, reason: 'recent', msLeft };
}

const fmt = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
};

/** A short line for the watch card, e.g. "Next check in 3h 12m (last 3 min of the auction)". */
export function describeWatchPoll(d: PollDecision, windowMs: number = CHECK_WINDOW_MS): string {
  const mins = Math.round(windowMs / 60_000);
  switch (d.reason) {
    case 'too_early':
      return `No checks until the last ${mins} min · starts in ${fmt(d.msUntilWindow ?? 0)}`;
    case 'window':
      return `Checking now: last ${mins} min of the auction`;
    case 'recent':
      return d.msLeft !== undefined && d.msLeft > 0 ? `Checked just now · last ${mins} min of the auction` : 'Checked just now';
    case 'ended_final':
      return 'Auction ended · confirming the result';
    case 'no_deadline':
      return 'Deadline not known yet · looking occasionally';
    default:
      return '';
  }
}
