import { useEffect, useState } from 'react';
import { CalendarDays, RotateCcw, Archive } from 'lucide-react';
import {
  getSeasonPositionNow, loadSeasonState, saveSeasonState, weekIndexOfMs, MIN_SEASON_WEEKS, MAX_SEASON_WEEKS,
  type SeasonSource, type SeasonState,
} from '../utils/season';
import { performSeasonRollover, undoSeasonRollover, SEASON_ARCHIVE_KEY, SEASON_BACKUP_KEY, SEASON_CHANGED_EVENT, type SeasonArchiveEntry } from '../utils/seasonRollover';

const SOURCE_TEXT: Record<SeasonSource, string> = {
  calendar: 'estimated from the calendar (a finances sync will pin it down)',
  finances: 'read from your finances page',
  ages: "detected because your whole squad got a year older",
  manual: 'set by you',
};

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const gbp = (n?: number) => (n === undefined || n === null || Number.isNaN(Number(n)) ? '—' : `${Number(n) < 0 ? '-' : ''}£${Math.abs(Number(n)).toLocaleString()}`);

/**
 * Shows the season the app thinks it is, and lets the manager correct it. Detection is automatic (finances page,
 * players' ages), but nothing here depends on it being right: set the season/week by hand, start a new season by
 * hand, or undo a wrongly detected change.
 */
