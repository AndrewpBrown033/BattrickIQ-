/**
 * What changes when a new Battrick season starts.
 *
 *  - Everyone is a year older. If the squad we are saving was NOT just read from Battrick, add a year ourselves
 *    (a squad that was just read already has the new ages, so it is left alone).
 *  - The finances page's season-to-date figures belong to the old season: archive them and clear them until the
 *    next finances sync brings the new season's.
 *  - The draw is new: fixtures from before the new season are dropped (a freshly synced list is kept as read).
 *  - The leagues are new (promotion / relegation): the saved league tables and league links are cleared so the old
 *    leagues are never shown as current.
 *  - Cached transfer listings are stale; watched players are a year older too.
 *
 * The data transform is pure; the storage side effects are separate. Everything removed is kept in a backup so a
 * wrongly detected season change can be undone.
 */
import type { BattrickGame, BattrickPlayer, ClubFinances, DiaryEntry, PavilionInfo } from '../types';
import {
  agesStepped, detectSeasonChange, formatSeasonWeek, loadSeasonState, parseDateInText, saveSeasonState, seasonPosition,
  type PlayerAgeRef, type SeasonChange, type SeasonState,
} from './season';

export const SEASON_ARCHIVE_KEY = 'bt_season_archive';
export const SEASON_BACKUP_KEY = 'bt_season_backup';
export const SEASON_CHANGED_EVENT = 'bt_season_changed';

export interface SeasonData {
  squad?: BattrickPlayer[];
  finances?: ClubFinances;
  fixtures?: BattrickGame[];
  pavilion?: PavilionInfo;
  diary?: DiaryEntry[];
}

/** Which parts of the data being saved were just read from Battrick (so they already describe the new season). */
export interface FreshFlags {
  squad?: boolean;
  finances?: boolean;
  fixtures?: boolean;
  pavilion?: boolean;
}

export interface RolloverReport {
  fromSeason: number;
  toSeason: number;
  reason: string;
  agedPlayers: number;
  removedFixtures: number;
  clearedFinanceFields: boolean;
  clearedLeagues: boolean;
  clearedLeagueTables: number;
  agedWatchlist: number;
}

export interface SeasonBackup {
  prevState: SeasonState | null;
  agedPlayerIds: string[];
  removedFixtures: BattrickGame[];
  financeSeasonFields?: Partial<ClubFinances>;
  pavilionLeagues?: Pick<PavilionInfo, 'firstClassLeague' | 'oneDayLeague' | 'bt20League'>;
  leagueTables: Record<string, string>;
  agedWatchIds: string[];
  at: string;
}

export interface SeasonArchiveEntry {
  season: number;
  endedAt: string;
  reason: string;
  finances?: Partial<ClubFinances> & { cashAtEnd?: number };
  fixturesPlayed?: number;
  fixturesTotal?: number;
  squadSize?: number;
}

const FINANCE_SEASON_FIELDS = ['seasonOpeningBalance', 'seasonClosingBalance', 'seasonPaymentsIn', 'seasonPaymentsOut', 'seasonProfitLoss', 'seasonLabel', 'seasonNumber'] as const;
const LEAGUE_TABLE_KEYS = ['bt_league_fc', 'bt_league_od', 'bt_league_t20'] as const;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const defaultStorage = (): StorageLike | undefined => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
};

