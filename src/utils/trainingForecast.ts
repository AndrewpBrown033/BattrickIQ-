/**
 * Training forecasts that know players get a year older when the season changes.
 *
 * estimateWeeksToNextLevel(level, age, ...) assumes the player stays the same age for the whole wait. Near the
 * end of a season that is wrong: on the first day of the next season he is a year older and every net is
 * slower (primary skills slow with age; the secondary skills Concentration/Consistency speed up with it).
 * Progress made before the season change counts, so this carries the fraction already earned across the boundary
 * and finishes it at the new age.
 *
 * `weeksAt(age)` is "weeks per level at this age" for whatever skill is being trained, so every skill type
 * (primary, stamina, fielding, secondary) goes through the same code.
 */

import { DEFAULT_SEASON_WEEKS } from './season';

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Weeks to ONE level when the season ends `weeksLeft` weeks from now and the player ages by a year then (and again
 * at every further season end if the wait is longer than a season).
 */
export function weeksAcrossSeasonEnd(
  weeksAt: (age: number) => number,
  age: number,
  weeksLeft?: number | null,
  seasonWeeks = DEFAULT_SEASON_WEEKS
): number {
  const w0 = weeksAt(age);
  if (!Number.isFinite(w0) || w0 <= 0) return w0;
  if (weeksLeft == null || !Number.isFinite(weeksLeft) || weeksLeft < 0 || w0 <= weeksLeft) return w0;

  let need = 1; // share of the level still to earn
  let t = 0;
  let a = age;
  let left = weeksLeft;
  for (let guard = 0; guard < 20; guard++) {
    const w = weeksAt(a);
    if (!Number.isFinite(w) || w <= 0) return round1(w0); // nothing training at the new age: keep the old estimate
    const finish = need * w;
    if (finish <= left + 1e-9) return round1(t + finish);
    need -= left / w; // progress made before the season turns over
    t += left;
    a += 1;
    left = seasonWeeks;
  }
  return round1(t);
}

export interface PopProjection {
  /** Weeks from now at which this level arrives. */
  atWeek: number;
  /** The level reached. */
  level: number;
  /** His age when it arrives (goes up each time a season boundary is crossed). */
  age: number;
}

/**
 * Level-ups in order, until `horizonWeeks` or `maxPops`, with the age step applied at every season boundary.
 * `weeksAtLevel(level, age)` = weeks for the NEXT level from that level at that age.
 */
export function projectPops(opts: {
  level: number;
  age: number;
  weeksLeftInSeason: number;
  seasonWeeks: number;
  weeksAtLevel: (level: number, age: number) => number;
  horizonWeeks?: number;
  maxPops?: number;
}): PopProjection[] {
  const horizon = opts.horizonWeeks ?? 60;
  const maxPops = opts.maxPops ?? 12;
  const out: PopProjection[] = [];
  let level = opts.level;
  let age = opts.age;
  let left = Math.max(0, opts.weeksLeftInSeason);
  let t = 0;
  let guard = 0;

  while (out.length < maxPops && t < horizon && guard++ < 500) {
    let need = 1; // fraction of a level still to earn
    let popped = false;
    while (need > 1e-9 && guard++ < 500) {
      const w = opts.weeksAtLevel(level, age);
      if (!Number.isFinite(w) || w <= 0) return out; // maxed out, or nothing training
      const timeToFinish = need * w;
      if (timeToFinish <= left + 1e-9) {
        t += timeToFinish;
        left -= timeToFinish;
        need = 0;
        popped = true;
      } else {
        need -= left / w; // progress made before the season turns over
        t += left;
        age += 1;
        left = opts.seasonWeeks;
        if (t >= horizon) return out;
      }
    }
    if (!popped) break;
    level += 1;
    out.push({ atWeek: round1(t), level, age });
  }
  return out.filter((p) => p.atWeek <= horizon);
}

/**
 * The level (with a fractional part for progress toward the next one) reached after `weeks` weeks of training,
 * with the age step applied at every season boundary crossed. `weeksAtLevel(level, age)` as in projectPops;
 * 0 / Infinity means maxed out or no net, so the level stops there.
 */
export function levelAfterWeeks(opts: {
  level: number;
  age: number;
  weeks: number;
  weeksLeftInSeason: number;
  seasonWeeks: number;
  weeksAtLevel: (level: number, age: number) => number;
}): number {
  let level = Math.floor(opts.level);
  let age = opts.age;
  let budget = Math.max(0, opts.weeks);
  let left = Math.max(0, opts.weeksLeftInSeason);
  let need = 1;
  for (let guard = 0; guard < 500 && budget > 1e-9; guard++) {
    const w = opts.weeksAtLevel(level, age);
    if (!Number.isFinite(w) || w <= 0) return level + (need < 1 ? 1 - need : 0); // maxed or no net: keep progress earned so far
    const chunk = Math.min(budget, left, need * w);
    need -= chunk / w;
    budget -= chunk;
    left -= chunk;
    if (need <= 1e-9) {
      level += 1;
      need = 1;
    }
    if (left <= 1e-9) {
      age += 1;
      left = opts.seasonWeeks;
    }
  }
  return level + (need < 1 ? 1 - need : 0);
}
