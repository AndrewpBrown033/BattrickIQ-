import React, { useState, useEffect, useMemo } from 'react';
import { getSeasonPositionNow } from '../utils/season';
import { getBattrickWeekIndex } from '../utils/history';
import { BattrickPlayer, ClubFinances, BattrickGame, StadiumConfig, DiaryEntry, ParsedBattrickMatch } from '../types';
import { buildFinancialProjections } from '../parser';
import { RefreshCw } from 'lucide-react';
import { useBattrickAuth } from '../lib/battrickAuthContext';
import { syncDrawAndIncome, lastFixturesSyncAt } from '../utils/fixturesSync';
import { deriveInterestModel } from '../utils/financeHistory';
import { isHomeFixture } from '../utils/clubCashflow';
import { getOwnTeamId, getOwnTeamName } from '../utils/teamIdentity';
import { getStoredMatchesList, syncMatchesFromFirestore } from '../utils/matchArchive';
import { 
  DollarSign, Shield, TrendingUp, Info, Calendar, Landmark, 
  ArrowUpRight, ArrowDownRight, Scale, Coins, BarChart3, LineChart as LineIcon,
  AlertTriangle, CheckCircle, Award, Users, ChevronDown, ChevronUp, Settings2,
  Bot, Loader2, Sparkles
} from 'lucide-react';
import { 
  ResponsiveContainer, LineChart, Line, BarChart, Bar, 
  XAxis, YAxis, Tooltip, CartesianGrid, Cell 
} from 'recharts';

