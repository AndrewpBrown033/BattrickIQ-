/**
 * Battrick seasons.
 *
 * Until now the season was a calendar guess: "Season 69 week 1 = 27 Jul 2026, 16 weeks per season", so it could
 * never notice a real season change and was wrong as soon as a season was not exactly 16 weeks. A season is
 * about 14 weeks. This module keeps a small persisted state instead and corrects it from what Battrick tells us:
 *
 *  - the finances page says which season it is summarising ("Season 70" and/or "showing transactions from <date>"),
 *    and that date is the start of the season, which also teaches us the real season length;
 *  - when the whole squad's ages go up by one, a new season has started (players age at the season change);
 *  - failing both, the calendar (14 weeks) rolls the number forward, and the manager can correct it by hand.
 *
 * Pure functions (storage and the clock are injected) so it can be tested without a browser.
 */

export const DEFAULT_SEASON_WEEKS = 14;
export const MIN_SEASON_WEEKS = 12;
export const MAX_SEASON_WEEKS = 18;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** Monday 27 July 2026 (UTC) was Season 69, week 1. Only used as the origin for week numbers. */
const ANCHOR_MS = Date.UTC(2026, 6, 27);
const ANCHOR_SEASON = 69;

export const SEASON_STATE_KEY = 'bt_season_state';

export type SeasonSource = 'calendar' | 'finances' | 'ages' | 'manual';

export interface SeasonState {
  season: number;
  /** Absolute week index (weeks since the anchor) on which this season's week 1 started. */
  startWeekIndex: number;
  /** Length of a season in weeks. Learned from consecutive season starts when we see them. */
  weeks: number;
  source: SeasonSource;
  updatedAt: string;
}

export interface SeasonPosition {
  season: number;
  week: number; // 1-based
  weeks: number; // season length
  /** Weeks (fractional) until the next season starts, i.e. until players age by a year. */
  weeksLeft: number;
  startWeekIndex: number;
  startMs: number;
  source: SeasonSource;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const defaultStorage = (): StorageLike | undefined => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
};

/** Absolute week index of an instant (weeks since the anchor, can be negative). */
export function weekIndexOfMs(ms: number): number {
  return Math.floor((ms - ANCHOR_MS) / WEEK_MS);
}
export const weekStartMs = (weekIndex: number): number => ANCHOR_MS + weekIndex * WEEK_MS;