const readJson = <T,>(st: StorageLike | undefined, key: string, fallback: T): T => {
  try {
    const raw = st?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** Time of a fixture (UTC ms from its dd/mm/yyyy date), or undefined. */
function fixtureMs(f: BattrickGame): number | undefined {
  return parseDateInText(f.date);
}

// ------------------------------------------------------------------------------------------------
// Pure transform
// ------------------------------------------------------------------------------------------------

export function rolloverData(
  data: SeasonData,
  ctx: { fromSeason: number; toSeason: number; startMs: number; reason: string; fresh?: FreshFlags }
): { data: SeasonData; report: RolloverReport; removed: Pick<SeasonBackup, 'agedPlayerIds' | 'removedFixtures' | 'financeSeasonFields' | 'pavilionLeagues'> } {
  const fresh = ctx.fresh ?? {};
  const out: SeasonData = { ...data };
  const report: RolloverReport = {
    fromSeason: ctx.fromSeason, toSeason: ctx.toSeason, reason: ctx.reason,
    agedPlayers: 0, removedFixtures: 0, clearedFinanceFields: false, clearedLeagues: false, clearedLeagueTables: 0, agedWatchlist: 0,
  };
  const removed: ReturnType<typeof rolloverData>['removed'] = { agedPlayerIds: [], removedFixtures: [] };

  // ages
  if (data.squad && !fresh.squad) {
    out.squad = data.squad.map((p) => {
      if (!(Number(p.age) > 0)) return p;
      removed.agedPlayerIds.push(String(p.id));
      report.agedPlayers++;
      return { ...p, age: Number(p.age) + 1 };
    });
  }

  // finances: season-to-date belongs to the old season
  if (data.finances && !fresh.finances) {
    const keep: Partial<ClubFinances> = {};
    const next: any = { ...data.finances };
    for (const k of FINANCE_SEASON_FIELDS) {
      if (next[k] !== undefined) {
        (keep as any)[k] = next[k];
        delete next[k];
        report.clearedFinanceFields = true;
      }
    }
    removed.financeSeasonFields = keep;
    out.finances = next;
  }
  if (out.finances) out.finances = { ...out.finances, seasonNumber: out.finances.seasonNumber ?? ctx.toSeason };

  // the draw: drop games from before the new season unless the list was just synced
  if (data.fixtures && !fresh.fixtures) {
    const kept: BattrickGame[] = [];
    for (const f of data.fixtures) {
      const ms = fixtureMs(f);
      const isNew = ms !== undefined ? ms + 12 * 3_600_000 >= ctx.startMs : !f.result || f.result === 'Upcoming';
      if (isNew) kept.push(f);
      else removed.removedFixtures.push(f);
    }
    report.removedFixtures = removed.removedFixtures.length;
    out.fixtures = kept;
  }

  // leagues: new draw means new leagues
  if (data.pavilion && !fresh.pavilion) {
    const { firstClassLeague, oneDayLeague, bt20League, ...rest } = data.pavilion;
    if (firstClassLeague || oneDayLeague || bt20League) {
      removed.pavilionLeagues = { firstClassLeague, oneDayLeague, bt20League };
      report.clearedLeagues = true;
    }
    out.pavilion = rest as PavilionInfo;
  }

  return { data: out, report, removed };
}

// ------------------------------------------------------------------------------------------------
// Storage side effects
// ------------------------------------------------------------------------------------------------

export function performSeasonRollover(
  input: SeasonData,
  opts: { prev: SeasonState | null; next: SeasonState; reason: string; fresh?: FreshFlags; nowMs?: number; storage?: StorageLike }
): { data: SeasonData; report: RolloverReport } {
  const st = opts.storage ?? defaultStorage();
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const startMs = seasonPosition(opts.next, nowMs).startMs;
  const fromSeason = opts.next.season - 1;

  const { data, report, removed } = rolloverData(input, { fromSeason, toSeason: opts.next.season, startMs, reason: opts.reason, fresh: opts.fresh });

  // archive the season that just ended (from the data as it was)
  // The season that just ended is what is SAVED (the incoming data may already describe the new season).
  const archive = readJson<SeasonArchiveEntry[]>(st, SEASON_ARCHIVE_KEY, []);
  const oldFin: any = readJson<any>(st, 'bt_finances', null) ?? input.finances;
  const oldFixtures = readJson<BattrickGame[]>(st, 'bt_fixtures', []).length ? readJson<BattrickGame[]>(st, 'bt_fixtures', []) : input.fixtures || [];
  const oldSquad = readJson<BattrickPlayer[]>(st, 'bt_squad', []).length ? readJson<BattrickPlayer[]>(st, 'bt_squad', []) : input.squad || [];
  const fin: any = oldFin;
  const played = oldFixtures.filter((f) => f.result && f.result !== 'Upcoming').length;
  archive.push({
    season: fromSeason,
    endedAt: nowIso,
    reason: opts.reason,
    finances: fin ? {
      seasonOpeningBalance: fin.seasonOpeningBalance, seasonClosingBalance: fin.seasonClosingBalance,
      seasonPaymentsIn: fin.seasonPaymentsIn, seasonPaymentsOut: fin.seasonPaymentsOut, seasonProfitLoss: fin.seasonProfitLoss,
      seasonLabel: fin.seasonLabel, cashAtEnd: fin.cash,
    } : undefined,
    fixturesPlayed: played,
    fixturesTotal: oldFixtures.length,
    squadSize: oldSquad.length,
  });
  try { st?.setItem(SEASON_ARCHIVE_KEY, JSON.stringify(archive.slice(-8))); } catch { /* ignore */ }

  // league tables and listings are last season's
  const leagueTables: Record<string, string> = {};
  for (const k of LEAGUE_TABLE_KEYS) {
    const v = st?.getItem(k);
    if (v) {
      leagueTables[k] = v;
      st?.removeItem(k);
      report.clearedLeagueTables++;
    }
  }
  try { st?.removeItem('bt_transfer_listings'); } catch { /* ignore */ }

  // watched players are a year older too
  const agedWatchIds: string[] = [];
  try {
    const raw = st?.getItem('bt_transfer_watchlist');
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        const next = list.map((w: any) => {
          if (!w || !(Number(w.age) > 0)) return w;
          agedWatchIds.push(String(w.playerId));
          return { ...w, age: Number(w.age) + 1 };
        });
        report.agedWatchlist = agedWatchIds.length;
        if (agedWatchIds.length) st?.setItem('bt_transfer_watchlist', JSON.stringify(next));
      }
    }
  } catch { /* ignore */ }

  // backup so it can be undone
  const backup: SeasonBackup = {
    prevState: opts.prev,
    agedPlayerIds: removed.agedPlayerIds,
    removedFixtures: removed.removedFixtures,
    financeSeasonFields: removed.financeSeasonFields,
    pavilionLeagues: removed.pavilionLeagues,
    leagueTables,
    agedWatchIds,
    at: nowIso,
  };
  try { st?.setItem(SEASON_BACKUP_KEY, JSON.stringify(backup)); } catch { /* ignore */ }

  saveSeasonState(opts.next, st);
  try { st?.setItem('bt_season_week', formatSeasonWeek(seasonPosition(opts.next, nowMs))); } catch { /* ignore */ }
  return { data, report };
}