export default function SeasonCard() {
  const [tick, setTick] = useState(0);
  const [askNew, setAskNew] = useState(false);
  const [squadAlreadyNew, setSquadAlreadyNew] = useState(false);
  const [setSeasonNo, setSetSeasonNo] = useState('');
  const [setWeekNo, setSetWeekNo] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener(SEASON_CHANGED_EVENT, bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener(SEASON_CHANGED_EVENT, bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  const pos = getSeasonPositionNow();
  const archive = readJson<SeasonArchiveEntry[]>(SEASON_ARCHIVE_KEY, []);
  const canUndo = !!localStorage.getItem(SEASON_BACKUP_KEY);
  void tick;

  const refresh = () => {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new Event(SEASON_CHANGED_EVENT));
    setTick((t) => t + 1);
  };

  const applyManual = () => {
    const season = parseInt(setSeasonNo, 10);
    const week = parseInt(setWeekNo, 10);
    if (!(season >= 1) || !(week >= 1 && week <= pos.weeks + 2)) {
      setMessage(`Enter a season number and a week between 1 and ${pos.weeks}.`);
      return;
    }
    const prev = loadSeasonState();
    const next: SeasonState = { season, startWeekIndex: weekIndexOfMs(Date.now()) - (week - 1), weeks: pos.weeks, source: 'manual', updatedAt: new Date().toISOString() };
    saveSeasonState({ ...next, weeks: prev?.weeks ?? pos.weeks });
    localStorage.setItem('bt_season_week', `SEASON ${season} • WEEK ${week}`);
    setMessage(`Season set to ${season}, week ${week}.`);
    refresh();
  };

  const setLength = (weeks: number) => {
    if (!Number.isFinite(weeks) || weeks < MIN_SEASON_WEEKS || weeks > MAX_SEASON_WEEKS) return;
    const cur = loadSeasonState() ?? { season: pos.season, startWeekIndex: pos.startWeekIndex, weeks: pos.weeks, source: 'manual' as SeasonSource, updatedAt: '' };
    saveSeasonState({ ...cur, weeks, source: cur.source, updatedAt: new Date().toISOString() });
    refresh();
  };

  const startNewSeason = () => {
    const prev = loadSeasonState();
    const next: SeasonState = { season: pos.season + 1, startWeekIndex: weekIndexOfMs(Date.now()), weeks: pos.weeks, source: 'manual', updatedAt: new Date().toISOString() };
    const data = {
      squad: readJson<any[]>('bt_squad', []),
      finances: readJson<any>('bt_finances', undefined as any),
      fixtures: readJson<any[]>('bt_fixtures', []),
      pavilion: readJson<any>('bt_pavilion', undefined as any),
    };
    const { data: out, report } = performSeasonRollover(data, { prev, next, reason: 'manual', fresh: { squad: squadAlreadyNew } });
    if (out.squad) localStorage.setItem('bt_squad', JSON.stringify(out.squad));
    if (out.finances) localStorage.setItem('bt_finances', JSON.stringify(out.finances));
    if (out.fixtures) localStorage.setItem('bt_fixtures', JSON.stringify(out.fixtures));
    if (out.pavilion) localStorage.setItem('bt_pavilion', JSON.stringify(out.pavilion));
    setAskNew(false);
    setMessage(
      `Season ${report.toSeason} started. ${report.agedPlayers ? report.agedPlayers + ' players a year older. ' : ''}${report.removedFixtures ? report.removedFixtures + ' old fixtures cleared. ' : ''}Sync your fixtures, finances and leagues to load the new draw.`
    );
    refresh();
  };

  const undo = () => {
    setMessage(undoSeasonRollover() ? 'Last season change undone.' : 'Nothing to undo.');
    refresh();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3" data-testid="season-card">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
          <CalendarDays className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h4 className="text-sm font-bold text-slate-800">
            Season {pos.season} · Week {pos.week} of {pos.weeks}
          </h4>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            About {Math.max(0, Math.round(pos.weeksLeft))} weeks to the next season, when every player gets a year older. Training forecasts already allow for it.
            Season {SOURCE_TEXT[pos.source]}.
          </p>
        </div>
      </div>

      <details className="text-xs text-slate-600">
        <summary className="cursor-pointer font-bold text-slate-700">Correct the season</summary>
        <div className="mt-2 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-0.5 font-semibold">
              Season
              <input value={setSeasonNo} onChange={(e) => setSetSeasonNo(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder={String(pos.season)} className="border border-slate-200 rounded-lg px-2 py-1.5 w-20" inputMode="numeric" />
            </label>
            <label className="flex flex-col gap-0.5 font-semibold">
              Week
              <input value={setWeekNo} onChange={(e) => setSetWeekNo(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder={String(pos.week)} className="border border-slate-200 rounded-lg px-2 py-1.5 w-16" inputMode="numeric" />
            </label>
            <button type="button" onClick={applyManual} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold">It is this season and week</button>
            <label className="flex flex-col gap-0.5 font-semibold">
              Season length
              <select value={pos.weeks} onChange={(e) => setLength(Number(e.target.value))} className="border border-slate-200 rounded-lg px-2 py-1.5">
                {Array.from({ length: MAX_SEASON_WEEKS - MIN_SEASON_WEEKS + 1 }, (_, i) => MIN_SEASON_WEEKS + i).map((w) => (
                  <option key={w} value={w}>{w} weeks</option>
                ))}
              </select>
            </label>
          </div>

          {!askNew ? (
            <button type="button" onClick={() => setAskNew(true)} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold text-slate-700">
              A new season has just started…
            </button>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <p className="font-semibold text-amber-900">
                This starts Season {pos.season + 1}: last season is archived, players get a year older, and the old fixtures and leagues are cleared until you sync the new ones.
              </p>
              <label className="flex items-center gap-2 text-amber-900">
                <input type="checkbox" checked={squadAlreadyNew} onChange={(e) => setSquadAlreadyNew(e.target.checked)} />
                I have already synced my squad since the new season began (do not add a year)
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={startNewSeason} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold">Start Season {pos.season + 1}</button>
                <button type="button" onClick={() => setAskNew(false)} className="px-3 py-1.5 rounded-lg border border-amber-300 font-bold">Cancel</button>
              </div>
            </div>
          )}

          {canUndo && (
            <button type="button" onClick={undo} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 font-bold text-slate-700">
              <RotateCcw className="w-3.5 h-3.5" /> Undo the last season change
            </button>
          )}
        </div>
      </details>

      {archive.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-bold text-slate-700 inline-flex items-center gap-1.5"><Archive className="w-3.5 h-3.5" /> Past seasons ({archive.length})</summary>
          <ul className="mt-2 space-y-1">
            {[...archive].reverse().map((a) => (
              <li key={a.season + a.endedAt} className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                <span className="font-bold text-slate-800">Season {a.season}</span>
                {a.finances?.seasonProfitLoss !== undefined && <> · profit/loss {gbp(a.finances.seasonProfitLoss)}</>}
                {a.finances?.cashAtEnd !== undefined && <> · bank {gbp(a.finances.cashAtEnd)}</>}
                {a.fixturesTotal ? <> · {a.fixturesPlayed}/{a.fixturesTotal} games played</> : null}
              </li>
            ))}
          </ul>
        </details>
      )}

      {message && <p className="text-xs font-semibold text-indigo-700">{message}</p>}
    </div>
  );
}