export function calendarState(nowMs: number, weeks = DEFAULT_SEASON_WEEKS): SeasonState {
  const idx = weekIndexOfMs(nowMs);
  const n = Math.floor(idx / weeks);
  return {
    season: ANCHOR_SEASON + n,
    startWeekIndex: n * weeks,
    weeks,
    source: 'calendar',
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function loadSeasonState(storage: StorageLike | undefined = defaultStorage()): SeasonState | null {
  try {
    const raw = storage?.getItem(SEASON_STATE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s && Number.isFinite(s.season) && Number.isFinite(s.startWeekIndex) && Number.isFinite(s.weeks)) {
      return { ...s, weeks: Math.min(MAX_SEASON_WEEKS, Math.max(MIN_SEASON_WEEKS, s.weeks)) } as SeasonState;
    }
  } catch {
    /* fall through */
  }
  return null;
}

export function saveSeasonState(state: SeasonState, storage: StorageLike | undefined = defaultStorage()): void {
  try {
    storage?.setItem(SEASON_STATE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

/** Where we are right now. If the saved season has run past its length with no new data, the calendar rolls on. */
export function seasonPosition(state: SeasonState | null, nowMs: number): SeasonPosition {
  const s = state ?? calendarState(nowMs);
  const nowWeeks = (nowMs - ANCHOR_MS) / WEEK_MS; // fractional absolute weeks
  let elapsed = nowWeeks - s.startWeekIndex;
  let season = s.season;
  let start = s.startWeekIndex;
  if (elapsed >= s.weeks) {
    const extra = Math.floor(elapsed / s.weeks);
    season += extra;
    start += extra * s.weeks;
    elapsed -= extra * s.weeks;
  } else if (elapsed < 0) {
    const back = Math.ceil(-elapsed / s.weeks);
    season -= back;
    start -= back * s.weeks;
    elapsed += back * s.weeks;
  }
  return {
    season,
    week: Math.floor(elapsed) + 1,
    weeks: s.weeks,
    weeksLeft: Math.max(0, s.weeks - elapsed),
    startWeekIndex: start,
    startMs: weekStartMs(start),
    source: s.source,
  };
}

/** Season / week a given date falls in (uses the saved season length and anchor). */
export function seasonWeekForMs(state: SeasonState | null, ms: number): { season: number; week: number } {
  const s = state ?? calendarState(ms);
  const idx = weekIndexOfMs(ms);
  const rel = idx - s.startWeekIndex;
  const n = Math.floor(rel / s.weeks);
  return { season: s.season + n, week: rel - n * s.weeks + 1 };
}

// ---- convenience wrappers used by the UI -------------------------------------------------------

export function getSeasonPositionNow(nowMs: number = Date.now(), storage?: StorageLike): SeasonPosition {
  return seasonPosition(loadSeasonState(storage ?? defaultStorage()), nowMs);
}

export const formatSeasonWeek = (p: Pick<SeasonPosition, 'season' | 'week'>): string => `SEASON ${p.season} • WEEK ${p.week}`;

// ---- reading the season out of the finances page -------------------------------------------------

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

/** First date found in free text, as UTC midnight. Understands dd/mm/yyyy, yyyy-mm-dd and "27 Jul 2026". */
export function parseDateInText(text: string | undefined | null): number | undefined {
  if (!text) return undefined;
  let m = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (m) return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/);
  if (m && MONTHS[m[2].slice(0, 4).toLowerCase()] !== undefined) return Date.UTC(Number(m[3]), MONTHS[m[2].slice(0, 4).toLowerCase()], Number(m[1]));
  m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})\b/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) return Date.UTC(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
  return undefined;
}

export function parseSeasonNumber(text: string | undefined | null): number | undefined {
  const m = (text || '').match(/\bseason\s*#?\s*(\d{2,3})\b/i);
  return m ? Number(m[1]) : undefined;
}

// ---- detecting a season change -------------------------------------------------------------------

export interface PlayerAgeRef {
  id: string;
  age: number;
}

/** True when the squad has all gone one year older (players age at the season change). */
export function agesStepped(before: PlayerAgeRef[] | undefined, after: PlayerAgeRef[] | undefined): boolean {
  if (!before?.length || !after?.length) return false;
  const was = new Map(before.map((p) => [String(p.id), Number(p.age)]));
  let matched = 0;
  let up = 0;
  let down = 0;
  for (const p of after) {
    const a = was.get(String(p.id));
    if (a === undefined || !Number.isFinite(a) || !(a > 0) || !(Number(p.age) > 0)) continue;
    matched++;
    if (Number(p.age) === a + 1) up++;
    else if (Number(p.age) < a) down++;
  }
  return matched >= 5 && down === 0 && up / matched >= 0.7;
}

export interface SeasonSignals {
  /** "Showing transactions from ..." / season text from the finances page. */
  financeLabel?: string;
  /** Squad ages before and after this sync (only when a real squad page was read). */
  squadBefore?: PlayerAgeRef[];
  squadAfter?: PlayerAgeRef[];
}

export interface SeasonChange {
  next: SeasonState;
  /** A NEW season has started (so roll the data over). */
  changed: boolean;
  /** The state was corrected without a new season (calendar guess fixed from real data). */
  calibrated: boolean;
  reason?: 'finances' | 'ages';
}

const clampWeeks = (w: number) => Math.min(MAX_SEASON_WEEKS, Math.max(MIN_SEASON_WEEKS, Math.round(w)));

/**
 * Compare what Battrick just told us with the saved season. Never invents a season change from the calendar alone:
 * the calendar only moves the displayed number on (see seasonPosition); data decides when to roll data over.
 */
export function detectSeasonChange(stored: SeasonState | null, sig: SeasonSignals, nowMs: number): SeasonChange {
  const state = stored ?? calendarState(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const same: SeasonChange = { next: state, changed: false, calibrated: false };

  // 1) the finances page names the season and/or its start date
  const labelSeason = parseSeasonNumber(sig.financeLabel);
  const labelStartMs = parseDateInText(sig.financeLabel);
  if (labelSeason !== undefined || labelStartMs !== undefined) {
    const calibratedAlready = state.source !== 'calendar';
    // A calibrated state is compared with the last season start we ACTUALLY saw. (The calendar-extended position
    // rolls forward by itself, so comparing with it would make a real new season look like a small step.)
    const pos = calibratedAlready
      ? { season: state.season, startWeekIndex: state.startWeekIndex }
      : seasonPosition(state, nowMs);

    if (labelStartMs !== undefined) {
      const s = weekIndexOfMs(labelStartMs + 12 * 3_600_000);
      const gap = s - pos.startWeekIndex;
      if (calibratedAlready) {
        // Accept a later start as a NEW season only if it is roughly a season away; a smaller step is more likely
        // a rolling "transactions from" window than a season boundary, so it is ignored.
        if (gap >= state.weeks - 3) {
          const incr = Math.max(1, Math.round(gap / state.weeks));
          const weeks = incr === 1 ? clampWeeks(gap) : state.weeks;
          const season = labelSeason ?? pos.season + incr;
          return { next: { season, startWeekIndex: s, weeks, source: 'finances', updatedAt: nowIso }, changed: season !== pos.season || s !== pos.startWeekIndex, calibrated: false, reason: 'finances' };
        }
        if (labelSeason !== undefined && labelSeason > pos.season) {
          return { next: { ...state, season: labelSeason, startWeekIndex: s > pos.startWeekIndex ? s : pos.startWeekIndex, source: 'finances', updatedAt: nowIso }, changed: true, calibrated: false, reason: 'finances' };
        }
        return same;
      }
      // First calibration of a calendar guess: the label's start date IS the start of the current season.
      let season = labelSeason ?? pos.season;
      if (labelSeason === undefined) {
        // whole seasons the calendar was ahead / behind by
        season = pos.season + Math.round((s - pos.startWeekIndex) / state.weeks);
        if (gap < 0 && Math.abs(gap) < state.weeks / 2) season = pos.season; // within noise: same season
      }
      const next: SeasonState = { season, startWeekIndex: s, weeks: state.weeks, source: 'finances', updatedAt: nowIso };
      return { next, changed: false, calibrated: season !== pos.season || s !== pos.startWeekIndex, reason: 'finances' };
    }

    // Season number only (no date)
    if (labelSeason !== undefined && labelSeason !== pos.season) {
      if (labelSeason > pos.season) {
        const idx = weekIndexOfMs(nowMs);
        return { next: { season: labelSeason, startWeekIndex: idx, weeks: state.weeks, source: 'finances', updatedAt: nowIso }, changed: calibratedAlready, calibrated: !calibratedAlready, reason: 'finances' };
      }
      return { next: { ...state, season: labelSeason, source: 'finances', updatedAt: nowIso }, changed: false, calibrated: true, reason: 'finances' };
    }
    return same;
  }

  // 2) every player is a year older
  if (agesStepped(sig.squadBefore, sig.squadAfter)) {
    const calibrated = state.source !== 'calendar';
    const idx = weekIndexOfMs(nowMs);
    if (!calibrated) {
      // Only the calendar guess so far: it already has a season number for today, so the age change is the
      // boundary of THAT season (do not add another). If the calendar says the season is already a few weeks old,
      // the real boundary is clearly later than the calendar thought, so start the season now.
      const pos = seasonPosition(state, nowMs);
      const start = pos.week <= 3 ? pos.startWeekIndex : idx;
      return { next: { season: pos.season, startWeekIndex: start, weeks: state.weeks, source: 'ages', updatedAt: nowIso }, changed: true, calibrated: false, reason: 'ages' };
    }
    // Calibrated: ignore if the saved season began only recently (we already rolled over for this change).
    if (idx - state.startWeekIndex >= Math.max(4, state.weeks - 4)) {
      const weeks = clampWeeks(idx - state.startWeekIndex);
      return { next: { season: state.season + 1, startWeekIndex: idx, weeks, source: 'ages', updatedAt: nowIso }, changed: true, calibrated: false, reason: 'ages' };
    }
  }

  return same;
}

/** True when a dated entry belongs to the season that started at `seasonStartMs` (entries with no readable date are kept). */
export function isInSeason(dateText: string | undefined | null, seasonStartMs: number): boolean {
  const ms = parseDateInText(dateText);
  return ms === undefined || ms + 12 * 3_600_000 >= seasonStartMs;
}