/** Put back what the last roll-over removed or changed. Returns true if there was something to undo. */
export function undoSeasonRollover(storage: StorageLike | undefined = defaultStorage()): boolean {
  const st = storage;
  const backup = readJson<SeasonBackup | null>(st, SEASON_BACKUP_KEY, null);
  if (!backup) return false;

  // squad ages
  if (backup.agedPlayerIds.length) {
    const ids = new Set(backup.agedPlayerIds);
    const squad = readJson<BattrickPlayer[]>(st, 'bt_squad', []);
    st?.setItem('bt_squad', JSON.stringify(squad.map((p) => (ids.has(String(p.id)) && Number(p.age) > 1 ? { ...p, age: Number(p.age) - 1 } : p))));
  }
  // fixtures
  if (backup.removedFixtures.length) {
    const cur = readJson<BattrickGame[]>(st, 'bt_fixtures', []);
    const key = (f: BattrickGame) => f.matchId || `${f.date}|${f.opponent}|${f.type}`;
    const have = new Set(cur.map(key));
    st?.setItem('bt_fixtures', JSON.stringify([...backup.removedFixtures.filter((f) => !have.has(key(f))), ...cur]));
  }
  // finance season fields
  if (backup.financeSeasonFields && Object.keys(backup.financeSeasonFields).length) {
    const fin = readJson<any>(st, 'bt_finances', null);
    if (fin) st?.setItem('bt_finances', JSON.stringify({ ...fin, ...backup.financeSeasonFields }));
  }
  // leagues
  if (backup.pavilionLeagues) {
    const pav = readJson<any>(st, 'bt_pavilion', null);
    if (pav) st?.setItem('bt_pavilion', JSON.stringify({ ...pav, ...backup.pavilionLeagues }));
  }
  for (const [k, v] of Object.entries(backup.leagueTables)) st?.setItem(k, v);
  // watched players
  if (backup.agedWatchIds.length) {
    const ids = new Set(backup.agedWatchIds);
    const wl = readJson<any[]>(st, 'bt_transfer_watchlist', []);
    st?.setItem('bt_transfer_watchlist', JSON.stringify(wl.map((w) => (ids.has(String(w?.playerId)) && Number(w.age) > 1 ? { ...w, age: Number(w.age) - 1 } : w))));
  }
  // state + archive
  if (backup.prevState) saveSeasonState(backup.prevState, st as any);
  else st?.removeItem('bt_season_state');
  const archive = readJson<SeasonArchiveEntry[]>(st, SEASON_ARCHIVE_KEY, []);
  archive.pop();
  st?.setItem(SEASON_ARCHIVE_KEY, JSON.stringify(archive));
  st?.removeItem(SEASON_BACKUP_KEY);
  return true;
}