export default function WageCalculator() {
  const [subTab, setSubTab] = useState<'forecast' | 'health'>('forecast');

  useEffect(() => {
    const requested = localStorage.getItem('bt_wage_subtab');
    if (requested === 'health' || requested === 'forecast') {
      setSubTab(requested);
      localStorage.removeItem('bt_wage_subtab');
    }
  }, []);

  // Real synchronized state from local storage
  const [importedPlayers, setImportedPlayers] = useState<BattrickPlayer[]>([]);
  const [finances, setFinances] = useState<ClubFinances | null>(null);
  const [fixtures, setFixtures] = useState<BattrickGame[]>([]);

  // Refresh the real Draw (fixtures.asp) and its income (diary.asp) straight from Battrick.
  const { requireAuth, username: btUser, password: btPass } = useBattrickAuth();
  const [drawSyncing, setDrawSyncing] = useState(false);
  const [drawSyncMsg, setDrawSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [drawSyncedAt, setDrawSyncedAt] = useState<number>(() => lastFixturesSyncAt());

  const refreshDrawAndIncome = async () => {
    if (drawSyncing) return;
    if (!requireAuth('refresh your fixtures')) return;
    setDrawSyncing(true);
    setDrawSyncMsg(null);
    try {
      const r = await syncDrawAndIncome({ username: btUser, password: btPass });
      setDrawSyncedAt(r.syncedAt);
      setDrawSyncMsg({
        ok: !r.diaryError,
        text: `Draw synced: ${r.upcoming} upcoming, ${r.played} played.` +
          (r.diaryError ? ` Income (diary) not refreshed: ${r.diaryError}` : ` Income synced (${r.diaryEntries} diary entries).`),
      });
    } catch (e: any) {
      setDrawSyncMsg({ ok: false, text: e?.message || 'Sync failed' });
    } finally {
      setDrawSyncing(false);
    }
  };

  // fixtures holds BOTH already-played and upcoming matches concatenated (previous matches
  // listed first, matching the real page's order) - a forward-looking ledger must only ever
  // seed weeks from upcoming ones. Falls back to the full list if 'section' wasn't tagged
  // (older synced data, before that field existed).
  const upcomingFixtures = useMemo(
    () => (fixtures.some(f => f.section) ? fixtures.filter(f => f.section === 'upcoming') : fixtures),
    [fixtures]
  );
  const [diary, setDiary] = useState<DiaryEntry[]>([]);

  // The club's most recent REAL weekly billing run (finances.asp ledger). Same source the Summary,
  // Manager Desk and Jarvis use, so every screen agrees. Falls back to the synced summary fields.
  const latestBill = useMemo(() => {
    const wh = finances?.weeklyHistory;
    return wh && wh.length > 0 ? wh[wh.length - 1] : undefined;
  }, [finances]);

  // Interest model re-derived from the ledger on every load, so a stale/incorrect value that was
  // saved by an older version of the app can never leak into the projection.
  const interestModel = useMemo(
    () => (finances?.weeklyHistory && finances.weeklyHistory.length > 0 ? deriveInterestModel(finances.weeklyHistory) : {}),
    [finances]
  );

  // Simulation staff overrides for the Optimizer panel
  const [simPR, setSimPR] = useState<number>(0);
  const [simFA, setSimFA] = useState<number>(0);
  const [simBat, setSimBat] = useState<number>(0);
  const [simBowl, setSimBowl] = useState<number>(0);
  const [simField, setSimField] = useState<number>(0);
  const [simKeep, setSimKeep] = useState<number>(0);
  const [simStam, setSimStam] = useState<number>(0);
  const [simPsych, setSimPsych] = useState<number>(0);

  // Staff Optimization logic
  const getPRAdvice = () => {
    const memberCount = finances?.members || 0;
    const optimal = Math.min(10, Math.max(1, Math.ceil(memberCount / 250)));
    const current = finances?.prOfficers || 0;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = 'Perfect! Your sponsor satisfaction is optimized efficiently.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} PRs. Dismiss them to save £${(diff * 1250).toLocaleString()}/wk in staff salaries.`;
      color = 'text-amber-600';
    } else if (diff < 0) {
      text = `Understaffed by ${Math.abs(diff)} PRs. Recruit to maximize sponsor mood and weekly income.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getFAAdvice = () => {
    const cash = finances?.cash || 0;
    
    // BTHF Formula: 0 FAs if cash < £2.5M, 10 FAs if cash >= £2.5M
    const optimal = cash >= 2500000 ? 10 : 0;

    const current = finances?.finAdvisors || 0;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = cash >= 2500000
        ? 'Perfect! Since your reserves exceed £2,500,000, holding the maximum of 10 FAs is highly profitable.'
        : 'Perfect! Since your reserves are below £2,500,000, holding 0 FAs avoids wasting staff wages.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} FAs. Dismiss them to save £${(diff * 1250).toLocaleString()}/wk wages.`;
      color = 'text-amber-600';
    } else if (diff < 0) {
      text = `Understaffed by ${Math.abs(diff)} FAs. Hire up to 10 FAs to maximize interest yield.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getBattingCoachesAdvice = () => {
    const current = finances?.battingCoaches || 0;
    const battingNets = importedPlayers.reduce((acc, p) => acc + (p.nets?.batting || 0), 0);
    const optimal = battingNets > 0 ? Math.min(10, Math.max(1, Math.ceil(battingNets / 2.5))) : 3;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = 'Perfect batting coaches ratio for your current training program.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} batting coaches. Dismiss to save £${(diff * 1250).toLocaleString()}/wk.`;
      color = 'text-amber-600';
    } else {
      text = `Understaffed by ${Math.abs(diff)} batting coaches. Hire more to optimize your ${battingNets || 3} batting nets.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getBowlingCoachesAdvice = () => {
    const current = finances?.bowlingCoaches || 0;
    const bowlingNets = importedPlayers.reduce((acc, p) => acc + (p.nets?.bowling || 0), 0);
    const optimal = bowlingNets > 0 ? Math.min(10, Math.max(1, Math.ceil(bowlingNets / 2.5))) : 3;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = 'Perfect bowling coaches ratio for your current training program.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} bowling coaches. Dismiss to save £${(diff * 1250).toLocaleString()}/wk.`;
      color = 'text-amber-600';
    } else {
      text = `Understaffed by ${Math.abs(diff)} bowling coaches. Hire more to optimize your ${bowlingNets || 3} bowling nets.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getFieldingCoachesAdvice = () => {
    const current = finances?.fieldingCoaches || 0;
    const fieldingNets = importedPlayers.reduce((acc, p) => acc + (p.nets?.fielding || 0), 0);
    const optimal = fieldingNets > 0 ? Math.min(5, Math.max(1, Math.ceil(fieldingNets / 3))) : 1;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = 'Optimized. 1 fielding coach is standard for squad fielding.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} fielding coaches. Dismiss to save £${(diff * 1250).toLocaleString()}/wk.`;
      color = 'text-amber-600';
    } else {
      text = `Understaffed by ${Math.abs(diff)} fielding coaches. Hire to improve fielding efficiency.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getKeepingCoachesAdvice = () => {
    const current = finances?.keepingCoaches || 0;
    const keepingNets = importedPlayers.reduce((acc, p) => acc + (p.nets?.keeping || 0), 0);
    const optimal = keepingNets > 0 ? 1 : 0;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = optimal === 0 ? 'No active keepers in training; 0 coaches is optimal.' : 'Perfect keeper coach ratio.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} keeping coaches. Since you train ${keepingNets} keepers, you are wasting £${(diff * 1250).toLocaleString()}/wk.`;
      color = 'text-amber-600';
    } else {
      text = `Understaffed by ${Math.abs(diff)} keeping coaches. Hire to train your keepers effectively.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getStaminaCoachesAdvice = () => {
    const current = finances?.staminaCoaches || 0;
    const staminaNets = importedPlayers.reduce((acc, p) => acc + (p.nets?.stamina || 0), 0);
    const optimal = staminaNets > 0 ? 1 : 1;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = 'Perfect stamina coach count. 1 is ideal for squad fitness.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} stamina coaches. Dismiss them to save £${(diff * 1250).toLocaleString()}/wk.`;
      color = 'text-amber-600';
    } else {
      text = `Understaffed. Hire 1 stamina coach to prevent rapid fitness decline.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  const getPsychologistsAdvice = () => {
    const current = finances?.psychologists || 0;
    const optimal = 1;
    const diff = current - optimal;

    let text = '';
    let color = 'text-slate-500';

    if (diff === 0) {
      text = 'Perfect. 1 psychologist maintains standard squad morale and confidence.';
      color = 'text-emerald-600';
    } else if (diff > 0) {
      text = `Overstaffed by ${diff} psychologists. Over 1 has heavy diminishing returns, wasting £${(diff * 1250).toLocaleString()}/wk.`;
      color = 'text-amber-600';
    } else {
      text = `Understaffed. Hire 1 psychologist to prevent morale degradation after losses.`;
      color = 'text-rose-600';
    }

    return { current, optimal, status: text, color };
  };

  // Stadium configuration state loaded from local storage
  const [stadium, setStadium] = useState<StadiumConfig>({
    terracing: 6000,
    grass: 3000,
    seats: 800,
    boxes: 200,
    capacity: 10000
  });

  // Financial Planner modeled state (users can override synced values via sliders)
  const [cashVal, setCashVal] = useState<number>(4521850);
  const [sponsorsVal, setSponsorsVal] = useState<number>(42500);
  const [interestVal, setInterestVal] = useState<number>(1250);
  const [playerWagesVal, setPlayerWagesVal] = useState<number>(26850);
  const [staffWagesVal, setStaffWagesVal] = useState<number>(7500);

  // Stadium Attendance and Ticketing Variables (requested by user)
  const [terracingPrice, setTerracingPrice] = useState<number>(15);
  const [grassPrice, setGrassPrice] = useState<number>(21);
  const [seatsPrice, setSeatsPrice] = useState<number>(35);
  const [boxesPrice, setBoxesPrice] = useState<number>(120);

  // Estimated attendance, in actual seats filled (headcount), per game type — NOT a percentage.
  // Defaults are seeded against the default 10,000-capacity ground below and get rescaled
  // once a real stadium syncs or once Jarvis analyzes real home-game history. Persisted to
  // localStorage so a real Jarvis analysis survives a page reload instead of resetting to
  // these defaults every time the component remounts.
  const loadPersistedSeats = (): Partial<Record<'fc' | 'od' | 't20' | 'cup' | 'friendly', number>> => {
    try {
      const raw = localStorage.getItem('bt_attendance_seats');
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  };
  const persistedSeats = loadPersistedSeats();
  const [fcAttendanceSeats, setFcAttendanceSeats] = useState<number>(persistedSeats.fc ?? 6000); // First Class (default 60% of 10,000)
  const [odAttendanceSeats, setOdAttendanceSeats] = useState<number>(persistedSeats.od ?? 8500); // One Day (default 85% of 10,000)
  const [t20AttendanceSeats, setT20AttendanceSeats] = useState<number>(persistedSeats.t20 ?? 9500); // Twenty20 (default 95% of 10,000)
  const [cupAttendanceSeats, setCupAttendanceSeats] = useState<number>(persistedSeats.cup ?? 8000); // Cup Matches (default 80% of 10,000)
  const [friendlyAttendanceSeats, setFriendlyAttendanceSeats] = useState<number>(persistedSeats.friendly ?? 2500); // Friendlies (default 25% of 10,000)

  useEffect(() => {
    try {
      localStorage.setItem('bt_attendance_seats', JSON.stringify({
        fc: fcAttendanceSeats, od: odAttendanceSeats, t20: t20AttendanceSeats,
        cup: cupAttendanceSeats, friendly: friendlyAttendanceSeats
      }));
    } catch {}
  }, [fcAttendanceSeats, odAttendanceSeats, t20AttendanceSeats, cupAttendanceSeats, friendlyAttendanceSeats]);

  // Once Jarvis has analyzed real home-game history (exact crowd counts or gate-receipt-derived
  // estimates), its per-match-type figures are more accurate than the single generic One-Day-only
  // back-solve the calibration effect below does - so that effect must never overwrite them again.
  // Persisted (not just in-memory) so this protection survives a reload too.
  const [jarvisHasRun, setJarvisHasRun] = useState<boolean>(() => {
    try { return localStorage.getItem('bt_jarvis_attendance_locked') === 'true'; } catch { return false; }
  });

  // Calibration info: when we've derived attendance seat estimates from the club's actual last-known
  // gate receipts (rather than generic guesses), we surface it here so the UI can be transparent
  // about where the numbers came from.
  const [attendanceCalibration, setAttendanceCalibration] = useState<{ impliedPct: number; sourceReceipts: number } | null>(null);

  // Jarvis Attendance Analyst: looks back over every synced HOME game's actual reported crowd
  // figures and averages them per match type, so the seat counts above can be grounded in real
  // history instead of a guess.
  const [jarvisAttendanceLoading, setJarvisAttendanceLoading] = useState<boolean>(false);
  const [jarvisAttendanceResult, setJarvisAttendanceResult] = useState<{
    homeGamesAnalyzed: number;
    sampleCounts: { fc: number; od: number; t20: number; cup: number; friendly: number };
    estimatedCounts: { fc: number; od: number; t20: number; cup: number; friendly: number };
    error?: string;
  } | null>(null);

  // Jarvis reviews every synced match (pulling the latest from Firestore first so this works
  // even if this browser/device's local cache is behind), keeps HOME fixtures only, buckets each
  // one's actual reported crowd by match type, and sets each seat field to that type's real
  // average. Exact crowd counts only come from individually-synced match detail pages
  // (bt_played_matches_store), which most people never sync one-by-one - so as a fallback, any
  // match type with no exact crowd data gets an estimate instead, back-solved from the real gate
  // receipts already linked via the Club Diary + Fixtures (buildFinancialProjections) using the
  // same ticket-price model the rest of this page uses.
  const runJarvisAttendanceAnalysis = async () => {
    setJarvisAttendanceLoading(true);
    try {
      // Best-effort cloud pull: if the user is logged in and has matches saved to Firestore that
      // haven't made it into this browser's local cache yet, bring them down first.
      try {
        await syncMatchesFromFirestore();
      } catch (e) {
        console.warn('Jarvis: could not pull latest matches from Firestore, continuing with local cache:', e);
      }

      const currentTeamName = localStorage.getItem('bt_team_name');
      const allMatches: ParsedBattrickMatch[] = getStoredMatchesList();
      const homeMatches = currentTeamName
        ? allMatches.filter(m => m.homeTeam === currentTeamName)
        : allMatches;

      type BucketKey = 'fc' | 'od' | 't20' | 'cup' | 'friendly';
      const bucketOf = (type: string): BucketKey => {
        const t = type.toLowerCase();
        if (t.includes('first class') || t.includes('fc') || t === '3day') return 'fc';
        if (t.includes('twenty20') || t.includes('t20')) return 't20';
        if (t.includes('cup')) return 'cup';
        if (t.includes('friendly')) return 'friendly';
        return 'od';
      };

      // Pass 1: exact reported crowd counts, from individually-synced match pages.
      const exactBuckets: Record<BucketKey, number[]> = { fc: [], od: [], t20: [], cup: [], friendly: [] };
      homeMatches.forEach(m => {
        const crowdNum = m.crowd ? parseInt(String(m.crowd).replace(/,/g, ''), 10) : NaN;
        if (!Number.isFinite(crowdNum) || crowdNum <= 0) return;
        exactBuckets[bucketOf(m.matchType || '')].push(crowdNum);
      });

      // Pass 2: estimated headcount from real gate receipts, for any bucket exact data didn't
      // cover. Uses the same blended-price-per-seat model calculateGateReceipts() uses, inverted.
      const estimatedBuckets: Record<BucketKey, number[]> = { fc: [], od: [], t20: [], cup: [], friendly: [] };
      const capacity = stadium.capacity || 10000;
      const blendedPricePerSeat = capacity > 0
        ? ((stadium.terracing * terracingPrice) + (stadium.grass * grassPrice) + (stadium.seats * seatsPrice) + (stadium.boxes * boxesPrice)) / capacity
        : 0;

      if (blendedPricePerSeat > 0) {
        const playedFixtures = fixtures.some(f => f.section) ? fixtures.filter(f => f.section === 'previous') : fixtures;
        playedFixtures.forEach(f => {
          if (f.venue !== 'Home' || !f.matchId) return;
          const bucket = bucketOf(f.type || '');
          if (exactBuckets[bucket].length > 0) return; // exact data already covers this type
          const proj = projectionsByMatchId.get(f.matchId);
          const actual = proj?.actualGateReceipts;
          if (actual === undefined || actual <= 0) return;
          // Friendly and Cup gate receipts are split 50/50 in Battrick (see calculateGateReceipts),
          // so the raw revenue that would have set the crowd size is double the reported receipts.
          const lowerType = (f.type || '').toLowerCase();
          const impliedRawRevenue = (lowerType.includes('friendly') || lowerType.includes('cup')) ? actual * 2 : actual;
          const estimatedSeats = Math.round(impliedRawRevenue / blendedPricePerSeat);
          if (estimatedSeats > 0) estimatedBuckets[bucket].push(Math.min(capacity, estimatedSeats));
        });
      }

      const average = (arr: number[]) => arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
      const clampToCapacity = (n: number) => Math.max(0, Math.min(capacity, n));

      const resolved: Record<BucketKey, number | null> = {
        fc: average(exactBuckets.fc) ?? average(estimatedBuckets.fc),
        od: average(exactBuckets.od) ?? average(estimatedBuckets.od),
        t20: average(exactBuckets.t20) ?? average(estimatedBuckets.t20),
        cup: average(exactBuckets.cup) ?? average(estimatedBuckets.cup),
        friendly: average(exactBuckets.friendly) ?? average(estimatedBuckets.friendly),
      };

      if (resolved.fc !== null) setFcAttendanceSeats(clampToCapacity(resolved.fc));
      if (resolved.od !== null) setOdAttendanceSeats(clampToCapacity(resolved.od));
      if (resolved.t20 !== null) setT20AttendanceSeats(clampToCapacity(resolved.t20));
      if (resolved.cup !== null) setCupAttendanceSeats(clampToCapacity(resolved.cup));
      if (resolved.friendly !== null) setFriendlyAttendanceSeats(clampToCapacity(resolved.friendly));

      const totalSamples = Object.values(exactBuckets).reduce((a, b) => a + b.length, 0) + Object.values(estimatedBuckets).reduce((a, b) => a + b.length, 0);

      // Lock out the generic finances-based calibration effect now that at least one match
      // type has a real, Jarvis-derived figure - a later finances/stadium resync must never
      // silently overwrite it with the cruder single-ratio-curve guess again.
      if (totalSamples > 0) {
        setJarvisHasRun(true);
        try { localStorage.setItem('bt_jarvis_attendance_locked', 'true'); } catch {}
      }

      setJarvisAttendanceResult({
        homeGamesAnalyzed: totalSamples,
        sampleCounts: {
          fc: exactBuckets.fc.length, od: exactBuckets.od.length, t20: exactBuckets.t20.length,
          cup: exactBuckets.cup.length, friendly: exactBuckets.friendly.length,
        },
        estimatedCounts: {
          fc: estimatedBuckets.fc.length, od: estimatedBuckets.od.length, t20: estimatedBuckets.t20.length,
          cup: estimatedBuckets.cup.length, friendly: estimatedBuckets.friendly.length,
        },
        error: totalSamples === 0
          ? 'No home game data found yet — sync your Club Diary and Fixtures (Roster Sync tab) so Jarvis can estimate from real gate receipts, or sync individual match pages for exact crowd counts.'
          : undefined,
      });
    } finally {
      setJarvisAttendanceLoading(false);
    }
  };

  // Calibrate attendance % assumptions from REAL data: the club's actual last reported gate
  // receipts (finances.gateReceipts, straight from the synced Club Finances ledger) combined with
  // the club's actual stadium composition ("the draw") and current ticket prices. This replaces
  // the generic 60/85/95/80/25% sample guesses with a figure derived from what the club actually
  // earned at the gate, the moment real finance data is synced.
  useEffect(() => {
    // Jarvis's real per-match-type analysis always wins once it's run - this generic,
    // One-Day-only back-solve must not clobber it on a later finances/stadium resync.
    if (jarvisHasRun) return;
    if (finances && typeof finances.gateReceipts === 'number' && finances.gateReceipts > 0 && stadium.capacity > 0) {
      const maxPossibleRevenueAtFullHouse =
        (stadium.terracing * terracingPrice) +
        (stadium.grass * grassPrice) +
        (stadium.seats * seatsPrice) +
        (stadium.boxes * boxesPrice);

      if (maxPossibleRevenueAtFullHouse > 0) {
        // Battrick's most common home fixture type is One Day, so we treat the last reported
        // gate receipts as coming from a One Day match and back-solve the occupancy rate that
        // would have produced that exact real revenue figure.
        const impliedOccupancy = Math.min(1, Math.max(0.02, finances.gateReceipts / maxPossibleRevenueAtFullHouse));
        const impliedPct = Math.round(impliedOccupancy * 100);

        // Preserve the relative crowd-size shape Battrick clubs typically see across match types
        // (Twenty20 draws the biggest crowds, Friendlies the smallest), but rescale that whole
        // curve around this club's real, most-recently reported gate income instead of guessing.
        const RATIO = { fc: 0.706, od: 1.0, t20: 1.118, cup: 0.941, friendly: 0.294 };
        const seatsAt = (ratio: number) => Math.max(0, Math.min(stadium.capacity, Math.round(stadium.capacity * impliedOccupancy * ratio)));
        setFcAttendanceSeats(seatsAt(RATIO.fc));
        setOdAttendanceSeats(seatsAt(RATIO.od));
        setT20AttendanceSeats(seatsAt(RATIO.t20));
        setCupAttendanceSeats(seatsAt(RATIO.cup));
        setFriendlyAttendanceSeats(seatsAt(RATIO.friendly));

        setAttendanceCalibration({ impliedPct, sourceReceipts: finances.gateReceipts });
      }
    } else {
      setAttendanceCalibration(null);
    }
    // Deliberately excludes ticket price state: recalibrating only on a fresh finance/stadium sync
    // (not on every ticket-price keystroke) avoids fighting the user's own manual overrides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finances, stadium.capacity, stadium.terracing, stadium.grass, stadium.seats, stadium.boxes, jarvisHasRun]);

  // Venue toggle mapping for the projection weeks
  const [customVenues, setCustomVenues] = useState<Record<number, 'Home' | 'Away'>>({});
  // Match type overrides mapping for the projection weeks
  const [customTypes, setCustomTypes] = useState<Record<number, string>>({});
  // Opponent overrides mapping
  const [customOpponents, setCustomOpponents] = useState<Record<number, string>>({});

  const [showVariablesPanel, setShowVariablesPanel] = useState<boolean>(true);

  // Sync data from local storage
  const loadLocalStorageData = () => {
    const savedSquad = localStorage.getItem('bt_squad');
    if (savedSquad) {
      try {
        const parsed = JSON.parse(savedSquad);
        if (Array.isArray(parsed)) {
          setImportedPlayers(parsed);
        }
      } catch (e) {
        console.error('Error loading squad:', e);
      }
    } else {
      setImportedPlayers([]);
    }

    const savedStadium = localStorage.getItem('bt_stadium');
    if (savedStadium) {
      try {
        const parsed = JSON.parse(savedStadium) as StadiumConfig;
        if (parsed.capacity > 0) {
          setStadium(parsed);
        }
      } catch (e) {
        console.error('Error loading stadium:', e);
        setStadium({
          terracing: 6000,
          grass: 3000,
          seats: 800,
          boxes: 200,
          capacity: 10000
        });
      }
    } else {
      setStadium({
        terracing: 6000,
        grass: 3000,
        seats: 800,
        boxes: 200,
        capacity: 10000
      });
    }

    const savedFinances = localStorage.getItem('bt_finances');
    if (savedFinances) {
      try {
        const parsed = JSON.parse(savedFinances);
        setFinances(parsed);
      } catch (e) {
        console.error('Error loading finances:', e);
      }
    } else {
      setFinances(null);
    }

    const savedFixtures = localStorage.getItem('bt_fixtures');
    if (savedFixtures) {
      try {
        const parsed = JSON.parse(savedFixtures);
        if (Array.isArray(parsed)) {
          setFixtures(parsed);
        }
      } catch (e) {
        console.error('Error loading fixtures:', e);
      }
    } else {
      setFixtures([]);
    }

    const savedDiary = localStorage.getItem('bt_diary');
    if (savedDiary) {
      try {
        const parsed = JSON.parse(savedDiary);
        if (Array.isArray(parsed)) {
          setDiary(parsed);
        }
      } catch (e) {
        console.error('Error loading club diary:', e);
        setDiary([]);
      }
    } else {
      setDiary([]);
    }
  };

  useEffect(() => {
    loadLocalStorageData();

    const handleStorageChange = () => {
      loadLocalStorageData();
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Update default modeled states based on actual synced finances
  useEffect(() => {
    if (finances) {
      setCashVal(finances.cash || 0);
      setSponsorsVal((latestBill?.sponsorship && latestBill.sponsorship > 0 ? latestBill.sponsorship : finances.sponsorsIncome) || 0);
      setInterestVal(finances.interestReceived || 0);
      setStaffWagesVal((latestBill?.staffSalaries && latestBill.staffSalaries > 0 ? latestBill.staffSalaries : finances.staffWages) || 0);
      setSimPR(finances.prOfficers || 0);
      setSimFA(finances.finAdvisors || 0);
      setSimBat(finances.battingCoaches || 0);
      setSimBowl(finances.bowlingCoaches || 0);
      setSimField(finances.fieldingCoaches || 0);
      setSimKeep(finances.keepingCoaches || 0);
      setSimStam(finances.staminaCoaches || 0);
      setSimPsych(finances.psychologists || 0);
    }
  }, [finances, latestBill]);

  // Player Wages update based on official synced finances first, fallback to squad sum
  useEffect(() => {
    if (latestBill && latestBill.playerSalaries > 0) {
      setPlayerWagesVal(latestBill.playerSalaries);
    } else if (finances && finances.playerWages !== undefined && finances.playerWages > 0) {
      setPlayerWagesVal(finances.playerWages);
    } else if (importedPlayers.length > 0) {
      const sum = importedPlayers.reduce((acc, p) => acc + p.wage, 0);
      setPlayerWagesVal(sum);
    } else {
      setPlayerWagesVal(26850);
    }
  }, [importedPlayers, finances, latestBill]);

  // Set default interactive schedules
  useEffect(() => {
    const initialVenues: Record<number, 'Home' | 'Away'> = {};
    const initialTypes: Record<number, string> = {};
    const initialOpponents: Record<number, string> = {};

    // fixtures holds both already-played and upcoming matches (previous matches listed
    // first, matching the real page order) - only upcoming ones belong in a forward-looking
    // ledger. Fall back to the whole list if 'section' wasn't tagged (older synced data).
    for (let w = 1; w <= 16; w++) {
      const fixtureIdx = w - 1;
      if (upcomingFixtures[fixtureIdx]) {
        initialVenues[w] = isHomeFixture(upcomingFixtures[fixtureIdx], { teamId: getOwnTeamId(), teamName: getOwnTeamName() }).home ? 'Home' : 'Away';
        initialTypes[w] = upcomingFixtures[fixtureIdx].type || 'One Day';
        initialOpponents[w] = upcomingFixtures[fixtureIdx].opponent || 'Opponent Club';
      } else {
        initialVenues[w] = w % 2 === 1 ? 'Home' : 'Away';
        initialTypes[w] = w % 3 === 1 ? 'One Day' : w % 3 === 2 ? 'First Class' : 'Twenty20';
        initialOpponents[w] = `Club Match ${w}`;
      }
    }
    setCustomVenues(initialVenues);
    setCustomTypes(initialTypes);
    setCustomOpponents(initialOpponents);
  }, [fixtures]);

  // Reset interactive modeling sliders back to synced baseline
  const resetToSyncedFinances = () => {
    if (finances) {
      setCashVal(finances.cash || 0);
      setSponsorsVal((latestBill?.sponsorship && latestBill.sponsorship > 0 ? latestBill.sponsorship : finances.sponsorsIncome) || 0);
      setInterestVal(finances.interestReceived || 0);
      setStaffWagesVal((latestBill?.staffSalaries && latestBill.staffSalaries > 0 ? latestBill.staffSalaries : finances.staffWages) || 0);
      
      if (latestBill && latestBill.playerSalaries > 0) {
        setPlayerWagesVal(latestBill.playerSalaries);
      } else if (finances.playerWages !== undefined && finances.playerWages > 0) {
        setPlayerWagesVal(finances.playerWages);
      } else if (importedPlayers.length > 0) {
        const sum = importedPlayers.reduce((acc, p) => acc + p.wage, 0);
        setPlayerWagesVal(sum);
      } else {
        setPlayerWagesVal(26850);
      }
    } else {
      // Demo defaults
      setCashVal(4521850);
      setSponsorsVal(42500);
      setInterestVal(1250);
      setPlayerWagesVal(26850);
      setStaffWagesVal(7500);
    }

    // Reset pricing
    setTerracingPrice(15);
    setGrassPrice(21);
    setSeatsPrice(35);
    setBoxesPrice(120);

    // Reset attendance seat estimates: prefer Jarvis's real per-match-type analysis when it's
    // been run (leave those figures untouched - this reset is for the pricing/cash sliders, not
    // for throwing away real attendance history), then the gate-receipts-calibrated figures,
    // falling back to generic sample assumptions only when no real financial data is synced.
    if (jarvisHasRun) {
      // Leave fc/od/t20/cup/friendlyAttendanceSeats as-is - they already hold Jarvis's real figures.
    } else if (attendanceCalibration) {
      const RATIO = { fc: 0.706, od: 1.0, t20: 1.118, cup: 0.941, friendly: 0.294 };
      const seatsAt = (ratio: number) => Math.max(0, Math.min(stadium.capacity, Math.round((stadium.capacity * attendanceCalibration.impliedPct / 100) * ratio)));
      setFcAttendanceSeats(seatsAt(RATIO.fc));
      setOdAttendanceSeats(seatsAt(RATIO.od));
      setT20AttendanceSeats(seatsAt(RATIO.t20));
      setCupAttendanceSeats(seatsAt(RATIO.cup));
      setFriendlyAttendanceSeats(seatsAt(RATIO.friendly));
    } else {
      setFcAttendanceSeats(Math.round((stadium.capacity || 10000) * 0.60));
      setOdAttendanceSeats(Math.round((stadium.capacity || 10000) * 0.85));
      setT20AttendanceSeats(Math.round((stadium.capacity || 10000) * 0.95));
      setCupAttendanceSeats(Math.round((stadium.capacity || 10000) * 0.80));
      setFriendlyAttendanceSeats(Math.round((stadium.capacity || 10000) * 0.25));
    }

    // Reset venues to default synced schedule
    const initialVenues: Record<number, 'Home' | 'Away'> = {};
    const initialTypes: Record<number, string> = {};
    const initialOpponents: Record<number, string> = {};

    for (let w = 1; w <= 16; w++) {
      const fixtureIdx = w - 1;
      if (upcomingFixtures[fixtureIdx]) {
        initialVenues[w] = isHomeFixture(upcomingFixtures[fixtureIdx], { teamId: getOwnTeamId(), teamName: getOwnTeamName() }).home ? 'Home' : 'Away';
        initialTypes[w] = upcomingFixtures[fixtureIdx].type || 'One Day';
        initialOpponents[w] = upcomingFixtures[fixtureIdx].opponent || 'Opponent Club';
      } else {
        initialVenues[w] = w % 2 === 1 ? 'Home' : 'Away';
        initialTypes[w] = w % 3 === 1 ? 'One Day' : w % 3 === 2 ? 'First Class' : 'Twenty20';
        initialOpponents[w] = `Club Match ${w}`;
      }
    }
    setCustomVenues(initialVenues);
    setCustomTypes(initialTypes);
    setCustomOpponents(initialOpponents);
  };

  // Weekly Ground Maintenance cost in Battrick:
  // Terracing: £0.10/seat, Grass: £0.20/seat, Covered Seats: £0.50/seat, VIP Boxes: £10.00/box
  const weeklyMaintCost = (stadium.terracing * 0.10) + 
                          (stadium.grass * 0.20) + 
                          (stadium.seats * 0.50) + 
                          (stadium.boxes * 10.00);

  // Real, per-fixture financial projections built from the synced Club Diary (diary.asp),
  // correlated by exact matchId against played/upcoming fixtures. This gives actual gate
  // receipts for games already played, and historically-averaged (by venue+match type)
  // projections for games not yet played — real games mapped to real income, not a guess.
  const financialProjections = (diary.length > 0 && fixtures.length > 0)
    ? buildFinancialProjections(diary, fixtures)
    : [];
  const projectionsByMatchId = new Map(financialProjections.map(p => [p.matchId, p]));
  const realDataWeekCount = financialProjections.filter(p => p.actualGateReceipts !== undefined).length;

  // Helper to resolve attendance occupancy factor for a match type, derived from the
  // actual expected seats-filled figure for that type against total ground capacity.
  const getAttendanceRate = (type: string) => {
    const t = type.toLowerCase();
    const capacity = stadium.capacity || 1;
    const rateFor = (seats: number) => Math.max(0, Math.min(1, seats / capacity));
    if (t.includes('first class') || t.includes('fc') || t === '3day') return rateFor(fcAttendanceSeats);
    if (t.includes('twenty20') || t.includes('t20')) return rateFor(t20AttendanceSeats);
    if (t.includes('cup')) return rateFor(cupAttendanceSeats);
    if (t.includes('friendly')) return rateFor(friendlyAttendanceSeats);
    return rateFor(odAttendanceSeats); // Standard One Day/OD default
  };

  // Helper to calculate gate receipts based on game details and ticketing variables.
  // When `weekNum` still reflects the club's originally-synced fixture for that week (the
  // user hasn't overridden the opponent via the sliders below), and the Club Diary gives us
  // a real, matchId-correlated projection for that exact fixture, we use that real figure
  // directly instead of the attendance-rate estimate.
  const calculateGateReceipts = (isHome: boolean, matchType: string, weekNum?: number) => {
    if (!isHome) return 0;

    if (weekNum !== undefined) {
      const originalFixture = upcomingFixtures[weekNum - 1];
      const isUnmodified = !!originalFixture && customOpponents[weekNum] === (originalFixture.opponent || 'Opponent Club');
      if (isUnmodified && originalFixture.matchId) {
        const proj = projectionsByMatchId.get(originalFixture.matchId);
        if (proj && proj.projectedGateReceipts > 0) {
          return proj.projectedGateReceipts;
        }
      }
    }

    const rate = getAttendanceRate(matchType);
    const tSeats = Math.round(stadium.terracing * rate);
    const gSeats = Math.round(stadium.grass * rate);
    const cSeats = Math.round(stadium.seats * rate);
    const bSeats = Math.round(stadium.boxes * rate);

    const rawRevenue = (tSeats * terracingPrice) + 
                       (gSeats * grassPrice) + 
                       (cSeats * seatsPrice) + 
                       (bSeats * boxesPrice);

    // In Battrick, gate receipts for Friendly and Cup matches are split 50/50
    const lowerType = matchType.toLowerCase();
    if (lowerType.includes('friendly') || lowerType.includes('cup')) {
      return Math.round(rawRevenue * 0.5);
    }
    return Math.round(rawRevenue);
  };

  // Reports whether a given home week's gate figure came from real, matchId-correlated Club
  // Diary data (buildFinancialProjections) or from the Jarvis/ticket-price-based estimate -
  // mirrors calculateGateReceipts()'s own priority order exactly, so the table can show the
  // user which rows are grounded in actual history vs an estimate, instead of leaving every
  // row looking equally authoritative.
  const getGateReceiptsSource = (isHome: boolean, weekNum?: number): 'real' | 'estimated' | 'none' => {
    if (!isHome) return 'none';
    if (weekNum !== undefined) {
      const originalFixture = upcomingFixtures[weekNum - 1];
      const isUnmodified = !!originalFixture && customOpponents[weekNum] === (originalFixture.opponent || 'Opponent Club');
      if (isUnmodified && originalFixture.matchId) {
        const proj = projectionsByMatchId.get(originalFixture.matchId);
        if (proj && proj.projectedGateReceipts > 0) return 'real';
      }
    }
    return 'estimated';
  };

  // Helper to calculate projected total attendance headcount
  const calculateTotalAttendance = (matchType: string) => {
    const rate = getAttendanceRate(matchType);
    return Math.round(stadium.capacity * rate);
  };

  // --- CALCULATION FOR 16-WEEK CASHFLOW FORWARD LOOKING (WITH STAFF OPTIMIZERS) ---
  // Derived baseline for sponsors income (PR affects this)
  const currentPR = finances?.prOfficers || 0;
  const currentFA = finances?.finAdvisors || 0;
  const realSponsors = (latestBill?.sponsorship && latestBill.sponsorship > 0 ? latestBill.sponsorship : finances?.sponsorsIncome) || 0;
  const baseSponsorsIncome = finances ? (realSponsors / (1 + 0.03 * currentPR)) : sponsorsVal;
  
  // Simulated Sponsors Income per week
  const simSponsorsIncome = baseSponsorsIncome * (1 + 0.03 * simPR);
  const currentSponsorsIncome = baseSponsorsIncome * (1 + 0.03 * currentPR);

  // Derived baseline for staff wages
  // Staff salaries are computed at £1,250 per week per staff member
  const currentOtherStaffCount = finances
    ? (finances.bowlingCoaches || 0) + 
      (finances.battingCoaches || 0) + 
      (finances.fieldingCoaches || 0) + 
      (finances.keepingCoaches || 0) + 
      (finances.staminaCoaches || 0) + 
      (finances.psychologists || 0)
    : Math.max(0, Math.round(staffWagesVal / 1250) - currentPR - currentFA);

  const currentStaffCount = currentOtherStaffCount + currentPR + currentFA;
  // Real staff bill from the ledger when we have it (the £1,250 x headcount figure is only a fallback),
  // then simulate just the PR/FA change on top of it.
  const realStaffBill = latestBill && latestBill.staffSalaries > 0 ? latestBill.staffSalaries : (finances?.staffWages || 0);
  const currentStaffWages = realStaffBill > 0 ? realStaffBill : currentStaffCount * 1250;
  const simStaffWages = Math.max(0, currentStaffWages + ((simPR - currentPR) + (simFA - currentFA)) * 1250);

  // Real calendar weeks: Battrick bills wages, staff, maintenance and sponsors ONCE PER WEEK, but
  // a week can hold several fixtures (and some weeks none). Each row here is a fixture, so
  // fixed costs/income are charged for the number of real weeks elapsed since the previous row,
  // not once per fixture. Without fixture dates every row counts as one week (old behaviour).
  const weeksChargedFor = (weekNum: number, prevIdx: number | null) => {
    const f = upcomingFixtures[weekNum - 1];
    const idx = getBattrickWeekIndex(f?.date);
    if (idx == null) return { idx: prevIdx == null ? null : prevIdx + 1, weeks: 1 };
    if (prevIdx == null) return { idx, weeks: 1 };
    return { idx, weeks: Math.max(0, idx - prevIdx) };
  };

  // Real weekly ground maintenance from the synced finances ledger when we have it;
  // the per-seat estimate is only a fallback.
  const realMaint = finances?.groundMaintenance && finances.groundMaintenance > 0 ? finances.groundMaintenance : weeklyMaintCost;
  // Interest: use the rate/cap derived from real billing history when available.
  // interestRate is the club's CURRENT rate (it already includes today's Financial Advisors), so the
  // FA slider adds/removes 0.05% per advisor relative to that. interestCap is a cap on the interest
  // PAID in pounds - it must never be applied to the bank balance.
  const interestFor = (cash: number, fa: number) => {
    const od = interestModel.overdraftRate;
    const rate = interestModel.interestRate;
    if (cash < 0 && od && od > 0) {
      return -Math.floor(Math.abs(cash) * od); // overdraft interest is paid, not earned
    }
    if (rate && rate > 0) {
      const adjRate = Math.max(0, rate + 0.0005 * (fa - currentFA));
      const raw = Math.floor(Math.max(0, cash) * adjRate);
      return interestModel.interestCap && interestModel.interestCap > 0 ? Math.min(raw, interestModel.interestCap) : raw;
    }
    return Math.floor(Math.max(0, Math.min(10000000, cash)) * (0.0005 + 0.0005 * fa));
  };

  // 1. Calculate main simulated ledger week-by-week
  let runningCash = cashVal;
  let prevWeekIdx: number | null = null;
  const projectionData = Array.from({ length: 16 }, (_, idx) => {
    const weekNum = idx + 1;
    const wk = weeksChargedFor(weekNum, prevWeekIdx);
    prevWeekIdx = wk.idx;
    const wc = wk.weeks;
    const isHome = customVenues[weekNum] === 'Home';
    const matchType = customTypes[weekNum] || 'One Day';
    const opponent = customOpponents[weekNum] || `Opponent ${weekNum}`;
    
    // Revenue parameters (Sponsors and interest update dynamically based on staff and reserves)
    const sponsors = simSponsorsIncome * wc;
    const gate = calculateGateReceipts(isHome, matchType, weekNum);
    const gateSource = getGateReceiptsSource(isHome, weekNum);
    const interest = interestFor(runningCash, simFA) * wc;
    const totalRev = sponsors + gate + interest;

    // Expense parameters
    const players = playerWagesVal * wc;
    const staff = simStaffWages * wc;
    const maintenance = realMaint * wc;
    const totalExp = players + staff + maintenance;

    const net = totalRev - totalExp;
    const startingCash = runningCash;
    runningCash += net;
    const projectedCash = runningCash;

    return {
      week: weekNum,
      weeksCharged: wc,
      isHome,
      opponent,
      type: matchType,
      fixture: `${matchType} vs ${opponent}`,
      sponsors,
      gateSource,
      gate,
      interest,
      revenue: totalRev,
      expenses: totalExp,
      maintenance,
      net,
      startingCash,
      projectedCash,
    };
  });

  const ledgerData = projectionData;

  // 2. Calculate comparison baseline (with current non-simulated staff counts)
  let runningCashCurrent = cashVal;
  let prevWeekIdxCur: number | null = null;
  const currentProjectionData = Array.from({ length: 16 }, (_, idx) => {
    const weekNum = idx + 1;
    const wk = weeksChargedFor(weekNum, prevWeekIdxCur);
    prevWeekIdxCur = wk.idx;
    const wc = wk.weeks;
    const isHome = customVenues[weekNum] === 'Home';
    const matchType = customTypes[weekNum] || 'One Day';
    
    const sponsors = currentSponsorsIncome * wc;
    const gate = calculateGateReceipts(isHome, matchType, weekNum);
    const interest = interestFor(runningCashCurrent, currentFA) * wc;
    const totalRev = sponsors + gate + interest;

    const players = playerWagesVal * wc;
    const staff = currentStaffWages * wc;
    const maintenance = realMaint * wc;
    const totalExp = players + staff + maintenance;

    const net = totalRev - totalExp;
    runningCashCurrent += net;

    return {
      week: weekNum,
      net,
      projectedCash: runningCashCurrent
    };
  });

  // Compute aggregate planning metrics
  const totalSeasonNet = ledgerData.reduce((acc, row) => acc + row.net, 0);
  const projectedEndingCash = ledgerData[ledgerData.length - 1]?.projectedCash || cashVal;
  const homeGamesCount = ledgerData.filter((r) => r.isHome).length;
  const awayGamesCount = ledgerData.filter((r) => !r.isHome).length;
  const forecastWeeks = Math.max(1, ledgerData.reduce((acc, r: any) => acc + (r.weeksCharged ?? 1), 0));
  const avgWeeklyCashflow = totalSeasonNet / forecastWeeks;
  // Real average home-game gate receipts, derived from the same real/
  // estimated-hierarchy ledger shown everywhere else on this page (diary data
  // when available, Jarvis-derived attendance otherwise) - this is the one
  // source of truth for "average gate receipts", replacing the disconnected
  // hardcoded £48,000 fallback and the single-week "last reported" figure
  // that used to be mislabeled as an average in the Weekly Ledger card.
  const avgHomeGate = homeGamesCount > 0
    ? ledgerData.filter(r => r.isHome).reduce((sum, r) => sum + r.gate, 0) / homeGamesCount
    : 0;
  // "This week" = the very next projected week in the ledger (week 1), so the
  // Weekly Ledger card always reflects the correct venue (home vs away) and
  // never silently shows gate income on an away week.
  const thisWeek = ledgerData[0];

  // --- COMPUTE AI RECOMMENDATIONS AND METRICS ---
  const getFinancialRecommendations = () => {
    const recs = [];
    const totalWages = playerWagesVal + staffWagesVal + weeklyMaintCost;
    const sponsorsAndInterest = sponsorsVal + interestVal;
    
    // Calculate typical away week net loss
    const awayWeekLoss = totalWages - sponsorsAndInterest;
    // Calculate survive weeks
    const weeksCushion = awayWeekLoss > 0 ? cashVal / awayWeekLoss : Infinity;

    // 1. Staff wages recommendation
    if (staffWagesVal > 15000) {
      recs.push({
        id: 'staff-trim',
        type: 'warning',
        title: 'High Staff Overheads',
        desc: `Your weekly staff salaries (£${staffWagesVal.toLocaleString()}) represent a significant cash drain. Review your backroom staff; dismissing redundant coaches or PR officers can save valuable weekly capital.`,
        action: 'Trimming backroom staff'
      });
    }

    // 2. Roster Over-scaling Check (avgHomeGate is computed once above, from
    // the same real/estimated ledger data used everywhere else on this page)
    if (playerWagesVal > sponsorsVal + (avgHomeGate / 2)) {
      recs.push({
        id: 'wage-deficit',
        type: 'danger',
        title: 'Structural Wage Deficit',
        desc: `Your player salaries (£${playerWagesVal.toLocaleString()}) exceed your typical weekly recurring revenues (Sponsors + average home ticket sales). Your team depends on away week savings to stay afloat. Consider trading older, high-wage players or trimming secondary squad reserves.`,
        action: 'Rationalize roster size'
      });
    } else if (playerWagesVal > 35000) {
      recs.push({
        id: 'high-skill-scale',
        type: 'info',
        title: 'Exponential Wage Warning',
        desc: `At superb skill levels and above, player wages scale exponentially. Make sure your highest-paid players are performing as crucial match-winners, rather than bench-warming.`,
        action: 'Review high-wage players'
      });
    }

    // 3. Cash cushion warning
    if (weeksCushion < 4) {
      recs.push({
        id: 'critical-cash',
        type: 'danger',
        title: 'Critical Away-Week Cushion',
        desc: `Your bank capital can support only ${weeksCushion.toFixed(1)} consecutive Away weeks of losses. If your fixtures deliver several Away games in a row, you face a severe cash crunch. Reduce your player salaries immediately.`,
        action: 'Raise emergency funds / Sell players'
      });
    } else if (weeksCushion < 8) {
      recs.push({
        id: 'low-cash-cushion',
        type: 'warning',
        title: 'Modest Cash Cushion',
        desc: `Your current cash cushion is ${weeksCushion.toFixed(1)} Away weeks. To safeguard against long periods of Away games, aim to build reserves supporting at least 8-10 weeks of wages.`,
        action: 'Build reserves reserve'
      });
    }

    // 4. Stadium expansion potential
    if (finances && finances.members > 1000 && avgHomeGate < 50000 && cashVal > 750000) {
      recs.push({
        id: 'stadium-potential',
        type: 'success',
        title: 'Stadium Revenue Potential',
        desc: `With ${finances.members.toLocaleString()} club members and healthy cash reserves, your stadium ticket yield is a bottleneck. Expanding seating according to optimal ratios will directly raise your ticket revenue to support your squad.`,
        action: 'Invest in seating expansion'
      });
    }

    // Default healthy feedback
    if (recs.length === 0) {
      recs.push({
        id: 'all-healthy',
        type: 'success',
        title: 'Excellent Financial Health',
        desc: 'Your weekly expenses are perfectly supported by your recurring sponsors and gate revenue. Your cash cushion is safe, and your club is in a strong position to invest in trainees.',
        action: 'Maintain current budget'
      });
    }

    return recs;
  };

  const recommendations = getFinancialRecommendations();

  return (
    <div className="flex flex-col gap-6 animate-fadeIn" id="wage-and-finance-view">
      
      {/* Sub-tab Selection Header */}
      <div className="flex border-b border-slate-200 bg-white p-1 rounded-xl shadow-sm gap-2">
        <button
          onClick={() => setSubTab('forecast')}
          className={`flex-1 py-3 text-xs font-bold transition flex items-center justify-center gap-2 rounded-lg cursor-pointer ${
            subTab === 'forecast' 
              ? 'bg-blue-50 text-blue-700 border border-blue-100/60' 
              : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
          }`}
        >
          <BarChart3 className="w-4.5 h-4.5" />
          Financial Projections & Cashflow Forecast
        </button>
        <button
          onClick={() => setSubTab('health')}
          className={`flex-1 py-3 text-xs font-bold transition flex items-center justify-center gap-2 rounded-lg cursor-pointer ${
            subTab === 'health' 
              ? 'bg-blue-50 text-blue-700 border border-blue-100/60' 
              : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
          }`}
        >
          <Shield className="w-4.5 h-4.5" />
          Club Health & Backroom Staff Audit
        </button>
      </div>

      {subTab === 'forecast' ? (
        <>
          {/* Synchronized Notice Banner */}
          <div>
            {!finances ? (
              <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-indigo-950 shadow-sm">
                <Info className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block mb-0.5">Using Sandbox Finance Baseline</span>
                  <span className="leading-relaxed">To view your actual club projections, go to the <strong className="text-indigo-900">Roster Sync</strong> tab and paste your Club Finances ledger. Showing a standard Battrick club scenario below for planning.</span>
                </div>
              </div>
            ) : financialProjections.length > 0 ? (
              <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-950 shadow-sm">
                <Shield className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block mb-0.5">Club Diary Synced — Real Per-Fixture Income!</span>
                  <span className="leading-relaxed">
                    Cash, sponsors, interest, and wages come from your synced ledger. Gate receipts below are mapped directly to your{' '}
                    <strong>Club Diary</strong> (diary.asp) — <strong>{realDataWeekCount}</strong> of the fixtures shown already have their
                    <strong> actual</strong> reported gate receipts, and the rest use a historical average from real games you've played at that
                    venue/match type, rather than a generic guess. If you change a week's opponent, venue, or type below, that week falls back to
                    the ticket-price/occupancy estimate since there's no matching real result for a hypothetical fixture.
                  </span>
                </div>
              </div>
            ) : attendanceCalibration ? (
              <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-950 shadow-sm">
                <Shield className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block mb-0.5">Club Financial Ledger & Roster Synced — Attendance Calibrated!</span>
                  <span className="leading-relaxed">
                    Cash, sponsors, interest, and wages are pulled directly from your synced ledger. Attendance rates below have also been calibrated
                    from your <strong>actual last reported gate receipts of £{attendanceCalibration.sourceReceipts.toLocaleString()}</strong> against
                    your real stadium's seating draw (£{terracingPrice}/£{grassPrice}/£{seatsPrice}/£{boxesPrice} pricing) — implying roughly{' '}
                    <strong>{attendanceCalibration.impliedPct}%</strong> occupancy for a standard One Day fixture, rather than a generic guess.{' '}
                    For real per-fixture gate receipts instead of an estimate, sync your <strong>Club Diary</strong> from the Roster Sync tab.
                  </span>
                </div>
              </div>
            ) : (
              <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-950 shadow-sm">
                <Shield className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block mb-0.5">Club Financial Ledger & Roster Synced!</span>
                  <span className="leading-relaxed">
                    Cash, sponsors, interest, and wages are pulled directly from your synced ledger. Your last reported gate receipts were £0 (likely an Away
                    week), so attendance rates below are still standard planning assumptions — customize ticket prices and ground occupancy to match your club!
                  </span>
                </div>
              </div>
            )}
          </div>

      {/* Season Financial Summary - the club's actual season-to-date ledger, straight from
          the Account Summary at the top of finances.asp (not a projection). */}
      {finances?.seasonClosingBalance !== undefined && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-display font-bold text-sm text-slate-800 flex items-center gap-2">
              <Landmark className="w-5 h-5 text-indigo-600" />
              Season Financial Summary{finances.seasonNumber ? ` — Season ${finances.seasonNumber}` : ''}{finances.seasonLabel ? ` (${finances.seasonLabel})` : ''}
              {finances.seasonNumber !== undefined && finances.seasonNumber < getSeasonPositionNow().season && (
                <span className="ml-2 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                  last season: sync your finances
                </span>
              )}
            </h3>
            <span className="text-[10px] font-mono text-slate-400 uppercase">From your synced Finances ledger</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
            <div className="bg-slate-50 rounded-lg p-3">
              <span className="text-[10px] text-slate-400 font-bold uppercase block font-mono">Opening Balance</span>
              <span className="font-mono text-sm font-bold text-slate-700">£{(finances.seasonOpeningBalance ?? 0).toLocaleString()}</span>
            </div>
            <div className="bg-emerald-50 rounded-lg p-3">
              <span className="text-[10px] text-emerald-500 font-bold uppercase block font-mono">Payments In</span>
              <span className="font-mono text-sm font-bold text-emerald-700">+£{(finances.seasonPaymentsIn ?? 0).toLocaleString()}</span>
            </div>
            <div className="bg-rose-50 rounded-lg p-3">
              <span className="text-[10px] text-rose-500 font-bold uppercase block font-mono">Payments Out</span>
              <span className="font-mono text-sm font-bold text-rose-700">-£{(finances.seasonPaymentsOut ?? 0).toLocaleString()}</span>
            </div>
            <div className={`rounded-lg p-3 ${(finances.seasonProfitLoss ?? 0) >= 0 ? 'bg-emerald-50' : 'bg-rose-50'}`}>
              <span className={`text-[10px] font-bold uppercase block font-mono ${(finances.seasonProfitLoss ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>Profit / Loss</span>
              <span className={`font-mono text-sm font-bold ${(finances.seasonProfitLoss ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {(finances.seasonProfitLoss ?? 0) >= 0 ? '+' : ''}£{(finances.seasonProfitLoss ?? 0).toLocaleString()}
              </span>
            </div>
            <div className={`rounded-lg p-3 ${(finances.seasonClosingBalance ?? 0) >= 0 ? 'bg-indigo-50' : 'bg-rose-50'}`}>
              <span className={`text-[10px] font-bold uppercase block font-mono ${(finances.seasonClosingBalance ?? 0) >= 0 ? 'text-indigo-500' : 'text-rose-500'}`}>Current Balance</span>
              <span className={`font-mono text-sm font-bold ${(finances.seasonClosingBalance ?? 0) >= 0 ? 'text-indigo-700' : 'text-rose-700'}`}>
                £{(finances.seasonClosingBalance ?? 0).toLocaleString()}
              </span>
            </div>
          </div>
          {(finances.seasonClosingBalance ?? 0) < 0 && (
            <div className="mt-3 flex items-start gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg p-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Your club is currently overdrawn. The forecast below projects when this recovers based on upcoming fixtures, wages, and maintenance.</span>
            </div>
          )}
        </div>
      )}

      {/* Key Summary Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block font-mono">Current Reserves</span>
            <span className="font-mono text-lg font-bold text-slate-800">£{cashVal.toLocaleString()}</span>
          </div>
          <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
            <Landmark className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block font-mono">Projected Season Net</span>
            <span className={`font-mono text-lg font-bold ${totalSeasonNet >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
              {totalSeasonNet >= 0 ? '+' : ''}£{totalSeasonNet.toLocaleString()}
            </span>
          </div>
          <div className={`p-2 rounded-lg ${totalSeasonNet >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
            {totalSeasonNet >= 0 ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownRight className="w-5 h-5" />}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block font-mono">Ending Bank Balance</span>
            <span className={`font-mono text-lg font-bold ${projectedEndingCash >= cashVal ? 'text-emerald-600' : 'text-indigo-600'}`}>
              £{projectedEndingCash.toLocaleString()}
            </span>
          </div>
          <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block font-mono">Venues Balance</span>
            <span className="font-mono text-sm font-bold text-slate-700">
              {homeGamesCount} Home / {awayGamesCount} Away
            </span>
          </div>
          <div className="p-2 bg-slate-100 text-slate-600 rounded-lg">
            <Calendar className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Interactive Stadium Variables & Ticket Pricing Control Area (Requested!) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <button 
          onClick={() => setShowVariablesPanel(!showVariablesPanel)}
          className="w-full flex justify-between items-center font-display font-bold text-sm text-slate-800"
        >
          <span className="flex items-center gap-2">
            <Settings2 className="w-5 h-5 text-indigo-600" />
            Ground Attendance & Ticket Pricing Variables
          </span>
          {showVariablesPanel ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>

        {showVariablesPanel && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 mt-5 pt-4 border-t border-slate-100">
            {/* Ticket Prices Columns */}
            <div className="md:col-span-6 flex flex-col gap-4 text-xs">
              <h4 className="font-mono text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Interactive Ticket Pricing (£ per seat)</h4>
              
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Terracing (Standing)</label>
                  <input
                    type="number"
                    value={terracingPrice}
                    onChange={(e) => setTerracingPrice(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded text-slate-800 outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Grass Banks (Uncovered)</label>
                  <input
                    type="number"
                    value={grassPrice}
                    onChange={(e) => setGrassPrice(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded text-slate-800 outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Covered Seats</label>
                  <input
                    type="number"
                    value={seatsPrice}
                    onChange={(e) => setSeatsPrice(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded text-slate-800 outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Executive Boxes (VIP)</label>
                  <input
                    type="number"
                    value={boxesPrice}
                    onChange={(e) => setBoxesPrice(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded text-slate-800 outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-bold"
                  />
                </div>
              </div>
            </div>

            {/* Attendance occupancy — real seat counts, not percentages */}
            <div className="md:col-span-6 flex flex-col gap-4 text-xs">
              <div className="flex items-center justify-between gap-2 mb-1">
                <h4 className="font-mono text-[10px] font-bold text-slate-400 uppercase tracking-wider">Estimated Attendance by Game Type (Seats)</h4>
                <button
                  type="button"
                  onClick={runJarvisAttendanceAnalysis}
                  disabled={jarvisAttendanceLoading}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-[10px] font-bold rounded-lg shadow-sm transition-colors shrink-0"
                  title="Have Jarvis average your actual home-game crowd history per match type"
                >
                  {jarvisAttendanceLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Bot className="w-3.5 h-3.5" />
                  )}
                  Ask Jarvis
                </button>
              </div>

              {jarvisAttendanceResult && (
                <div className={`rounded-xl p-3 flex items-start gap-2 text-[11px] leading-relaxed ${jarvisAttendanceResult.error ? 'bg-amber-50 border border-amber-100 text-amber-900' : 'bg-indigo-50 border border-indigo-100 text-indigo-950'}`}>
                  <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    {jarvisAttendanceResult.error ? (
                      <span>{jarvisAttendanceResult.error}</span>
                    ) : (
                      <>
                        <span className="font-bold block mb-0.5">Jarvis analyzed {jarvisAttendanceResult.homeGamesAnalyzed} synced home game{jarvisAttendanceResult.homeGamesAnalyzed === 1 ? '' : 's'}.</span>
                        <span>
                          {(['fc', 'od', 't20', 'cup', 'friendly'] as const)
                            .map(k => {
                              const exact = jarvisAttendanceResult.sampleCounts[k];
                              const est = jarvisAttendanceResult.estimatedCounts[k];
                              const label = k.toUpperCase();
                              if (exact > 0) return `${label}: ${exact} exact`;
                              if (est > 0) return `${label}: ${est} estimated from gate receipts`;
                              return `${label}: no data`;
                            })
                            .join(' · ')}
                          . Types with no data keep their prior value.
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}
              
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-slate-600">First Class (FC)</span>
                    <span className="font-mono text-indigo-600 font-bold">{fcAttendanceSeats.toLocaleString()} seats</span>
                  </div>
                  <input
                    type="range" min="0" max={stadium.capacity || 10000} step="50"
                    value={fcAttendanceSeats}
                    onChange={(e) => setFcAttendanceSeats(parseInt(e.target.value))}
                    className="w-full h-1 bg-slate-100 rounded accent-indigo-600 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-slate-600">One Day (OD)</span>
                    <span className="font-mono text-indigo-600 font-bold">{odAttendanceSeats.toLocaleString()} seats</span>
                  </div>
                  <input
                    type="range" min="0" max={stadium.capacity || 10000} step="50"
                    value={odAttendanceSeats}
                    onChange={(e) => setOdAttendanceSeats(parseInt(e.target.value))}
                    className="w-full h-1 bg-slate-100 rounded accent-indigo-600 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-slate-600">Twenty20 (T20)</span>
                    <span className="font-mono text-indigo-600 font-bold">{t20AttendanceSeats.toLocaleString()} seats</span>
                  </div>
                  <input
                    type="range" min="0" max={stadium.capacity || 10000} step="50"
                    value={t20AttendanceSeats}
                    onChange={(e) => setT20AttendanceSeats(parseInt(e.target.value))}
                    className="w-full h-1 bg-slate-100 rounded accent-indigo-600 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-slate-600">Cup Matches</span>
                    <span className="font-mono text-indigo-600 font-bold">{cupAttendanceSeats.toLocaleString()} seats</span>
                  </div>
                  <input
                    type="range" min="0" max={stadium.capacity || 10000} step="50"
                    value={cupAttendanceSeats}
                    onChange={(e) => setCupAttendanceSeats(parseInt(e.target.value))}
                    className="w-full h-1 bg-slate-100 rounded accent-indigo-600 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-slate-600">Friendlies</span>
                    <span className="font-mono text-indigo-600 font-bold">{friendlyAttendanceSeats.toLocaleString()} seats</span>
                  </div>
                  <input
                    type="range" min="0" max={stadium.capacity || 10000} step="50"
                    value={friendlyAttendanceSeats}
                    onChange={(e) => setFriendlyAttendanceSeats(parseInt(e.target.value))}
                    className="w-full h-1 bg-slate-100 rounded accent-indigo-600 cursor-pointer"
                  />
                </div>

                <div className="bg-slate-50 border border-slate-150 p-2.5 rounded text-[10px] text-slate-500 flex flex-col justify-center leading-normal">
                  <span className="font-semibold text-slate-700">Stadium Maintenance:</span>
                  <span>£{weeklyMaintCost.toLocaleString()} paid every week</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" id="cashflow-planner-panel">
        
        {/* Left Column: Financial Modeling Parameters & Recommendations */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          
          {/* Scenario Modeling Parameters */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display font-bold text-sm text-slate-800 flex items-center gap-1.5 font-mono">
                <Scale className="w-4 h-4 text-indigo-600" />
                Scenario Modeling
              </h3>
              <button
                onClick={resetToSyncedFinances}
                className="text-[10px] font-semibold font-mono text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded transition cursor-pointer"
              >
                Reset to Synced
              </button>
            </div>

            <div className="flex flex-col gap-4 text-xs">
              {/* Initial bank cash */}
              <div className="flex flex-col gap-1">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-600">Starting Cash (Bank Capital)</span>
                  <span className="font-mono font-bold text-indigo-600">£{cashVal.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="10000000"
                  step="100000"
                  value={cashVal}
                  onChange={(e) => setCashVal(parseInt(e.target.value))}
                  className="w-full h-1 bg-slate-100 rounded accent-indigo-600 cursor-pointer"
                />
              </div>

              {/* Sponsors income */}
              <div className="flex flex-col gap-1 mt-1">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-600">Weekly Sponsors Income</span>
                  <span className="font-mono font-bold text-emerald-600">£{sponsorsVal.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="150000"
                  step="2500"
                  value={sponsorsVal}
                  onChange={(e) => setSponsorsVal(parseInt(e.target.value))}
                  className="w-full h-1 bg-slate-100 rounded accent-emerald-600 cursor-pointer"
                />
              </div>

              {/* Weekly Player wages */}
              <div className="flex flex-col gap-1 mt-1">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-600">
                    Squad Wages 
                    {finances?.playerWages ? (
                      <span className="ml-1.5 text-[9px] text-emerald-600 font-bold bg-emerald-50 px-1 rounded font-sans">Synced Expenses</span>
                    ) : importedPlayers.length > 0 ? (
                      <span className="ml-1.5 text-[9px] text-indigo-600 font-bold bg-indigo-50 px-1 rounded font-sans font-medium">Roster Sum</span>
                    ) : null}
                  </span>
                  <span className="font-mono font-bold text-rose-600">£{playerWagesVal.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="150000"
                  step="2500"
                  value={playerWagesVal}
                  onChange={(e) => setPlayerWagesVal(parseInt(e.target.value))}
                  className="w-full h-1 bg-slate-100 rounded accent-rose-600 cursor-pointer"
                />
              </div>

              {/* Staff wages */}
              <div className="flex flex-col gap-1 mt-1">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-600">Weekly Staff Salaries</span>
                  <span className="font-mono font-bold text-rose-600">£{staffWagesVal.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="50000"
                  step="1000"
                  value={staffWagesVal}
                  onChange={(e) => setStaffWagesVal(parseInt(e.target.value))}
                  className="w-full h-1 bg-slate-100 rounded accent-rose-600 cursor-pointer"
                />
              </div>

              {/* Interest received */}
              <div className="flex flex-col gap-1 mt-1">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-600">Weekly Interest Received</span>
                  <span className="font-mono font-bold text-emerald-600">£{interestVal.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="10000"
                  step="250"
                  value={interestVal}
                  onChange={(e) => setInterestVal(parseInt(e.target.value))}
                  className="w-full h-1 bg-slate-100 rounded accent-emerald-600 cursor-pointer"
                />
              </div>
            </div>

            {/* Cyclical Profit Explanation block */}
            <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-3 text-slate-600 text-xs flex gap-2.5 leading-relaxed shadow-inner">
              <Info className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <strong className="text-indigo-950 font-bold block mb-0.5">Battrick Finances Logic:</strong>
                Ticket sales (Gate receipts) are earned during Home matches. Away game weeks yield negative balances since salaries are paid weekly but gate receipts are 0! Friendlies & Cup matches split gate receipts 50/50.
              </div>
            </div>
          </div>

          {/* Club Financial Diagnostics & Recommendations Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="font-display font-bold text-sm text-slate-800 flex items-center gap-1.5 font-mono">
                <Award className="w-4 h-4 text-emerald-600" />
                Financial Diagnostics
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">Customized advice based on your current expenses & income</p>
            </div>

            <div className="flex flex-col gap-3">
              {recommendations.map((rec) => {
                const isDanger = rec.type === 'danger';
                const isWarning = rec.type === 'warning';
                const isSuccess = rec.type === 'success';

                let iconColor = 'text-sky-500 bg-sky-50 border-sky-100';
                let iconElement = <Info className="w-4 h-4" />;

                if (isDanger) {
                  iconColor = 'text-rose-600 bg-rose-50 border-rose-100';
                  iconElement = <AlertTriangle className="w-4 h-4" />;
                } else if (isWarning) {
                  iconColor = 'text-amber-600 bg-amber-50 border-amber-100';
                  iconElement = <AlertTriangle className="w-4 h-4" />;
                } else if (isSuccess) {
                  iconColor = 'text-emerald-600 bg-emerald-50 border-emerald-100';
                  iconElement = <CheckCircle className="w-4 h-4" />;
                }

                return (
                  <div key={rec.id} className="border border-slate-100 rounded-xl p-3 bg-slate-50/60 hover:bg-slate-50 transition flex gap-3 items-start">
                    <div className={`p-1.5 rounded-lg border shrink-0 mt-0.5 ${iconColor}`}>
                      {iconElement}
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-display font-extrabold text-slate-800 text-[11px] font-sans">{rec.title}</span>
                      <p className="text-[10px] text-slate-500 leading-relaxed font-sans">{rec.desc}</p>
                      {rec.action && (
                        <div className="flex items-center gap-1.5 mt-1.5 text-[9px] font-mono font-bold text-slate-400 uppercase tracking-wider">
                          <span>Action:</span>
                          <span className={isDanger ? 'text-rose-600' : isWarning ? 'text-amber-600' : isSuccess ? 'text-emerald-600' : 'text-indigo-600'}>
                            {rec.action}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

        </div>

        {/* Right Column: Recharts Graphs & 16-Week Ledger */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          
          {/* Charts Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <h4 className="font-display font-bold text-xs text-slate-700 uppercase tracking-wider flex items-center gap-1 font-mono">
                <LineIcon className="w-3.5 h-3.5 text-indigo-600" />
                Bank Reserves Projection
              </h4>
              <div className="h-[200px] w-full mt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={ledgerData} margin={{ top: 5, right: 5, left: -20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="week" stroke="#94a3b8" fontSize={10} tickLine={false} />
                    <YAxis 
                      stroke="#94a3b8" 
                      fontSize={9} 
                      tickLine={false} 
                      axisLine={false}
                      tickFormatter={(v) => `£${(v / 1000000).toFixed(2)}M`}
                    />
                    <Tooltip 
                      formatter={(value: any) => [`£${Number(value).toLocaleString()}`, 'Bank Balance']}
                      labelFormatter={(label) => `Week ${label}`}
                    />
                    <Line 
                      type="monotone" 
                      dataKey="projectedCash" 
                      stroke="#4f46e5" 
                      strokeWidth={2} 
                      dot={{ r: 2.5, strokeWidth: 1 }} 
                      activeDot={{ r: 4 }} 
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h4 className="font-display font-bold text-xs text-slate-700 uppercase tracking-wider flex items-center gap-1 font-mono">
                <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                Net Weekly Income/Loss
              </h4>
              <div className="h-[200px] w-full mt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={ledgerData} margin={{ top: 5, right: 5, left: -20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="week" stroke="#94a3b8" fontSize={10} tickLine={false} />
                    <YAxis 
                      stroke="#94a3b8" 
                      fontSize={9} 
                      tickLine={false} 
                      axisLine={false}
                      tickFormatter={(v) => `${v >= 0 ? '+' : ''}£${(v / 1000).toFixed(0)}k`}
                    />
                    <Tooltip 
                      formatter={(value: any) => [`£${Number(value).toLocaleString()}`, 'Net Flow']}
                      labelFormatter={(label) => `Week ${label}`}
                    />
                    <Bar dataKey="net" radius={[2, 2, 0, 0]}>
                      {ledgerData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.net >= 0 ? '#10b981' : '#f43f5e'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* 🎯 4-Week Week-by-Week Cashflow Progression & Dynamic Staff Optimizer (User Requested) */}
          <div className="bg-slate-900 text-white rounded-xl p-5 shadow-lg border border-slate-800 flex flex-col gap-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between border-b border-slate-800 pb-4 gap-3">
              <div>
                <h4 className="font-display font-extrabold text-sm text-white uppercase tracking-wider flex items-center gap-2">
                  <Coins className="w-5 h-5 text-amber-400" />
                  Interactive 4-Week Cashflow Progression
                </h4>
                <p className="text-[11px] text-slate-400 mt-1">
                  Adjust backroom staff counts below to optimize sponsors interest yields and week-by-week cashflow in real-time.
                </p>
              </div>
              
              {/* Quick staff controls inline */}
              <div className="flex flex-wrap items-center gap-4 bg-slate-950 p-2 rounded-lg border border-slate-800">
                {/* PR simulation */}
                <div className="flex items-center gap-2">
                  <div className="flex flex-col">
                    <span className="text-[9px] uppercase font-mono font-bold text-slate-400">PR Officers</span>
                    <span className="text-[10px] text-emerald-400 font-mono font-bold">+{simPR * 3}% Sponsors</span>
                  </div>
                  <div className="flex items-center bg-slate-900 border border-slate-800 rounded px-1">
                    <button
                      type="button"
                      onClick={() => setSimPR(Math.max(0, simPR - 1))}
                      className="w-5 h-5 flex items-center justify-center font-bold text-slate-400 hover:text-white transition text-xs font-mono cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-mono text-xs font-bold text-white">{simPR}</span>
                    <button
                      type="button"
                      onClick={() => setSimPR(Math.min(10, simPR + 1))}
                      className="w-5 h-5 flex items-center justify-center font-bold text-slate-400 hover:text-white transition text-xs font-mono cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="h-6 w-[1px] bg-slate-800"></div>

                {/* FA simulation */}
                <div className="flex items-center gap-2">
                  <div className="flex flex-col">
                    <span className="text-[9px] uppercase font-mono font-bold text-slate-400">Fin Advisors</span>
                    <span className="text-[10px] text-emerald-400 font-mono font-bold">+{simFA * 0.05}% Interest</span>
                  </div>
                  <div className="flex items-center bg-slate-900 border border-slate-800 rounded px-1">
                    <button
                      type="button"
                      onClick={() => setSimFA(Math.max(0, simFA - 1))}
                      className="w-5 h-5 flex items-center justify-center font-bold text-slate-400 hover:text-white transition text-xs font-mono cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-mono text-xs font-bold text-white">{simFA}</span>
                    <button
                      type="button"
                      onClick={() => setSimFA(Math.min(10, simFA + 1))}
                      className="w-5 h-5 flex items-center justify-center font-bold text-slate-400 hover:text-white transition text-xs font-mono cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 4-Week Week-by-Week timeline cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {ledgerData.slice(0, 4).map((week, idx) => {
                const currentWeek = currentProjectionData[idx] || { net: 0, projectedCash: cashVal };
                const netDiff = week.net - currentWeek.net;
                const isHome = week.isHome;

                return (
                  <div 
                    key={week.week} 
                    className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 flex flex-col justify-between gap-3 hover:border-slate-700 transition duration-300 relative group overflow-hidden"
                  >
                    {/* Top status header */}
                    <div className="flex justify-between items-start border-b border-slate-800 pb-2">
                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-mono font-black text-indigo-400 tracking-wider">Week {week.week}</span>
                        <span className="font-semibold text-xs text-white truncate max-w-[120px] mt-0.5" title={week.opponent}>
                          {week.opponent}
                        </span>
                      </div>
                      <span className={`text-[8.5px] px-1.5 py-0.5 rounded font-bold font-mono uppercase shrink-0 ${
                        isHome 
                          ? 'bg-emerald-950/80 text-emerald-400 border border-emerald-800/60' 
                          : 'bg-slate-900 text-slate-400 border border-slate-800/60'
                      }`}>
                        {isHome ? '🏠 Home' : '✈️ Away'}
                      </span>
                    </div>

                    {/* Week Ledger Details */}
                    <div className="flex flex-col gap-1 text-[11px] text-slate-400 font-mono font-bold">
                      <div className="flex justify-between">
                        <span>Sponsors:</span>
                        <span className="text-slate-200">£{Math.round(week.sponsors).toLocaleString()}</span>
                      </div>
                      {isHome && (
                        <div className="flex justify-between items-center">
                          <span className="flex items-center gap-1">
                            Gate Receipts:
                            <span
                              className={`text-[7.5px] px-1 py-0.5 rounded font-bold uppercase tracking-wide ${
                                week.gateSource === 'real'
                                  ? 'bg-emerald-950/80 text-emerald-400'
                                  : 'bg-amber-950/60 text-amber-400'
                              }`}
                              title={week.gateSource === 'real'
                                ? 'From your actual synced Club Diary gate receipts for this fixture'
                                : 'Estimated from ticket prices and Jarvis-analyzed attendance - no real Club Diary figure for this fixture yet'}
                            >
                              {week.gateSource === 'real' ? 'Real' : 'Est.'}
                            </span>
                          </span>
                          <span className="text-slate-200">£{Math.round(week.gate).toLocaleString()}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Interest:</span>
                        <span className="text-slate-200">£{Math.round(week.interest).toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-rose-400/80">
                        <span>Expenses:</span>
                        <span>-£{Math.round(week.expenses).toLocaleString()}</span>
                      </div>
                    </div>

                    {/* Net flow indicator card block */}
                    <div className={`p-2 rounded-lg flex items-center justify-between ${
                      week.net >= 0 
                        ? 'bg-emerald-950/40 border border-emerald-900/40 text-emerald-400' 
                        : 'bg-rose-950/40 border border-rose-900/40 text-rose-400'
                    }`}>
                      <div className="flex flex-col">
                        <span className="text-[8px] uppercase font-sans font-bold opacity-80">Weekly Net</span>
                        <span className="font-mono text-xs font-black">
                          {week.net >= 0 ? '+' : ''}£{week.net.toLocaleString()}
                        </span>
                      </div>
                      
                      {/* Cost difference / delta vs baseline */}
                      {netDiff !== 0 && (
                        <div className="text-right flex flex-col">
                          <span className="text-[7.5px] uppercase font-sans font-bold opacity-80">Staff Delta</span>
                          <span className={`text-[10px] font-mono font-bold ${netDiff > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {netDiff > 0 ? '+' : ''}£{netDiff.toLocaleString()}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Ending Cash balance for the week */}
                    <div className="flex justify-between items-center text-[10.5px] border-t border-slate-900 pt-2 font-mono">
                      <span className="text-slate-500 text-[10px]">Ending Balance:</span>
                      <span className="font-bold text-slate-300">£{week.projectedCash.toLocaleString()}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive Season Ledger Table (rows come from your upcoming fixtures) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <div>
                <h4 className="font-display font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">
                  Match Ledger & Cash Projection · next {ledgerData.length} {ledgerData.length === 1 ? 'match' : 'matches'} (Fixtures Integrated)
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">Adjust venues, match types, or opponents per week to refine your forecast!</p>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  {drawSyncedAt
                    ? `Draw last synced ${new Date(drawSyncedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                    : 'Draw not synced from Battrick yet'}
                  {' · refreshing replaces any weeks you edited below'}
                </p>
              </div>
              <button
                type="button"
                onClick={refreshDrawAndIncome}
                disabled={drawSyncing}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold disabled:opacity-60"
                title="Pull the real fixtures and match income from Battrick"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${drawSyncing ? 'animate-spin' : ''}`} />
                {drawSyncing ? 'Syncing…' : 'Refresh Draw & Income'}
              </button>
            </div>
            {drawSyncMsg && (
              <div className={`mb-3 text-[11px] rounded-lg border px-3 py-2 ${drawSyncMsg.ok ? 'bg-emerald-50 border-emerald-100 text-emerald-900' : 'bg-rose-50 border-rose-100 text-rose-900'}`}>
                {drawSyncMsg.text}
              </div>
            )}

            <div className="overflow-x-auto border border-slate-100 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] text-slate-500 uppercase tracking-wider font-mono font-bold sticky top-0 border-b border-slate-200 z-10">
                  <tr>
                    <th className="p-3 w-12">Week</th>
                    <th className="p-3 w-48">Opponent</th>
                    <th className="p-3 w-32">Match Type</th>
                    <th className="p-3 w-24">Venue</th>
                    <th className="p-3">Projected Attendance</th>
                    <th className="p-3">Weekly Net Flow</th>
                    <th className="p-3 text-right">Ending Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {ledgerData.map((row) => (
                    <tr key={row.week} className="hover:bg-slate-50/50 transition">
                      <td className="p-3 font-mono font-bold text-slate-500">{row.week}</td>
                      <td className="p-3">
                        <input
                          type="text"
                          value={row.opponent}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCustomOpponents(prev => ({ ...prev, [row.week]: val }));
                          }}
                          className="font-semibold text-slate-800 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-indigo-500 outline-none w-full p-0.5 transition"
                        />
                      </td>
                      <td className="p-3">
                        <select
                          value={row.type}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCustomTypes(prev => ({ ...prev, [row.week]: val }));
                          }}
                          className="bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                          <option value="One Day">One Day</option>
                          <option value="First Class">First Class</option>
                          <option value="Twenty20">Twenty20</option>
                          <option value="Cup">Cup Match</option>
                          <option value="Friendly">Friendly</option>
                        </select>
                      </td>
                      <td className="p-3">
                        <button
                          onClick={() => {
                            setCustomVenues(prev => ({
                              ...prev,
                              [row.week]: prev[row.week] === 'Home' ? 'Away' : 'Home'
                            }));
                          }}
                          className={`px-2 py-1 rounded text-[9px] font-bold font-mono tracking-wide uppercase transition cursor-pointer flex items-center justify-center w-full gap-1 border ${
                            row.isHome
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                          }`}
                          title="Click to toggle venue home/away"
                        >
                          <span>{row.isHome ? '🏠 Home' : '✈️ Away'}</span>
                        </button>
                      </td>
                      <td className="p-3 font-mono">
                        {row.isHome ? (
                          <div>
                            <div className="font-semibold text-indigo-700">
                              {calculateTotalAttendance(row.type).toLocaleString()} / {stadium.capacity.toLocaleString()}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              ({(getAttendanceRate(row.type) * 100).toFixed(0)}% Occupancy)
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No attendance (Away)</span>
                        )}
                      </td>
                      <td className="p-3 font-mono">
                        <div className="flex flex-col">
                          <span className={`font-bold ${
                            row.net >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}>
                            {row.net >= 0 ? '+' : ''}£{row.net.toLocaleString()}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            Rev: +£{row.revenue.toLocaleString()} | Exp: -£{row.expenses.toLocaleString()}
                          </span>
                        </div>
                      </td>
                      <td className="p-3 font-mono text-slate-900 font-bold text-right">
                        £{row.projectedCash.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      </div>
    </>
  ) : (
        /* CLUB HEALTH & STAFF AUDIT SUB-TAB VIEW */
        <div className="flex flex-col gap-6" id="club-health-and-staff-subview">
          
          {/* Help notice if not synced */}
          {!finances && (
            <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-4.5 flex items-start gap-3 text-xs text-indigo-950 shadow-sm">
              <Info className="w-5.5 h-5.5 text-indigo-600 shrink-0 mt-0.5 animate-pulse" />
              <div>
                <span className="font-bold block text-sm mb-1">Sandbox Environment Details</span>
                <span className="leading-relaxed text-slate-600">
                  This sub-tab provides backroom staff optimization recommendations and wage efficiency calculations. To analyze your actual squad, go to the <strong className="text-slate-800">Roster Sync</strong> tab and import your Battrick club or finance page. Below is a simulated club profile for planning purposes.
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            
            {/* COLUMN 1: Financial Cockpit Ledgers */}
            <div className="lg:col-span-4 flex flex-col gap-6">
              
              {/* Club Stats Summary Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-4">
                <h3 className="font-display font-bold text-sm text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3">
                  <Coins className="w-4.5 h-4.5 text-indigo-600" />
                  Weekly Revenue & Expense Ledger
                </h3>

                <div className="flex flex-col gap-2.5 bg-slate-50/60 p-4 rounded-lg border border-slate-100">
                  <div className="flex justify-between text-xs font-semibold border-b border-slate-200 pb-2 text-slate-700">
                    <span>Account Balance</span>
                    <span className="font-mono text-indigo-700 font-bold">
                      £{(finances?.cash ?? cashVal).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Sponsors Income:</span>
                    <span className="font-mono text-slate-800 font-medium">
                      £{(thisWeek?.sponsors ?? sponsorsVal).toLocaleString()}/wk
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>
                      Gate Receipts {thisWeek ? (thisWeek.isHome ? '(Home This Week)' : '(Away This Week)') : ''}:
                    </span>
                    <span className="font-mono text-slate-800 font-medium">
                      £{(thisWeek?.gate ?? 0).toLocaleString()}/wk
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span className="pl-2">↳ Avg per Home Game:</span>
                    <span className="font-mono text-slate-500">
                      £{Math.round(avgHomeGate).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Bank Interest Yield:</span>
                    <span className="font-mono text-slate-800 font-medium">
                      £{(thisWeek?.interest ?? interestVal).toLocaleString()}/wk
                    </span>
                  </div>
                  <div className="border-t border-slate-200/60 my-1"></div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Player Salary Bill:</span>
                    <span className="font-mono text-rose-600 font-medium">
                      -£{(finances?.playerWages ?? playerWagesVal).toLocaleString()}/wk
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Staff Salary Bill:</span>
                    <span className="font-mono text-rose-600 font-medium">
                      -£{(finances?.staffWages ?? staffWagesVal).toLocaleString()}/wk
                    </span>
                  </div>
                  <div className="flex justify-between text-xs font-bold pt-2.5 border-t border-slate-200">
                    <span>Net Weekly Flow (This Week)</span>
                    <span className={`font-mono ${(thisWeek?.net ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      £{(thisWeek?.net ?? 0).toLocaleString()}
                    </span>
                  </div>
                </div>

                <div className="text-[11px] text-slate-500 leading-relaxed bg-indigo-50/50 p-3 rounded-lg border border-indigo-100/40">
                  💡 <strong>Tip:</strong> Home matches happen every other week. In away weeks, your ticket gate receipts drop to zero (as shown above), so your weekly balance fluctuates. Optimize advisors and staff wages to build a cushion!
                </div>
              </div>

              {/* Wage Efficiency Ratio Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                <h3 className="font-display font-bold text-sm text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3">
                  <Scale className="w-4.5 h-4.5 text-indigo-600" />
                  Wage Efficiency Ratio
                </h3>

                {(() => {
                  // Uses the real average home-game gate (not a single week, which would be £0
                  // on an away week and make this ratio swing wildly every other week) as the
                  // representative recurring income baseline.
                  const income = (finances?.sponsorsIncome ?? sponsorsVal) + avgHomeGate + (finances?.interestReceived ?? interestVal);
                  const wages = finances?.playerWages ?? playerWagesVal;
                  const ratio = income > 0 ? (wages / income) * 100 : 0;
                  return (
                    <div className="flex flex-col gap-2">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-slate-600 font-semibold">Roster Wage Overhead Ratio</span>
                        <span className={`font-mono font-bold ${ratio > 60 ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {ratio.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${ratio > 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                          style={{ width: `${Math.min(100, ratio)}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
                        {ratio > 60 
                          ? '⚠️ Your player salaries absorb a significant portion of club revenues. Dismiss excess squad reserves, sell non-essential high-wage veterans, or optimize PR staff to increase fan counts.' 
                          : '✅ Excellent! Your squad wages are well-balanced and easily supported by sponsors and gate yields.'}
                      </p>
                    </div>
                  );
                })()}
              </div>

            </div>

            {/* COLUMN 2: Backroom Staff Audit & Optimal Advice Panel */}
            <div className="lg:col-span-8 flex flex-col gap-6">
              
              {/* Backroom Staff Audit Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-5">
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                    <Award className="w-5 h-5 text-indigo-600" />
                    Backroom Staff Optimization Audit
                  </h3>
                  <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                    Staff salaries are computed at a fixed rate of <strong className="text-slate-700">£1,250 per week per staff member</strong>. Overstaffing leads to wasted wages, while understaffing leaves sponsor income or investment yields on the table.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* FA Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Financial Advisors</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.finAdvisors ?? 0)} FAs</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getFAAdvice().optimal} FAs</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getFAAdvice().color}`}>
                        {getFAAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* PR Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">PR Officers</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.prOfficers ?? 0)} PRs</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getPRAdvice().optimal} PRs</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getPRAdvice().color}`}>
                        {getPRAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* Batting Coaches Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Batting Coaches</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.battingCoaches ?? 0)} Coaches</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getBattingCoachesAdvice().optimal} Coaches</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getBattingCoachesAdvice().color}`}>
                        {getBattingCoachesAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* Bowling Coaches Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Bowling Coaches</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.bowlingCoaches ?? 0)} Coaches</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getBowlingCoachesAdvice().optimal} Coaches</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getBowlingCoachesAdvice().color}`}>
                        {getBowlingCoachesAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* Fielding Coaches Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Fielding Coaches</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.fieldingCoaches ?? 0)} Coaches</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getFieldingCoachesAdvice().optimal} Coaches</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getFieldingCoachesAdvice().color}`}>
                        {getFieldingCoachesAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* Wicket Keeping Coaches Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Keeper Coaches</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.keepingCoaches ?? 0)} Coaches</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getKeepingCoachesAdvice().optimal} Coaches</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getKeepingCoachesAdvice().color}`}>
                        {getKeepingCoachesAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* Stamina Coaches Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Stamina Coaches</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.staminaCoaches ?? 0)} Coaches</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getStaminaCoachesAdvice().optimal} Coaches</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getStaminaCoachesAdvice().color}`}>
                        {getStaminaCoachesAdvice().status}
                      </p>
                    </div>
                  </div>

                  {/* Psychologists Block */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-200/50 pb-2 mb-3">
                        <span className="font-bold text-xs text-slate-700 uppercase tracking-wider font-mono">Sports Psychologists</span>
                        <span className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono font-bold px-2 py-0.5 rounded">
                          Cost: £1,250/wk each
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline mb-2">
                        <span className="text-xs text-slate-500">Currently Hired:</span>
                        <span className="font-mono font-bold text-sm text-slate-800">{(finances?.psychologists ?? 0)} Staff</span>
                      </div>
                      <div className="flex justify-between items-baseline mb-3.5">
                        <span className="text-xs text-slate-500">Optimal Target:</span>
                        <span className="font-mono font-bold text-sm text-indigo-700">{getPsychologistsAdvice().optimal} Staff</span>
                      </div>
                      <p className={`text-xs font-semibold leading-relaxed p-2.5 rounded-lg bg-white border border-slate-100 ${getPsychologistsAdvice().color}`}>
                        {getPsychologistsAdvice().status}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 leading-relaxed bg-slate-50 p-4 rounded-xl">
                  <strong className="text-slate-800">How Advisor Optimization works:</strong>
                  <ul className="list-disc pl-4.5 mt-2 space-y-1.5 text-[11px]">
                    <li><strong>Financial Advisors:</strong> Directly increase your weekly bank balance interest payout. If you hold low reserves under £750k, FAs are unnecessary. At higher reserves, they are highly profitable.</li>
                    <li><strong>PR Officers:</strong> Keep sponsors and fans extremely happy. High fan satisfaction increases your weekly ticket revenues and sponsors pay.</li>
                  </ul>
                </div>
              </div>

              {/* Backroom Staff Interactive Simulator Tool */}
              {finances && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-4">
                  <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                    <Settings2 className="w-5 h-5 text-indigo-600" />
                    Interactive Staff Optimization Simulator
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Drag the sliders to model changes in your backroom staff counts and see the net weekly effect on your budget before enacting changes in the real game!
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-2">
                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate PR Officers:</span>
                        <span className="font-mono font-bold text-indigo-700">{simPR} hired (£{(simPR * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="10"
                        value={simPR}
                        onChange={(e) => setSimPR(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Financial Advisors:</span>
                        <span className="font-mono font-bold text-indigo-700">{simFA} hired (£{(simFA * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="10"
                        value={simFA}
                        onChange={(e) => setSimFA(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Batting Coaches:</span>
                        <span className="font-mono font-bold text-indigo-700">{simBat} hired (£{(simBat * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="10"
                        value={simBat}
                        onChange={(e) => setSimBat(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Bowling Coaches:</span>
                        <span className="font-mono font-bold text-indigo-700">{simBowl} hired (£{(simBowl * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="10"
                        value={simBowl}
                        onChange={(e) => setSimBowl(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Fielding Coaches:</span>
                        <span className="font-mono font-bold text-indigo-700">{simField} hired (£{(simField * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="5"
                        value={simField}
                        onChange={(e) => setSimField(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Keeper Coaches:</span>
                        <span className="font-mono font-bold text-indigo-700">{simKeep} hired (£{(simKeep * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="5"
                        value={simKeep}
                        onChange={(e) => setSimKeep(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Stamina Coaches:</span>
                        <span className="font-mono font-bold text-indigo-700">{simStam} hired (£{(simStam * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="5"
                        value={simStam}
                        onChange={(e) => setSimStam(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center text-xs mb-1.5">
                        <span className="font-semibold text-slate-700">Simulate Psychologists:</span>
                        <span className="font-mono font-bold text-indigo-700">{simPsych} hired (£{(simPsych * 1250).toLocaleString()}/wk)</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="5"
                        value={simPsych}
                        onChange={(e) => setSimPsych(parseInt(e.target.value, 10))}
                        className="w-full accent-indigo-600 h-1.5 bg-slate-100 rounded-lg cursor-pointer"
                      />
                    </div>
                  </div>

                  {(() => {
                    const currentPR = finances.prOfficers || 0;
                    const currentFA = finances.finAdvisors || 0;
                    const currentBat = finances.battingCoaches || 0;
                    const currentBowl = finances.bowlingCoaches || 0;
                    const currentField = finances.fieldingCoaches || 0;
                    const currentKeep = finances.keepingCoaches || 0;
                    const currentStam = finances.staminaCoaches || 0;
                    const currentPsych = finances.psychologists || 0;

                    const totalSimulatedCount = simPR + simFA + simBat + simBowl + simField + simKeep + simStam + simPsych;
                    const totalCurrentCount = currentPR + currentFA + currentBat + currentBowl + currentField + currentKeep + currentStam + currentPsych;
                    const diffWages = (totalSimulatedCount - totalCurrentCount) * 1250;

                    // Calculate simulated vs current interest received (capped at 10M cash,
                    // floored at 0 - an overdrawn club earns £0 interest, never negative
                    // interest, matching the same fix already applied to the main ledger)
                    const cashForInterest = Math.max(0, Math.min(10000000, finances.cash || 0));
                    const simInterestRate = 0.0005 + (0.0005 * simFA);
                    const simInterestEarned = Math.floor(cashForInterest * simInterestRate);

                    const currInterestRate = 0.0005 + (0.0005 * currentFA);
                    const currInterestEarned = Math.floor(cashForInterest * currInterestRate);
                    
                    const diffInterest = simInterestEarned - currInterestEarned;
                    const netBenefit = diffInterest - diffWages;
                    
                    return (
                      <div className="mt-2 bg-indigo-50/40 border border-indigo-100/50 p-4 rounded-xl text-xs flex flex-col gap-4">
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-indigo-100/30 pb-3">
                          <div>
                            <span className="font-bold text-indigo-950 block text-sm">Simulated Staff Overhead Delta</span>
                            <span className="text-slate-500 text-[11px] leading-relaxed block mt-0.5">
                              Simulated overhead wages: <strong className="text-slate-700">£{(totalSimulatedCount * 1250).toLocaleString()}/wk</strong> ({totalSimulatedCount} total backroom staff) vs Current: <strong className="text-slate-700">£{(totalCurrentCount * 1250).toLocaleString()}/wk</strong>.
                            </span>
                          </div>
                          <div className="text-left md:text-right mt-2 md:mt-0 shrink-0">
                            <span className="text-[10px] uppercase font-mono font-bold text-slate-400 block">Weekly Cost Shift</span>
                            <span className={`font-mono text-base font-extrabold ${diffWages > 0 ? 'text-rose-600' : diffWages < 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                              {diffWages > 0 ? '+' : ''}£{diffWages.toLocaleString()} / week
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                          <div className="bg-white border border-slate-200/60 rounded-lg p-3 flex flex-col justify-between">
                            <span className="text-[10px] uppercase font-mono font-bold text-slate-400 block mb-1">Staff Wage Change</span>
                            <div className="flex justify-between items-baseline">
                              <span className="font-mono font-bold text-sm text-slate-700">
                                {diffWages > 0 ? 'Cost Up' : diffWages < 0 ? 'Savings' : 'No Change'}
                              </span>
                              <span className={`font-mono text-sm font-bold ${diffWages > 0 ? 'text-rose-600' : diffWages < 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                                {diffWages > 0 ? '−' : diffWages < 0 ? '+' : ''}£{Math.abs(diffWages).toLocaleString()}/wk
                              </span>
                            </div>
                          </div>

                          <div className="bg-white border border-slate-200/60 rounded-lg p-3 flex flex-col justify-between">
                            <span className="text-[10px] uppercase font-mono font-bold text-slate-400 block mb-1">Interest Revenue Change</span>
                            <div className="flex justify-between items-baseline">
                              <span className="font-mono font-bold text-sm text-slate-700">
                                {diffInterest > 0 ? 'Yield Up' : diffInterest < 0 ? 'Yield Down' : 'No Change'}
                              </span>
                              <span className={`font-mono text-sm font-bold ${diffInterest > 0 ? 'text-emerald-600' : diffInterest < 0 ? 'text-rose-600' : 'text-slate-600'}`}>
                                {diffInterest > 0 ? '+' : diffInterest < 0 ? '−' : ''}£{Math.abs(diffInterest).toLocaleString()}/wk
                              </span>
                            </div>
                          </div>

                          <div className="bg-indigo-950 text-white rounded-lg p-3 flex flex-col justify-between col-span-1 sm:col-span-2 md:col-span-1 shadow-sm">
                            <span className="text-[10px] uppercase font-mono font-bold text-indigo-200 block mb-1">Net Weekly Outcome</span>
                            <div className="flex justify-between items-baseline">
                              <span className="font-mono font-semibold text-xs text-indigo-100">Overall Profit Delta</span>
                              <span className={`font-mono text-sm font-black ${netBenefit > 0 ? 'text-emerald-400' : netBenefit < 0 ? 'text-rose-400' : 'text-slate-300'}`}>
                                {netBenefit > 0 ? '+' : ''}£{netBenefit.toLocaleString()}/wk
                              </span>
                            </div>
                          </div>
                        </div>

                        {finances.cash < 2500000 && simFA > 0 && (
                          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200/50 p-2.5 rounded-lg text-amber-800 text-[10.5px] leading-relaxed">
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                            <span>
                              <strong>Efficiency Warning:</strong> Your cash reserves (£{finances.cash.toLocaleString()}) are below the £2,500,000 threshold. Simulated Financial Advisors cost more in wages than they recover in extra interest, leading to a negative net weekly outcome.
                            </span>
                          </div>
                        )}

                        {finances.cash >= 2500000 && simFA < 10 && (
                          <div className="flex items-start gap-2 bg-indigo-50 border border-indigo-200/50 p-2.5 rounded-lg text-indigo-900 text-[10.5px] leading-relaxed">
                            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                            <span>
                              <strong>Optimization Tip:</strong> Your cash reserves (£{finances.cash.toLocaleString()}) are above the £2.5M threshold. Simulating 10 Financial Advisors will yield more than their wages in extra interest, maximizing your net weekly profit!
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

            </div>

          </div>

        </div>
      )}
    </div>
  );
}