// ------------------------------------------------------------------------------------------------
// The hook the sync calls just before saving
// ------------------------------------------------------------------------------------------------

const agesOf = (squad?: BattrickPlayer[]): PlayerAgeRef[] | undefined => squad?.map((p) => ({ id: String(p.id), age: Number(p.age) }));

export interface DetectResult {
  data: SeasonData;
  change?: SeasonChange;
  report?: RolloverReport;
}

/**
 * Look at what is about to be saved, work out whether a new season has started, and if so roll the data over.
 * `fresh` says which parts were just read from Battrick.
 */
export function applySeasonDetection(
  input: SeasonData,
  opts: { fresh?: FreshFlags; nowMs?: number; storage?: StorageLike } = {}
): DetectResult {
  const st = opts.storage ?? defaultStorage();
  const nowMs = opts.nowMs ?? Date.now();
  const fresh = opts.fresh ?? {};
  const prev = loadSeasonState(st);

  const storedSquad = readJson<BattrickPlayer[]>(st, 'bt_squad', []);
  const sig = {
    financeLabel: fresh.finances
      ? [input.finances?.seasonNumber ? `Season ${input.finances.seasonNumber}` : '', input.finances?.seasonLabel || ''].filter(Boolean).join(' ')
      : undefined,
    squadBefore: fresh.squad ? agesOf(storedSquad) : undefined,
    squadAfter: fresh.squad ? agesOf(input.squad) : undefined,
  };
  const change = detectSeasonChange(prev, sig, nowMs);

  // First run on an uncalibrated state: the finances label fixed the season number but the squad's ages also stepped
  // => the season change already happened before we were watching; still clear the stale season data.
  const agesRolled = fresh.squad && agesStepped(sig.squadBefore, sig.squadAfter);
  const lateRollover = !change.changed && (!prev || prev.source === 'calendar') && agesRolled;

  if (change.changed || lateRollover) {
    const reason = change.changed ? change.reason || 'detected' : 'ages';
    const { data, report } = performSeasonRollover(input, { prev, next: change.next, reason, fresh, nowMs, storage: st });
    try { (globalThis as any).window?.dispatchEvent?.(new Event(SEASON_CHANGED_EVENT)); } catch { /* ignore */ }
    return { data, change, report };
  }

  if (change.calibrated || change.next !== prev) {
    if (change.calibrated || !prev) {
      if (change.calibrated) saveSeasonState(change.next, st);
    }
  }
  try { st?.setItem('bt_season_week', formatSeasonWeek(seasonPosition(loadSeasonState(st) ?? change.next, nowMs))); } catch { /* ignore */ }
  return { data: input, change };
}
