import React, { useState, useEffect, useRef } from 'react';
import { applySeasonDetection, type FreshFlags } from '../utils/seasonRollover';
import SeasonCard from './SeasonCard';
import { createPortal } from 'react-dom';
import { BattrickPlayer, ClubFinances, BattrickGame, PavilionInfo, DiaryEntry } from '../types';
import { parseBattrickPage, isNameMatch, extractTeamIdsFromMatchInfoHtml } from '../parser';
import { mergeFinances } from '../utils/financeHistory';
import { useBattrickAuth } from '../lib/battrickAuthContext';
import { mergePlayerAndTrackHistory, generateRealisticHistory } from '../utils/history';
import { 
  SAMPLE_SQUAD_HTML, 
  SAMPLE_NETS_HTML, 
  SAMPLE_FINANCES_HTML, 
  SAMPLE_CLUB_HTML,
  SAMPLE_FIXTURES_HTML,
  SAMPLE_PAVILION_HTML
} from '../mockData';
import { 
  Upload, Trash2, CheckCircle, Sparkles, RefreshCw, 
  Users, Coins, AlertCircle,
  Trophy, Calculator, 
  Calendar, Landmark as StadiumIcon, ShieldCheck,
  Check, Wifi, Activity, CheckSquare, Square, Clipboard, ArrowRight,
  KeyRound, Play, CheckCircle2, XCircle, Clock, ArrowUpRight,
  Loader2, X, LogOut, Lock, ArrowUpDown, ArrowUp, ArrowDown
} from 'lucide-react';

export interface SequentialStepItem {
  id: string;
  label: string;
  subLabel: string;
  urlLabel: string;
  icon: any;
  color: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped';
  message: string;
  statBadge?: string;
  error?: string;
}

export interface SequentialModalState {
  isOpen: boolean;
  isProcessing: boolean;
  isComplete: boolean;
  hasErrors: boolean;
  currentStepIndex: number;
  totalSteps: number;
  progressPercent: number;
  activeStepName: string;
  activeDetail: string;
  steps: SequentialStepItem[];
  completedStats: { label: string; value: string | number }[];
}

interface SyncLog {
  timestamp: string;
  type: string;
  description: string;
  status: 'success' | 'failed';
}

interface SyncHubProps {
  setActiveTab?: (tab: 'sync' | 'squad' | 'lineup' | 'wage' | 'stadium' | 'coach' | 'rules') => void;
}

interface SyncOptionItem {
  id: string;
  label: string;
  url: string;
  description: string;
  icon: any;
  color: string;
}

const AVAILABLE_SYNC_OPTIONS: SyncOptionItem[] = [
  {
    id: 'squad',
    label: 'Squad Roster',
    url: 'squad.asp',
    description: 'Player attributes, skills, age, weekly wages, BTR ratings and records',
    icon: Users,
    color: 'text-blue-600 bg-blue-50 border-blue-200'
  },
  {
    id: 'nets',
    label: 'Training Nets',
    url: 'nets.asp',
    description: 'Current net training allocations, active youth slots & coach assignments',
    icon: Activity,
    color: 'text-emerald-600 bg-emerald-50 border-emerald-200'
  },
  {
    id: 'finances',
    label: 'Club Finances',
    url: 'finances.asp',
    description: 'Liquid cash reserves, sponsor weekly income, bank interest & wage ledger',
    icon: Coins,
    color: 'text-amber-600 bg-amber-50 border-amber-200'
  },
  {
    id: 'diary',
    label: 'Manager Diary',
    url: 'diary.asp',
    description: 'Weekly income/outgoings ledger, running balance & membership trend, tied to games played',
    icon: Coins,
    color: 'text-amber-600 bg-amber-50 border-amber-200'
  },
  {
    id: 'club',
    label: 'Club & Staff Details',
    url: 'club.asp',
    description: 'Staff specialists (PR, coaches, psychologists), member count & team morale',
    icon: ShieldCheck,
    color: 'text-indigo-600 bg-indigo-50 border-indigo-200'
  },
  {
    id: 'fixtures',
    label: 'Match Fixtures',
    url: 'fixtures.asp',
    description: 'Upcoming league and cup fixtures, venue locations & scheduled rivals',
    icon: Calendar,
    color: 'text-purple-600 bg-purple-50 border-purple-200'
  },
  {
    id: 'pavilion',
    label: 'Pavilion & Manager Office',
    url: 'myoffice.asp',
    description: 'General manager ID, country, region, league rankings & stadium pitch conditions',
    icon: StadiumIcon,
    color: 'text-rose-600 bg-rose-50 border-rose-200'
  },
  {
    id: 'league',
    label: 'League Standings & Ladders',
    url: 'leagues.asp',
    description: 'First Class, One Day, and BT20 league tables, points, NRR & rival positions',
    icon: Trophy,
    color: 'text-amber-600 bg-amber-50 border-amber-200'
  }
];

export default function SyncHub({ setActiveTab }: SyncHubProps) {
  const [squad, setSquad] = useState<BattrickPlayer[]>([]);
  const [fixtures, setFixtures] = useState<BattrickGame[]>([]);
  const [diary, setDiary] = useState<DiaryEntry[]>([]);
  const [pavilion, setPavilion] = useState<PavilionInfo | null>(null);
  const [hasEverSynced, setHasEverSynced] = useState<boolean>(() => {
    return localStorage.getItem('bt_has_ever_synced') === 'true';
  });
  
  const [finances, setFinances] = useState<ClubFinances>({
    cash: 0,
    members: 0,
    prOfficers: 0,
    finAdvisors: 0,
    sponsorsIncome: 0,
    gateReceipts: 0,
    interestReceived: 0,
    playerWages: 0,
    staffWages: 0,
    morale: 'respectable',
    sponsorsMood: 'respectable',
    membersConfidence: 'respectable',
    academyCondition: 'feeble',
    academyInvestment: 0,
    academyIts: 0,
    bowlingCoaches: 0,
    battingCoaches: 0,
    fieldingCoaches: 0,
    keepingCoaches: 0,
    staminaCoaches: 0,
    psychologists: 0
  });

  // Live mirrors of squad/finances/fixtures/pavilion, read by handleImport
  // instead of the state variables directly. Why: handleDirectSync runs all
  // of its steps (squad -> nets -> finances -> club -> ...) inside ONE
  // function call. React state set via setSquad()/setFinances() etc doesn't
  // become visible to that same running function - it only shows up on the
  // NEXT render, i.e. after handleDirectSync has already finished. So when
  // nets ran a moment after squad in the same sequential batch, its "has a
  // squad been synced yet?" check was still reading the squad state from
  // BEFORE the sync started (empty on a first-ever sync) and bailed out with
  // "please sync your squad first" - even though squad had just succeeded.
  // This is why pages synced individually worked but bulk/sequential sync
  // could fail partway through. Refs are mutable and read live, so updating
  // them the instant we call setX() keeps every step in the same batch
  // seeing the freshest data, regardless of React's render timing.
  const squadRef = useRef<BattrickPlayer[]>(squad);
  const financesRef = useRef<ClubFinances>(finances);
  const fixturesRef = useRef<BattrickGame[]>(fixtures);
  const diaryRef = useRef<DiaryEntry[]>(diary);
  const pavilionRef = useRef<PavilionInfo | null>(pavilion);
  useEffect(() => { squadRef.current = squad; }, [squad]);
  useEffect(() => { financesRef.current = finances; }, [finances]);
  useEffect(() => { fixturesRef.current = fixtures; }, [fixtures]);
  useEffect(() => { diaryRef.current = diary; }, [diary]);
  useEffect(() => { pavilionRef.current = pavilion; }, [pavilion]);

  // Note: per-fixture financial projections used to be rebuilt here and cached to
  // 'bt_financial_projections' for other screens to read. Both the Wage Calculator's
  // Financial Forecast tab and the Fixtures Dashboard's Season Ledger now compute
  // buildFinancialProjections(diary, fixtures) live instead, so they can never drift
  // out of sync with each other or with a stale cached snapshot.

  // Only 2 sync methods: Direct Sync & Cut/Paste
  const [importTab, setImportTab] = useState<'direct' | 'paste'>('direct');
  const [pasteInput, setPasteInput] = useState<string>('');
  const [selectedMapping, setSelectedMapping] = useState<string>('auto');

  // --- Direct Sync State ---
  // Username/password/authentication status now live in the shared
  // BattrickAuthContext, set once via the auth bar at the top of the app.
  // Every sync action in this component reads from that single source
  // instead of managing its own separate login state.
  const { username: directUsername, password: directPassword, isAuthenticated: isBattrickAuthenticated, requireAuth, openPrompt, logout: logoutBattrick } = useBattrickAuth();
  const [directSyncing, setDirectSyncing] = useState<boolean>(false);
  const [directSyncError, setDirectSyncError] = useState<string | null>(null);
  const [directPageStatuses, setDirectPageStatuses] = useState<{ name: string; success: boolean; error: string | null }[] | null>(null);

  // Explicit log out action to purge session token & password (delegates to the shared context)
  const handleLogoutDirectSession = () => {
    logoutBattrick();
    setDirectSyncError(null);
    addSyncLog('auth', 'Logged out of Direct Sync session. Stored password and session credentials removed.', 'success');
  };

  // --- Real-time Diagnostic Tool State ---
  const [diagnosticRunning, setDiagnosticRunning] = useState<boolean>(false);
  const [diagnosticResult, setDiagnosticResult] = useState<{
    success: boolean;
    stage?: string;
    error?: string;
    log: string[];
    htmlLength?: number;
    backendVersion?: string;
    backendDeployTime?: string;
  } | null>(null);

  const runDiagnosticTest = async () => {
    if (!requireAuth('run the connection diagnostic')) {
      return;
    }
    setDiagnosticRunning(true);
    setDiagnosticResult(null);
    setDirectSyncError(null);

    try {
      // First query health for version signature
      let serverVer = '';
      let serverDeploy = '';
      try {
        const healthRes = await fetch('/api/health');
        if (healthRes.ok) {
          const healthData = await healthRes.json();
          serverVer = healthData.version || '';
          serverDeploy = healthData.deployTime || '';
        }
      } catch (hErr) {
        console.warn('Health check pre-flight skipped:', hErr);
      }

      const res = await fetch('/api/debug-battrick-direct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          username: directUsername.trim(),
          password: directPassword
        })
      });
      const data = await safeParseJsonResponse(res, 'Diagnostic Test');
      if (data && data.log) {
        setDiagnosticResult({
          ...data,
          backendVersion: serverVer || data.backendVersion,
          backendDeployTime: serverDeploy || data.backendDeployTime
        });
      } else {
        setDiagnosticResult({
          success: false,
          error: data.error || `HTTP ${res.status}: Could not complete diagnostic test`,
          log: [`Diagnostic request completed with HTTP ${res.status}`],
          backendVersion: serverVer,
          backendDeployTime: serverDeploy
        });
      }
    } catch (e: any) {
      setDiagnosticResult({
        success: false,
        error: e?.message || 'Network error running diagnostic tool',
        log: [`Exception: ${e?.message || e}`]
      });
    } finally {
      setDiagnosticRunning(false);
    }
  };

  // --- Sequential Sync Progression Modal State ---
  const [sequentialModal, setSequentialModal] = useState<SequentialModalState | null>(null);
  const abortSyncRef = useRef<boolean>(false);

  // Selected pages to sync (default: all)
  const [selectedSyncPages, setSelectedSyncPages] = useState<string[]>(() => {
    const saved = localStorage.getItem('bt_direct_sync_selected');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {
        console.error(e);
      }
    }
    return ['squad', 'nets', 'finances', 'diary', 'club', 'fixtures', 'pavilion'];
  });

  const [importMessage, setImportMessage] = useState<{ text: string; success: boolean } | null>(null);
  const [showWipeConfirm, setShowWipeConfirm] = useState<boolean>(false);
  const [showSyncControls, setShowSyncControls] = useState<boolean>(true);
  const [successModal, setSuccessModal] = useState<{
    isOpen: boolean;
    type: 'squad' | 'nets' | 'finances' | 'diary' | 'club' | 'fixtures' | 'pavilion' | 'ground' | 'demo' | 'unknown';
    title: string;
    message: string;
    stats?: { label: string; value: string | number }[];
  } | null>(null);

  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([]);
  const [logsSortField, setLogsSortField] = useState<string>('timestamp');
  const [logsSortDirection, setLogsSortDirection] = useState<'asc' | 'desc'>('desc');

  const handleLogsSort = (field: string) => {
    if (logsSortField === field) {
      setLogsSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setLogsSortField(field);
      setLogsSortDirection('desc');
    }
  };

  const renderLogsHeader = (label: string, field: string, className = "") => {
    const isSorted = logsSortField === field;
    const isRight = className.includes('text-right');
    const isLeft = className.includes('text-left') || className === '';
    return (
      <th 
        onClick={() => handleLogsSort(field)}
        className={`pb-2.5 cursor-pointer select-none hover:bg-slate-100 transition-colors ${className}`}
      >
        <div className={`inline-flex items-center gap-1 ${isRight ? 'justify-end w-full' : isLeft ? 'justify-start' : 'justify-center'}`}>
          <span>{label}</span>
          <span className={`shrink-0 transition-opacity ${isSorted ? 'text-indigo-600 opacity-100' : 'opacity-40 hover:opacity-100 text-slate-400'}`}>
            {isSorted ? (
              logsSortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
            ) : (
              <ArrowUpDown className="w-3 h-3" />
            )}
          </span>
        </div>
      </th>
    );
  };

  const addSyncLog = (type: string, description: string, status: 'success' | 'failed') => {
    const newLog: SyncLog = {
      timestamp: new Date().toISOString(),
      type,
      description,
      status
    };
    
    const saved = localStorage.getItem('bt_sync_logs');
    let currentLogs: SyncLog[] = [];
    if (saved) {
      try {
        currentLogs = JSON.parse(saved);
      } catch (e) {
        console.error(e);
      }
    }
    
    const updated = [newLog, ...currentLogs].slice(0, 50);
    localStorage.setItem('bt_sync_logs', JSON.stringify(updated));
    setSyncLogs(updated);
  };

  const toggleSyncPage = (pageId: string) => {
    let updated: string[];
    if (selectedSyncPages.includes(pageId)) {
      updated = selectedSyncPages.filter(id => id !== pageId);
    } else {
      updated = [...selectedSyncPages, pageId];
    }
    setSelectedSyncPages(updated);
    localStorage.setItem('bt_direct_sync_selected', JSON.stringify(updated));
  };

  const selectAllPages = () => {
    const all = AVAILABLE_SYNC_OPTIONS.map(o => o.id);
    setSelectedSyncPages(all);
    localStorage.setItem('bt_direct_sync_selected', JSON.stringify(all));
  };

  const deselectAllPages = () => {
    setSelectedSyncPages([]);
    localStorage.setItem('bt_direct_sync_selected', JSON.stringify([]));
  };

  const loadFromLocalStorage = () => {
    const savedSquad = localStorage.getItem('bt_squad');
    const savedFin = localStorage.getItem('bt_finances');
    const savedFixtures = localStorage.getItem('bt_fixtures');
    const savedDiary = localStorage.getItem('bt_diary');
    const savedPavilion = localStorage.getItem('bt_pavilion');
    const savedLogs = localStorage.getItem('bt_sync_logs');
    const savedHasEverSynced = localStorage.getItem('bt_has_ever_synced') === 'true';

    setHasEverSynced(savedHasEverSynced);

    if (savedSquad) {
      try {
        const parsed = JSON.parse(savedSquad);
        setSquad(prev => JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed);
      } catch (e) {
        console.error(e);
      }
    } else {
      setSquad(prev => prev.length === 0 ? prev : []);
    }

    if (savedFin) {
      try {
        const parsed = JSON.parse(savedFin);
        setFinances(prev => JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed);
      } catch (e) {
        console.error(e);
      }
    } else {
      setFinances(prev => {
        const emptyFinances = {
          cash: 0,
          members: 0,
          prOfficers: 0,
          finAdvisors: 0,
          sponsorsIncome: 0,
          gateReceipts: 0,
          interestReceived: 0,
          playerWages: 0,
          staffWages: 0,
          morale: 'respectable',
          sponsorsMood: 'respectable',
          membersConfidence: 'respectable',
          academyCondition: 'feeble',
          academyInvestment: 0,
          academyIts: 0,
          bowlingCoaches: 0,
          battingCoaches: 0,
          fieldingCoaches: 0,
          keepingCoaches: 0,
          staminaCoaches: 0,
          psychologists: 0
        };
        return JSON.stringify(prev) === JSON.stringify(emptyFinances) ? prev : emptyFinances;
      });
    }

    if (savedFixtures) {
      try {
        const parsed = JSON.parse(savedFixtures);
        setFixtures(prev => JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed);
      } catch (e) {
        console.error(e);
      }
    } else {
      setFixtures(prev => prev.length === 0 ? prev : []);
    }

    if (savedPavilion) {
      try {
        const parsed = JSON.parse(savedPavilion);
        setPavilion(prev => JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed);
      } catch (e) {
        console.error(e);
      }
    } else {
      setPavilion(prev => prev === null ? prev : null);
    }

    if (savedDiary) {
      try {
        const parsed = JSON.parse(savedDiary);
        setDiary(prev => JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed);
      } catch (e) {
        console.error(e);
      }
    } else {
      setDiary(prev => prev.length === 0 ? prev : []);
    }

    if (savedLogs) {
      try {
        const parsed = JSON.parse(savedLogs);
        setSyncLogs(prev => JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed);
      } catch (e) {
        console.error(e);
      }
    } else {
      setSyncLogs(prev => prev.length === 0 ? prev : []);
    }
  };

  useEffect(() => {
    loadFromLocalStorage();
    window.addEventListener('storage', loadFromLocalStorage);
    return () => {
      window.removeEventListener('storage', loadFromLocalStorage);
    };
  }, []);

  const saveToLocalStorage = (
    newSquad: BattrickPlayer[], 
    newFin?: ClubFinances, 
    newFixtures?: BattrickGame[], 
    newPavilion?: PavilionInfo,
    newDiary?: DiaryEntry[],
    fresh: FreshFlags & { skip?: boolean } = {}
  ) => {
    // Has a new Battrick season started? If so, archive the old one and roll the data over BEFORE saving: players
    // a year older, last season's season-to-date finances / draw / leagues cleared. `fresh` says which parts were
    // just read from Battrick (those already describe the new season and are kept as read).
    if (!fresh.skip) {
      try {
        const det = applySeasonDetection(
          { squad: newSquad, finances: newFin, fixtures: newFixtures, pavilion: newPavilion, diary: newDiary },
          { fresh }
        );
        newSquad = det.data.squad ?? newSquad;
        newFin = det.data.finances ?? newFin;
        newFixtures = det.data.fixtures ?? newFixtures;
        newPavilion = det.data.pavilion ?? newPavilion;
        if (det.report) {
          const r = det.report;
          addSyncLog(
            'squad',
            `New season detected (Season ${r.toSeason}, ${r.reason}): ${r.agedPlayers ? r.agedPlayers + ' players a year older, ' : ''}${r.removedFixtures ? r.removedFixtures + ' old fixtures cleared, ' : ''}${r.clearedLeagues || r.clearedLeagueTables ? 'old leagues cleared, ' : ''}last season archived.`,
            'success'
          );
        }
      } catch (e) {
        console.error('Season detection failed; saving without it', e);
      }
    }
    localStorage.setItem('bt_squad', JSON.stringify(newSquad));
    if (newFin) {
      localStorage.setItem('bt_finances', JSON.stringify(newFin));
      localStorage.setItem('bt_finances_synced', 'true');
    }
    if (newFixtures) {
      localStorage.setItem('bt_fixtures', JSON.stringify(newFixtures));
    }
    if (newDiary) {
      localStorage.setItem('bt_diary', JSON.stringify(newDiary));
    }
    if (newPavilion) {
      localStorage.setItem('bt_pavilion', JSON.stringify(newPavilion));
      localStorage.setItem('bt_pavilion_synced', 'true');
    }
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new Event('bt_cloud_backup_request'));
  };

  // fixtures.asp (the Draw) only ever gives a team NAME and a matchID for
  // either side of a fixture - it never exposes the numeric Team ID that
  // Opponent Scout and other features need. The one place Battrick lists
  // both clubs' real Team IDs together is the "More Details" box on
  // matchinfo.asp for that specific match, so after a Draw sync we quietly
  // backfill it: fetch matchinfo.asp for each fixture still missing a Team
  // ID (one request at a time, paced server-side) and merge the resolved
  // ids back into the fixture, persisting as each one resolves so a
  // mid-run interruption doesn't lose earlier progress.
  const MAX_FIXTURE_TEAMID_LOOKUPS_PER_RUN = 25;
  const enrichFixtureTeamIds = async (fixturesToCheck: BattrickGame[]) => {
    const targets = fixturesToCheck
      .filter(f => f.matchId && (!f.homeTeamId || !f.awayTeamId))
      .slice(0, MAX_FIXTURE_TEAMID_LOOKUPS_PER_RUN);
    if (targets.length === 0) return;

    const username = directUsername;
    const password = directPassword;
    let sessionToken = localStorage.getItem('bt_sync_session') || '';
    let resolvedCount = 0;

    for (const target of targets) {
      try {
        const response = await fetch('/api/sync-battrick-step', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pageName: 'matchinfo',
            matchId: target.matchId,
            username,
            password,
            sessionToken
          })
        });
        const data = await response.json();
        if (data.sessionToken) {
          sessionToken = data.sessionToken;
          localStorage.setItem('bt_sync_session', data.sessionToken);
        }
        if (!response.ok || !data.success || !data.html) continue;

        const { homeTeamId, awayTeamId } = extractTeamIdsFromMatchInfoHtml(data.html, target.homeTeam, target.awayTeam);
        if (!homeTeamId && !awayTeamId) continue;

        const current = fixturesRef.current;
        const updated = current.map(f => {
          if (f.matchId !== target.matchId) return f;
          const nextHomeId = homeTeamId || f.homeTeamId;
          const nextAwayId = awayTeamId || f.awayTeamId;
          return {
            ...f,
            homeTeamId: nextHomeId,
            awayTeamId: nextAwayId,
            opponentTeamId: f.venue === 'Away' ? nextHomeId : nextAwayId
          };
        });
        fixturesRef.current = updated;
        setFixtures(updated);
        localStorage.setItem('bt_fixtures', JSON.stringify(updated));
        window.dispatchEvent(new Event('storage'));
        resolvedCount++;
      } catch (err) {
        console.warn(`[Fixture Team ID Enrichment] Failed for match ${target.matchId}:`, err);
      }
    }

    if (resolvedCount > 0) {
      addSyncLog('fixtures', `Resolved opponent Team IDs for ${resolvedCount} of ${targets.length} fixture(s) from matchinfo.asp`, 'success');
    }
  };

  function handleImport(content: string, detectedType?: string, opts?: { silent?: boolean; progress?: { current: number; total: number } }) {
    if (!content.trim()) return;
    const silent = !!opts?.silent;
    
    const result = parseBattrickPage(content, detectedType);
    const isValidType = result.type && result.type !== 'unknown';
    if (!isValidType) {
      setImportMessage({ text: 'Format not recognized. Please copy the raw text or HTML of your Battrick squad, nets, finances, fixtures, or pavilion page.', success: false });
      addSyncLog('unknown', `Import failed: page format not recognized`, 'failed');
      setPasteInput('');
      setTimeout(() => setImportMessage(null), 8000);
      return;
    }

    const isDemo = localStorage.getItem('bt_is_demo') === 'true';
    let isDataValid = false;
    let failReason = '';

    if (result.type === 'squad') {
      if (result.players && result.players.length > 0) isDataValid = true;
      else failReason = 'No players could be parsed from the squad page content.';
    } else if (result.type === 'nets') {
      if (result.players && result.players.length > 0) {
        const hasSquad = squadRef.current && squadRef.current.length > 0 && !isDemo;
        if (!hasSquad) {
          setImportMessage({ text: 'Please sync your main Squad first before importing Nets data.', success: false });
          addSyncLog('nets', 'Import skipped: squad must be imported before nets schedules', 'failed');
          setPasteInput('');
          setTimeout(() => setImportMessage(null), 8000);
          return;
        }
        isDataValid = true;
      } else failReason = 'No training nets or practice allocations could be parsed.';
    } else if (result.type === 'finances' || result.type === 'club') {
      if (result.finances && Object.keys(result.finances).length > 0) isDataValid = true;
      else failReason = 'No financial figures or club staff data could be parsed.';
    } else if (result.type === 'fixtures') {
      if (result.fixtures && result.fixtures.length > 0) isDataValid = true;
      else failReason = 'No match fixtures could be parsed from page content.';
    } else if (result.type === 'match') {
      if (result.match) isDataValid = true;
      else failReason = 'No match scorecard or report could be parsed.';
    } else if (result.type === 'diary') {
      if (result.diary && result.diary.length > 0) isDataValid = true;
      else failReason = 'No diary/ledger entries could be parsed from page content.';
    } else if (result.type === 'pavilion') {
      if (result.pavilion && Object.keys(result.pavilion).length > 0) isDataValid = true;
      else failReason = 'No pavilion details could be parsed from page content.';
    } else if (result.type === 'ground') {
      if (result.stadium && Object.keys(result.stadium).length > 0) isDataValid = true;
      else failReason = 'No stadium seating details could be parsed.';
    }

    if (!isDataValid) {
      setImportMessage({ text: failReason || 'Format not recognized or no data could be extracted.', success: false });
      addSyncLog(result.type || 'unknown', `Import failed: ${failReason || 'unrecognized data'}`, 'failed');
      setPasteInput('');
      setTimeout(() => setImportMessage(null), 8000);
      return;
    }

    const shouldWipe = isDemo;
    if (shouldWipe) {
      setSquad([]);
      setFixtures([]);
      setDiary([]);
      setPavilion(null);
      setFinances({
        cash: 0, members: 0, prOfficers: 0, finAdvisors: 0, sponsorsIncome: 0, gateReceipts: 0, interestReceived: 0, playerWages: 0, staffWages: 0, morale: 'respectable', sponsorsMood: 'respectable', membersConfidence: 'respectable', academyCondition: 'feeble', academyInvestment: 0, academyIts: 0, bowlingCoaches: 0, battingCoaches: 0, fieldingCoaches: 0, keepingCoaches: 0, staminaCoaches: 0, psychologists: 0
      });
      localStorage.removeItem('bt_squad');
      localStorage.removeItem('bt_finances');
      localStorage.removeItem('bt_stadium');
      localStorage.removeItem('bt_fixtures');
      localStorage.removeItem('bt_diary');
      localStorage.removeItem('bt_financial_projections');
      localStorage.removeItem('bt_pavilion');
      localStorage.removeItem('bt_sync_logs');
      setSyncLogs([]);
      localStorage.setItem('bt_is_demo', 'false');
    }

    localStorage.setItem('bt_has_ever_synced', 'true');
    setHasEverSynced(true);

    const activeSquad = shouldWipe ? [] : squadRef.current;
    const activeFinances = shouldWipe ? {
      cash: 0, members: 0, prOfficers: 0, finAdvisors: 0, sponsorsIncome: 0, gateReceipts: 0, interestReceived: 0, playerWages: 0, staffWages: 0, morale: 'respectable' as const, sponsorsMood: 'respectable' as const, membersConfidence: 'respectable', academyCondition: 'feeble', academyInvestment: 0, academyIts: 0, bowlingCoaches: 0, battingCoaches: 0, fieldingCoaches: 0, keepingCoaches: 0, staminaCoaches: 0, psychologists: 0
    } : financesRef.current;
    const activeFixtures = shouldWipe ? [] : fixturesRef.current;
    const activeDiary = shouldWipe ? [] : diaryRef.current;
    const activePavilion = shouldWipe ? null : pavilionRef.current;

    if (result.type === 'squad' && result.players) {
      const merged = result.players.map((newP) => {
        if (!shouldWipe) {
          const existing = activeSquad.find(oldP => isNameMatch(oldP.name, newP.name));
          if (existing) return mergePlayerAndTrackHistory(existing, newP);
        }
        return {
          ...newP,
          history: generateRealisticHistory(newP)
        };
      });
      squadRef.current = merged;
      setSquad(merged);
      if (result.teamName && result.teamName !== 'My Club' && result.teamName !== 'My Battrick IQ Club') {
        localStorage.setItem('bt_team_name', result.teamName);
        window.dispatchEvent(new Event('bt_team_name_updated'));
      }
      saveToLocalStorage(merged, activeFinances, activeFixtures.length > 0 ? activeFixtures : undefined, activePavilion || undefined, activeDiary.length > 0 ? activeDiary : undefined, { squad: true });
      setImportMessage({ text: `Successfully synced ${result.count} players into your squad!`, success: true });
      addSyncLog('squad', `Imported & updated squad roster (${result.count} players)`, 'success');
      
      const avgBtr = Math.round(merged.reduce((sum, p) => sum + p.btRating, 0) / merged.length);
      const weeklyWages = merged.reduce((sum, p) => sum + p.wage, 0);
      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'squad',
        title: 'Squad Roster Synced!',
        message: `Processed and synchronized ${result.count} players from your Battrick squad. Skill parameters, ratings, ages, and weekly wages have been updated.`,
        stats: [
          { label: 'Players Imported', value: result.count },
          { label: 'Average BTR Rating', value: `${avgBtr.toLocaleString()} BTR` },
          { label: 'Weekly Wage Bill', value: `£${weeklyWages.toLocaleString()}` }
        ]
      });
    } else if (result.type === 'nets' && result.players) {
      let updatedCount = 0;
      const merged = activeSquad.map(p => {
        const netMatch = result.players?.find(np => isNameMatch(p.name, np.name));
        if (netMatch) {
          updatedCount++;
          return { ...p, nets: netMatch.nets };
        }
        return p;
      });
      squadRef.current = merged;
      setSquad(merged);
      saveToLocalStorage(merged, activeFinances, activeFixtures.length > 0 ? activeFixtures : undefined, activePavilion || undefined, activeDiary.length > 0 ? activeDiary : undefined);
      setImportMessage({ text: `Matched and synced net training schedules for ${updatedCount} squad players!`, success: true });
      addSyncLog('nets', `Updated training net allocation schedule for ${updatedCount} players`, 'success');
      
      const totalNets = merged.reduce((total, p) => total + (p.nets ? (p.nets.batting + p.nets.bowling + p.nets.keeping + p.nets.stamina + p.nets.fielding) : 0), 0);
      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'nets',
        title: 'Training Nets Synced!',
        message: `Training schedules extracted successfully! Mapped individual net slots to your squad.`,
        stats: [
          { label: 'Players Configured', value: updatedCount },
          { label: 'Total Active Nets', value: totalNets }
        ]
      });
    } else if ((result.type === 'finances' || result.type === 'club') && result.finances) {
      const updatedFin = mergeFinances(activeFinances, result.finances as Partial<ClubFinances>);
      financesRef.current = updatedFin;
      setFinances(updatedFin);
      saveToLocalStorage(activeSquad, updatedFin, activeFixtures.length > 0 ? activeFixtures : undefined, activePavilion || undefined, activeDiary.length > 0 ? activeDiary : undefined, { finances: result.type === 'finances' });
      setImportMessage({ text: result.type === 'club' ? 'Successfully parsed and synced club staff & morale levels!' : `Successfully parsed and synced club finances!`, success: true });
      addSyncLog(result.type, result.type === 'club' ? 'Synchronized club staff levels & morale' : `Synchronized weekly finances & staff ratios`, 'success');
      
      const isClub = result.type === 'club';
      if (!silent) setSuccessModal({
        isOpen: true,
        type: isClub ? 'club' : 'finances',
        title: isClub ? 'Club & Staff Information Synced!' : 'Financial Ledger Updated!',
        message: isClub 
          ? `Club staff levels, member count, team morale, and youth academy condition have been successfully synchronized.`
          : `Weekly finance ledger has been synced. Bank balance, sponsors mood, and staff counts have been updated.`,
        stats: isClub ? [
          { label: 'Club Members', value: updatedFin.members ? updatedFin.members.toLocaleString() : 'N/A' },
          { label: 'PR Officers', value: updatedFin.prOfficers !== undefined ? updatedFin.prOfficers : 'N/A' },
          { label: 'Financial Advisors', value: updatedFin.finAdvisors !== undefined ? updatedFin.finAdvisors : 'N/A' },
          { label: 'Team Morale', value: updatedFin.morale ? updatedFin.morale.charAt(0).toUpperCase() + updatedFin.morale.slice(1) : 'N/A' }
        ] : [
          { label: 'Cash Reserves', value: `£${updatedFin.cash.toLocaleString()}` },
          { label: 'Club Members', value: updatedFin.members.toLocaleString() },
          { label: 'PR Officers', value: updatedFin.prOfficers },
          { label: 'Financial Advisors', value: updatedFin.finAdvisors }
        ]
      });
    } else if (result.type === 'fixtures' && result.fixtures) {
      fixturesRef.current = result.fixtures;
      setFixtures(result.fixtures);
      if (result.teamName && result.teamName !== 'My Club' && result.teamName !== 'My Battrick IQ Club') {
        localStorage.setItem('bt_team_name', result.teamName);
        window.dispatchEvent(new Event('bt_team_name_updated'));
      }
      saveToLocalStorage(activeSquad, activeFinances, result.fixtures, activePavilion || undefined, activeDiary.length > 0 ? activeDiary : undefined, { fixtures: true });
      const teamMsg = result.teamName ? ` for ${result.teamName}` : '';
      setImportMessage({ text: `Successfully parsed and synced ${result.fixtures.length} club fixtures${teamMsg}!`, success: true });
      addSyncLog('fixtures', `Synchronized ${result.fixtures.length} club fixtures${teamMsg}`, 'success');

      // The Draw page itself never carries numeric Team IDs - backfill them
      // in the background from matchinfo.asp (requires a live session; a
      // manually-pasted fixtures page with no credentials just skips this).
      if (directUsername && directPassword) {
        enrichFixtureTeamIds(result.fixtures);
      }

      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'fixtures',
        title: 'Match Fixtures Synced!',
        message: `Parsed and synchronized upcoming match schedules and pitch ratings${result.teamName ? ` for ${result.teamName}` : ''}. The Home page "This Week" schedule has been updated.`,
        stats: [
          { label: 'Fixtures Found', value: result.fixtures.length },
          ...(result.teamName ? [{ label: 'Team / Club', value: result.teamName }] : [])
        ]
      });
    } else if (result.type === 'match' && result.match) {
      const updatedFixtures = result.fixtures || activeFixtures;
      fixturesRef.current = updatedFixtures;
      setFixtures(updatedFixtures);
      if (result.teamName && result.teamName !== 'My Club' && result.teamName !== 'My Battrick IQ Club') {
        localStorage.setItem('bt_team_name', result.teamName);
        window.dispatchEvent(new Event('bt_team_name_updated'));
      }
      saveToLocalStorage(activeSquad, activeFinances, updatedFixtures, activePavilion || undefined, activeDiary.length > 0 ? activeDiary : undefined, { fixtures: true });
      const teamMsg = result.teamName ? ` (${result.teamName})` : '';
      setImportMessage({ text: `Successfully synced match ${result.match.matchId}${teamMsg} into fixtures!`, success: true });
      addSyncLog('fixtures', `Synchronized match ${result.match.matchId} (${result.match.homeTeam} v ${result.match.awayTeam})`, 'success');

      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'fixtures',
        title: 'Match Scorecard Synced!',
        message: `Imported scorecard data for match ${result.match.matchId}. The Home page "This Week" schedule and results have been updated.`,
        stats: [
          { label: 'Match ID', value: result.match.matchId },
          { label: 'Result', value: result.match.result || 'Completed' },
          ...(result.teamName ? [{ label: 'Club Name', value: result.teamName }] : [])
        ]
      });
    } else if (result.type === 'diary' && result.diary) {
      // Diary entries accumulate week-by-week, so merge on matchId/week+date
      // rather than replacing wholesale - a re-sync should update existing
      // rows in place and append genuinely new ones, not duplicate them.
      const merged = [...activeDiary];
      result.diary.forEach(newEntry => {
        const existingIdx = merged.findIndex(e =>
          (newEntry.matchId && e.matchId === newEntry.matchId) ||
          (!newEntry.matchId && e.week === newEntry.week && e.date === newEntry.date && e.description === newEntry.description)
        );
        if (existingIdx >= 0) merged[existingIdx] = { ...merged[existingIdx], ...newEntry };
        else merged.push(newEntry);
      });
      merged.sort((a, b) => (a.week || 0) - (b.week || 0));

      diaryRef.current = merged;
      setDiary(merged);
      saveToLocalStorage(activeSquad, activeFinances, activeFixtures.length > 0 ? activeFixtures : undefined, activePavilion || undefined, merged);
      setImportMessage({ text: `Successfully parsed and synced ${result.diary.length} diary entries!`, success: true });
      addSyncLog('diary', `Synchronized ${result.diary.length} manager diary entries (${merged.length} total on file)`, 'success');

      const gateEntries = merged.filter(e => e.matchId);
      const totalIncome = merged.filter(e => e.amount > 0).reduce((sum, e) => sum + e.amount, 0);
      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'diary',
        title: 'Manager Diary Synced!',
        message: `Weekly income/outgoings ledger parsed and synchronized. Entries tied to a specific match are cross-mapped against your fixtures to build gate-receipt projections.`,
        stats: [
          { label: 'Diary Entries', value: merged.length },
          { label: 'Entries Tied to a Game', value: gateEntries.length },
          { label: 'Total Recorded Income', value: `£${totalIncome.toLocaleString()}` }
        ]
      });
    } else if (result.type === 'pavilion' && result.pavilion) {
      const mergedPavilion: PavilionInfo = {
        ...(activePavilion || {
          groundName: 'HairyBeanBags CG',
          pitchType: 'Flat',
          weather: 'Sunny',
          established: 'Season 42',
          membershipStatus: 'Elite Manager'
        }),
        ...result.pavilion
      };
      pavilionRef.current = mergedPavilion;
      setPavilion(mergedPavilion);

      // Persist stadium data if returned with pavilion or if capacity was parsed
      if (result.stadium && result.stadium.capacity > 0) {
        localStorage.setItem('bt_stadium', JSON.stringify(result.stadium));
        localStorage.setItem('bt_stadium_synced', 'true');
      } else if (result.pavilion?.capacity) {
        const existingStadiumStr = localStorage.getItem('bt_stadium');
        const existingStadium = existingStadiumStr ? JSON.parse(existingStadiumStr) : {};
        const synStadium = {
          ...existingStadium,
          capacity: result.pavilion.capacity,
          groundName: result.pavilion.groundName || existingStadium.groundName || mergedPavilion.groundName,
          pitch: result.pavilion.pitchType || existingStadium.pitch || mergedPavilion.pitchType || 'Flat'
        };
        localStorage.setItem('bt_stadium', JSON.stringify(synStadium));
        localStorage.setItem('bt_stadium_synced', 'true');
      }

      saveToLocalStorage(activeSquad, activeFinances, activeFixtures.length > 0 ? activeFixtures : undefined, mergedPavilion, activeDiary.length > 0 ? activeDiary : undefined, { pavilion: true });
      setImportMessage({ text: `Successfully parsed and synced pavilion details: ${mergedPavilion.groundName}!`, success: true });
      addSyncLog('pavilion', `Synchronized pavilion ground detail (${mergedPavilion.groundName})`, 'success');
      
      // Dispatch storage events so dashboard chips & datasets update immediately across tabs
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new Event('bt_cloud_backup_request'));

      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'pavilion',
        title: 'Pavilion Ground Synced!',
        message: `Club details, active weather, capacity and ground name loaded from pavilion page!`,
        stats: [
          { label: 'Ground Name', value: mergedPavilion.groundName },
          { label: 'Active Weather', value: mergedPavilion.weather },
          ...(mergedPavilion.capacity ? [{ label: 'Capacity', value: `${mergedPavilion.capacity.toLocaleString()} seats` }] : [])
        ]
      });
    } else if (result.type === 'ground' && result.stadium) {
      const stadium = result.stadium || {
        capacity: 14000,
        terracing: 8000,
        grass: 4000,
        seats: 1800,
        boxes: 200,
        pitch: 'Flat'
      };
      localStorage.setItem('bt_stadium', JSON.stringify(stadium));
      localStorage.setItem('bt_stadium_synced', 'true');
      
      let updatedPavilion = activePavilion;
      if (result.pavilion?.groundName || result.pavilion?.pitchType || result.pavilion?.capacity) {
        updatedPavilion = {
          ...(updatedPavilion || {
            groundName: 'HairyBeanBags CG',
            pitchType: 'Flat',
            weather: 'Sunny',
            established: 'Season 42',
            membershipStatus: 'Elite Manager'
          }),
          ...(result.pavilion?.groundName ? { groundName: result.pavilion.groundName } : {}),
          ...(result.pavilion?.pitchType ? { pitchType: result.pavilion.pitchType } : {}),
          ...(stadium.capacity ? { capacity: stadium.capacity } : {})
        };
        pavilionRef.current = updatedPavilion;
        setPavilion(updatedPavilion);
      }

      saveToLocalStorage(activeSquad, activeFinances, activeFixtures.length > 0 ? activeFixtures : undefined, updatedPavilion || undefined, activeDiary.length > 0 ? activeDiary : undefined);
      setImportMessage({ text: `Successfully parsed and synced stadium ground specs!`, success: true });
      addSyncLog('ground', `Updated stadium capacity to ${(stadium.capacity || 0).toLocaleString()} seats`, 'success');

      // Dispatch storage events so dashboard chips & datasets update immediately across tabs
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new Event('bt_cloud_backup_request'));

      if (!silent) setSuccessModal({
        isOpen: true,
        type: 'ground',
        title: 'Stadium Ground Specs Synced!',
        message: `Your stadium's seating categories, ground name, pitch type, and maximum seating capacity have been updated.`,
        stats: [
          { label: 'Ground Name', value: result.pavilion?.groundName || (updatedPavilion?.groundName || 'My Ground') },
          { label: 'Pitch Preparation', value: result.pavilion?.pitchType || (updatedPavilion?.pitchType || 'Flat') },
          { label: 'Total Capacity', value: `${(stadium.capacity || 0).toLocaleString()} seats` }
        ]
      });
    }

    setPasteInput('');
    setTimeout(() => setImportMessage(null), 8000);
  }

  // --- Live Direct Sequential Sync Execution ---
  // Safely parses a fetch Response as JSON. If the server (or an upstream proxy)
  // returns an error or HTML page, this catches it gracefully and returns a clean
  // error object so the sync dial handles it as a normal step failure.
  const safeParseJsonResponse = async (res: Response, context: string): Promise<{ success: boolean; error?: string; [key: string]: any }> => {
    try {
      const raw = await res.text();
      if (!raw || raw.trim().length === 0) {
        return {
          success: false,
          error: `Empty response received during ${context} (HTTP ${res.status}).`
        };
      }
      try {
        const json = JSON.parse(raw);
        return json;
      } catch {
        console.warn(`[SyncHub] Non-JSON payload received during ${context} (status: ${res.status}):`, raw.slice(0, 200));
        
        // Response was not JSON (e.g. HTML proxy error or session redirection)
        if (res.status === 504 || raw.includes('504 Gateway') || raw.includes('Gateway Timeout')) {
          return {
            success: false,
            error: `Battrick servers timed out (HTTP 504). Please try again in a few moments or use the Cut & Paste tab.`
          };
        }
        if (res.status === 502 || res.status === 503) {
          return {
            success: false,
            error: `Battrick service temporarily unavailable (HTTP ${res.status}). Please try again or use the Cut & Paste tab.`
          };
        }
        if (raw.includes('login.asp') || raw.includes('Log In to Battrick')) {
          logoutBattrick();
          return {
            success: false,
            error: `Invalid credentials or session expired during ${context}. Session password has been cleared.`
          };
        }
        return {
          success: false,
          error: `Server returned an HTML or non-JSON response during ${context} (HTTP ${res.status}). Please verify credentials, refresh the page, or use the 1-Click Bookmarklet / Cut & Paste tabs.`
        };
      }
    } catch (networkErr: any) {
      return {
        success: false,
        error: `Network connection error during ${context}: ${networkErr?.message || 'Could not reach server.'}`
      };
    }
  };

  // Accepts an optional explicit list of page ids to sync (kept for
  // flexibility), but the "Run Direct Sync" button always calls this with
  // no argument, using whatever pages are currently ticked in the checklist.
  const handleDirectSync = async (pagesOverride?: string[]) => {
    const pagesToSync = pagesOverride && pagesOverride.length > 0 ? pagesOverride : selectedSyncPages;

    if (!requireAuth('synchronize club data')) {
      return;
    }

    if (pagesToSync.length === 0) {
      setDirectSyncError('Please tick at least one section/page to synchronize below.');
      return;
    }

    setDirectSyncing(true);
    setDirectSyncError(null);
    setDirectPageStatuses(null);
    abortSyncRef.current = false;

    // Build step queue
    const stepDefinitions: Record<string, { label: string; subLabel: string; urlLabel: string; icon: any; color: string }> = {
      squad: {
        label: 'Squad Roster & Skills',
        subLabel: 'Player attributes, age, wages, BTR ratings and records',
        urlLabel: 'squad.asp',
        icon: Users,
        color: 'text-blue-600 bg-blue-50 border-blue-200'
      },
      nets: {
        label: 'Training Nets Allocation',
        subLabel: 'Net training allocations, youth slots & coach assignments',
        urlLabel: 'nets.asp',
        icon: Activity,
        color: 'text-emerald-600 bg-emerald-50 border-emerald-200'
      },
      finances: {
        label: 'Club Financial Accounts',
        subLabel: 'Cash reserves, sponsor weekly income & wage ledger',
        urlLabel: 'finances.asp',
        icon: Coins,
        color: 'text-amber-600 bg-amber-50 border-amber-200'
      },
      diary: {
        label: 'Manager Diary & Cash Book',
        subLabel: 'Weekly income/outgoings ledger, balance history & membership trend',
        urlLabel: 'diary.asp',
        icon: Coins,
        color: 'text-amber-600 bg-amber-50 border-amber-200'
      },
      club: {
        label: 'Club Staff & Morale',
        subLabel: 'Staff specialists, member count & team morale',
        urlLabel: 'club.asp',
        icon: ShieldCheck,
        color: 'text-indigo-600 bg-indigo-50 border-indigo-200'
      },
      fixtures: {
        label: 'Match Fixtures & Calendar',
        subLabel: 'Upcoming league and cup fixtures & scheduled rivals',
        urlLabel: 'fixtures.asp',
        icon: Calendar,
        color: 'text-purple-600 bg-purple-50 border-purple-200'
      },
      pavilion: {
        label: 'Stadium Ground & Pavilion',
        subLabel: 'Arena seating capacity, pitch preparation & weather conditions',
        urlLabel: 'ground.asp',
        icon: StadiumIcon,
        color: 'text-rose-600 bg-rose-50 border-rose-200'
      }
    };

    const initialSteps: SequentialStepItem[] = [
      {
        id: 'auth',
        label: 'Authentication & Session Token',
        subLabel: 'Establishing authenticated ASP session with Battrick.org',
        urlLabel: 'login.asp',
        icon: KeyRound,
        color: 'text-indigo-600 bg-indigo-50 border-indigo-200',
        status: 'pending',
        message: 'Waiting in queue...'
      }
    ];

    pagesToSync.forEach(pageId => {
      const def = stepDefinitions[pageId];
      if (def) {
        initialSteps.push({
          id: pageId,
          label: def.label,
          subLabel: def.subLabel,
          urlLabel: def.urlLabel,
          icon: def.icon,
          color: def.color,
          status: 'pending',
          message: 'Waiting in queue...'
        });
      }
    });

    const totalSteps = initialSteps.length;
    setSequentialModal({
      isOpen: true,
      isProcessing: true,
      isComplete: false,
      hasErrors: false,
      currentStepIndex: 0,
      totalSteps,
      progressPercent: 5,
      activeStepName: 'Step 1 of ' + totalSteps + ': Authentication Handshake',
      activeDetail: 'Authenticating with Battrick servers and generating session token...',
      steps: initialSteps,
      completedStats: []
    });

    const updateStep = (index: number, patch: Partial<SequentialStepItem>) => {
      setSequentialModal(prev => {
        if (!prev) return prev;
        const nextSteps = [...prev.steps];
        if (nextSteps[index]) {
          nextSteps[index] = { ...nextSteps[index], ...patch };
        }
        return { ...prev, steps: nextSteps };
      });
    };

    let activeSessionToken = '';
    let completedCount = 0;
    const collectedStats: { label: string; value: string | number }[] = [];
    const pageStatusRecords: { name: string; success: boolean; error: string | null }[] = [];

    try {
      // 1. STEP 1: AUTHENTICATION
      updateStep(0, {
        status: 'processing',
        message: 'Transmitting credentials to Battrick login gateway...'
      });

      setSequentialModal(prev => prev ? {
        ...prev,
        currentStepIndex: 0,
        activeStepName: `Step 1 of ${totalSteps}: Authenticating with Battrick`,
        activeDetail: `Sending credentials for ${directUsername.trim()}...`,
        progressPercent: Math.round((0.5 / totalSteps) * 100)
      } : null);

      const authRes = await fetch('/api/sync-battrick-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          step: 'login',
          username: directUsername.trim(),
          password: directPassword
        })
      });
      const authData = await safeParseJsonResponse(authRes, 'the login step');

      if (!authRes.ok || !authData.success) {
        handleLogoutDirectSession();
        const errMsg = authData.error || 'Authentication failed. Please verify your credentials or use the Cut & Paste tab.';
        updateStep(0, {
          status: 'failed',
          message: errMsg,
          error: errMsg
        });
        setSequentialModal(prev => prev ? {
          ...prev,
          isProcessing: false,
          hasErrors: true,
          activeStepName: 'Authentication Failed',
          activeDetail: errMsg
        } : null);
        setDirectSyncError(errMsg);
        addSyncLog('auth', `Direct sync authentication failed for ${directUsername}`, 'failed');
        setDirectSyncing(false);
        return;
      }

      activeSessionToken = authData.sessionToken || '';
      updateStep(0, {
        status: 'completed',
        message: '✓ Authenticated successfully with Battrick servers',
        statBadge: 'Session Active'
      });
      addSyncLog('auth', `Authenticated with Battrick servers as ${directUsername}`, 'success');

      setSequentialModal(prev => prev ? {
        ...prev,
        progressPercent: Math.round((1 / totalSteps) * 100),
        activeDetail: 'Authentication handshake complete. Spacing out next request...'
      } : null);

      // Polite spacing delay (750ms) between login and first page fetch
      await new Promise(r => setTimeout(r, 750));

      // 2. PROCESS SELECTED PAGES SEQUENTIALLY
      for (let i = 1; i < initialSteps.length; i++) {
        if (abortSyncRef.current) {
          console.log('[Sequential Sync] Aborted by user.');
          break;
        }

        const currentStep = initialSteps[i];
        const pageKey = currentStep.id;
        const stepNumber = i + 1;

        updateStep(i, {
          status: 'processing',
          message: `Processing step: Fetching ${currentStep.urlLabel} from Battrick...`
        });

        setSequentialModal(prev => prev ? {
          ...prev,
          currentStepIndex: i,
          activeStepName: `Step ${stepNumber} of ${totalSteps}: ${currentStep.label}`,
          activeDetail: `Currently processing ${currentStep.urlLabel} with sequential server spacing...`,
          progressPercent: Math.round(((i + 0.5) / totalSteps) * 100)
        } : null);

        try {
          const pageRes = await fetch('/api/sync-battrick-step', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({
              step: 'fetch',
              pageName: pageKey,
              pageUrl: `https://www.battrick.org/nl/${currentStep.urlLabel}`,
              sessionToken: activeSessionToken,
              username: directUsername.trim(),
              password: directPassword
            }),
            signal: AbortSignal.timeout(15000)
          });

          const pageData = await safeParseJsonResponse(pageRes, currentStep.label);

          if (pageRes.ok && pageData.success && pageData.html) {
            const typeMapping: Record<string, string> = {
              squad: 'squad',
              nets: 'nets',
              finances: 'finances',
              diary: 'diary',
              club: 'club',
              fixtures: 'fixtures',
              pavilion: 'ground'
            };
            const importType = typeMapping[pageKey] || pageKey;

            // Import data into club state and localStorage. Silent + progress
            // so handleImport skips its own popup (the dial panel below shows
            // the per-page confirmation instead) and can label the step.
            handleImport(pageData.html, importType, { silent: true, progress: { current: stepNumber, total: totalSteps } });
            completedCount++;

            let statBadge = 'Synced';
            if (pageKey === 'squad') {
              const parsed = parseBattrickPage(pageData.html);
              const pCount = parsed.players?.length || 0;
              statBadge = `${pCount} Players`;
              collectedStats.push({ label: 'Squad Size', value: `${pCount} Active Players` });
            } else if (pageKey === 'nets') {
              const parsed = parseBattrickPage(pageData.html);
              const netCount = parsed.players?.filter(p => p.nets && (p.nets.batting + p.nets.bowling + p.nets.keeping + p.nets.fielding + p.nets.stamina) > 0).length || 0;
              statBadge = `${netCount} Nets Allocated`;
              collectedStats.push({ label: 'Training Nets', value: `${netCount} Assigned Slots` });
            } else if (pageKey === 'finances') {
              const parsed = parseBattrickPage(pageData.html);
              if (parsed.finances?.cash) {
                statBadge = `£${(parsed.finances.cash / 1000000).toFixed(2)}M Balance`;
                collectedStats.push({ label: 'Club Capital', value: `£${parsed.finances.cash.toLocaleString()}` });
              }
            } else if (pageKey === 'diary') {
              const parsed = parseBattrickPage(pageData.html);
              const dCount = parsed.diary?.length || 0;
              statBadge = `${dCount} Ledger Rows`;
              collectedStats.push({ label: 'Diary Entries', value: `${dCount} Weeks Recorded` });
            } else if (pageKey === 'club') {
              statBadge = 'Staff & Morale';
              collectedStats.push({ label: 'Club Mood', value: 'Morale & Specialists Synced' });
            } else if (pageKey === 'fixtures') {
              const parsed = parseBattrickPage(pageData.html);
              const fCount = parsed.fixtures?.length || 0;
              statBadge = `${fCount} Matches`;
              collectedStats.push({ label: 'Upcoming Fixtures', value: `${fCount} Games Scheduled` });
            } else if (pageKey === 'pavilion') {
              statBadge = 'Ground Specs';
              collectedStats.push({ label: 'Stadium & Pitch', value: 'Capacity & Conditions Loaded' });
            }

            updateStep(i, {
              status: 'completed',
              message: `✓ Completed: ${currentStep.label} (${statBadge})`,
              statBadge
            });

            pageStatusRecords.push({ name: pageKey, success: true, error: null });
            addSyncLog(pageKey, `Direct sync synchronized ${currentStep.label} (${statBadge})`, 'success');

            // "Alert" phase: announce this page's result in the dial before
            // moving on, so the user actually sees each confirmation instead
            // of it flashing straight past to the next fetch.
            setSequentialModal(prev => prev ? {
              ...prev,
              activeStepName: `✓ ${currentStep.label} Synced!`,
              activeDetail: `${statBadge}. ${i < initialSteps.length - 1 ? 'Getting ready for the next page...' : 'Wrapping up...'}`
            } : null);

          } else {
            const errStr = pageData.error || `Failed to fetch ${currentStep.urlLabel}`;
            updateStep(i, {
              status: 'failed',
              message: `❌ ${errStr}`,
              error: errStr
            });
            pageStatusRecords.push({ name: pageKey, success: false, error: errStr });
            addSyncLog(pageKey, `Direct sync failed for ${currentStep.label}: ${errStr}`, 'failed');

            setSequentialModal(prev => prev ? {
              ...prev,
              activeStepName: `⚠ ${currentStep.label} Skipped`,
              activeDetail: `${errStr} ${i < initialSteps.length - 1 ? '- continuing with the next page...' : ''}`
            } : null);
          }
        } catch (stepErr: any) {
          console.error(`[Sequential Sync] Error on ${pageKey}:`, stepErr);
          const errStr = stepErr.message || 'Network communication error';
          updateStep(i, {
            status: 'failed',
            message: `❌ ${errStr}`,
            error: errStr
          });
          pageStatusRecords.push({ name: pageKey, success: false, error: errStr });
          addSyncLog(pageKey, `Direct sync step error on ${currentStep.label}: ${errStr}`, 'failed');

          setSequentialModal(prev => prev ? {
            ...prev,
            activeStepName: `⚠ ${currentStep.label} Skipped`,
            activeDetail: `${errStr} ${i < initialSteps.length - 1 ? '- continuing with the next page...' : ''}`
          } : null);
        }

        setSequentialModal(prev => prev ? {
          ...prev,
          progressPercent: Math.round(((i + 1) / totalSteps) * 100),
          completedStats: [...collectedStats]
        } : null);

        // Polite 3000ms (3.0s) sequential rate-limiting protection delay before moving to the next page
        if (i < initialSteps.length - 1) {
          setSequentialModal(prev => prev ? {
            ...prev,
            activeDetail: `✓ ${currentStep.label} Synced! Spacing out next request (3.0s delay) to respect Battrick rate limits...`
          } : null);
          for (let s = 0; s < 30; s++) {
            if (abortSyncRef.current) break;
            await new Promise(r => setTimeout(r, 100));
          }
        }
      }

      if (abortSyncRef.current) {
        setDirectSyncing(false);
        setSequentialModal(null);
        return;
      }

      setDirectPageStatuses(pageStatusRecords);

      // 3. ALL STEPS FINISHED
      const anyStepFailed = pageStatusRecords.some(p => !p.success);

      setSequentialModal(prev => prev ? {
        ...prev,
        isProcessing: false,
        isComplete: true,
        hasErrors: anyStepFailed,
        progressPercent: 100,
        activeStepName: anyStepFailed ? 'Sequential Sync Finished with Warnings' : 'Sequential Sync Completed Successfully!',
        activeDetail: `Processed all ${totalSteps} sequential steps (${completedCount} of ${totalSteps - 1} club pages synchronized).`,
        completedStats: collectedStats
      } : null);

      if (completedCount > 0) {
        setImportMessage({
          text: `⚡ Sequential Direct Sync completed! Successfully synchronized ${completedCount} club modules.`,
          success: true
        });
      }
      // Note: the Battrick session password is intentionally NOT cleared here.
      // It stays authenticated for the rest of this browser session (see
      // BattrickAuthContext) so every other sync button keeps working without
      // asking the user to log in again.

    } catch (globalErr: any) {
      console.error('[Sequential Sync Global Error]', globalErr);
      setSequentialModal(prev => prev ? {
        ...prev,
        isProcessing: false,
        hasErrors: true,
        activeStepName: 'Sync Interrupted',
        activeDetail: globalErr.message || 'An unexpected error occurred during sequential processing.'
      } : null);
      setDirectSyncError(globalErr.message || 'Sync error occurred.');
    } finally {
      setDirectSyncing(false);
    }
  };

  const loadAllSamplesAtOnce = () => {
    const squadResult = parseBattrickPage(SAMPLE_SQUAD_HTML);
    const netsResult = parseBattrickPage(SAMPLE_NETS_HTML);
    const financesResult = parseBattrickPage(SAMPLE_FINANCES_HTML);
    const clubResult = parseBattrickPage(SAMPLE_CLUB_HTML);
    const fixturesResult = parseBattrickPage(SAMPLE_FIXTURES_HTML);
    const pavilionResult = parseBattrickPage(SAMPLE_PAVILION_HTML);

    let parsedSquad: BattrickPlayer[] = squadResult.type === 'squad' && squadResult.players ? squadResult.players : [];
    if (netsResult.type === 'nets' && netsResult.players && parsedSquad.length > 0) {
      parsedSquad = parsedSquad.map(p => {
        const netMatch = netsResult.players?.find(np => isNameMatch(p.name, np.name));
        return netMatch ? { ...p, nets: netMatch.nets } : p;
      });
    }

    let parsedFinances: ClubFinances = {
      cash: 4521850,
      members: 1450,
      prOfficers: 4,
      finAdvisors: 2,
      sponsorsIncome: 42500,
      gateReceipts: 65000,
      interestReceived: 1250,
      playerWages: 26850,
      staffWages: 7500,
      morale: 'superb',
      sponsorsMood: 'wonderful'
    };

    if (financesResult.finances) parsedFinances = { ...parsedFinances, ...financesResult.finances };
    if (clubResult.finances) parsedFinances = { ...parsedFinances, ...clubResult.finances };

    const parsedFixtures: BattrickGame[] = fixturesResult.type === 'fixtures' && fixturesResult.fixtures ? fixturesResult.fixtures : [];
    const parsedPavilion: PavilionInfo | null = pavilionResult.type === 'pavilion' && pavilionResult.pavilion ? pavilionResult.pavilion as PavilionInfo : null;

    localStorage.setItem('bt_stadium', JSON.stringify({
      terracing: 8000,
      grass: 4000,
      seats: 1800,
      boxes: 200,
      capacity: 14000
    }));
    localStorage.setItem('bt_stadium_synced', 'true');
    localStorage.setItem('bt_is_demo', 'true');

    setSquad(parsedSquad);
    setFinances(parsedFinances);
    setFixtures(parsedFixtures);
    setPavilion(parsedPavilion);
    
    saveToLocalStorage(parsedSquad, parsedFinances, parsedFixtures, parsedPavilion || undefined, undefined, { skip: true });

    setImportMessage({
      text: "⚡ Success! Loaded complete Demo Club: 11 active players, custom training nets, £4.5M bank cash, 1,450 club members, active fixtures & stadium specs.",
      success: true
    });
    addSyncLog('demo', 'Loaded complete BattrickIQ Demo Club playground', 'success');

    setSuccessModal({
      isOpen: true,
      type: 'demo',
      title: 'Demo Club Profile Loaded!',
      message: 'You have loaded the complete Battrick IQ demo playground! The local database has been pre-populated with a full club setup, including squad players, nets training schedules, financials, match fixtures, and pitch ground conditions.',
      stats: [
        { label: 'Roster Size', value: '11 Active Players' },
        { label: 'Weekly Finances', value: '£4.52M Capital' },
        { label: 'Fixture Games', value: 'Synchronized' },
        { label: 'Pitch Turf Type', value: 'Flat Pitch' }
      ]
    });

    setTimeout(() => setImportMessage(null), 8000);
  };

  const confirmClearAllData = () => {
    setSquad([]);
    setFixtures([]);
    setPavilion(null);
    setFinances({
      cash: 0,
      members: 0,
      prOfficers: 0,
      finAdvisors: 0,
      sponsorsIncome: 0,
      gateReceipts: 0,
      interestReceived: 0,
      playerWages: 0,
      staffWages: 0,
      morale: 'respectable',
      sponsorsMood: 'respectable',
      membersConfidence: 'respectable',
      academyCondition: 'feeble',
      academyInvestment: 0,
      academyIts: 0,
      bowlingCoaches: 0,
      battingCoaches: 0,
      fieldingCoaches: 0,
      keepingCoaches: 0,
      staminaCoaches: 0,
      psychologists: 0
    });
    localStorage.removeItem('bt_squad');
    localStorage.removeItem('bt_finances');
    localStorage.removeItem('bt_stadium');
    localStorage.removeItem('bt_fixtures');
    localStorage.removeItem('bt_pavilion');
    localStorage.removeItem('bt_sync_logs');
    localStorage.removeItem('bt_is_demo');
    localStorage.removeItem('bt_finances_synced');
    localStorage.removeItem('bt_stadium_synced');
    localStorage.removeItem('bt_pavilion_synced');
    setSyncLogs([]);
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new Event('bt_cloud_backup_request'));
    setImportMessage({ text: 'All local database records wiped clean.', success: true });
    setShowWipeConfirm(false);
    setTimeout(() => setImportMessage(null), 3000);
  };

  const activeNetsCount = squad.reduce((total, p) => {
    const pNets = p.nets ? (p.nets.batting + p.nets.bowling + p.nets.keeping + p.nets.stamina + p.nets.fielding) : 0;
    return total + (pNets > 0 ? 1 : 0);
  }, 0);

  const averageBtr = squad.length > 0 
    ? Math.round(squad.reduce((sum, p) => sum + p.btRating, 0) / squad.length)
    : 0;

  const totalWages = squad.reduce((sum, p) => sum + p.wage, 0);

  const averageAge = squad.length > 0 
    ? (squad.reduce((sum, p) => sum + p.age, 0) / squad.length).toFixed(1)
    : '0';

  return (
    <div className="flex flex-col gap-6 animate-fadeIn" id="synced-dashboard">
      {squad.length > 0 ? (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0 border border-emerald-100">
                <CheckCircle className="w-5.5 h-5.5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-800">Your Battrick Club is Active & Synced</h4>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Roster, net schedules, fixtures list, ground configuration, and weekly finances are parsed and active.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setShowSyncControls(!showSyncControls)}
                className="px-3.5 py-1.5 text-xs font-bold bg-white text-slate-700 hover:text-indigo-600 border border-slate-200 hover:border-indigo-200 rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {showSyncControls ? "Hide Import Box" : "Import / Resync Data"}
              </button>
              <button
                onClick={() => setShowWipeConfirm(true)}
                className="px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 border border-slate-200 hover:border-rose-100 rounded-lg transition flex items-center gap-1.5 cursor-pointer"
                title="Delete stored club details"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>

          {importMessage && (
            <div className={`p-4 rounded-xl text-xs font-semibold flex items-start gap-2.5 border animate-scaleUp ${
              importMessage.success ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}>
              <AlertCircle className="w-4.5 h-4.5 text-slate-600 shrink-0 mt-0.5" />
              <span>{importMessage.text}</span>
            </div>
          )}

          {/* Pavilion status */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <h4 className="text-xs font-bold font-mono text-slate-400 uppercase tracking-wider">
                Club Pavilion & Status Overview
              </h4>
              <span className="text-[10px] font-mono font-semibold bg-blue-50 text-blue-700 px-2 py-0.5 rounded border border-blue-100">
                {pavilion?.membershipStatus || "Elite Manager"}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-4">
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Ground Arena</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block truncate">
                  {pavilion?.groundName || "Battrick Arena"}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Pitch Type</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block">
                  {pavilion?.pitchType || "Flat Pitch"}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Weather</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block text-amber-600 font-bold">
                  ☀ {pavilion?.weather || "Sunny"}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Sponsors Mood</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block capitalize text-emerald-600">
                  {finances.sponsorsMood || "ecstatic"}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Club Morale</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block capitalize text-blue-600">
                  {finances.morale || "sublime"}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Members Conf.</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block capitalize text-indigo-600">
                  {finances.membersConfidence || "sublime"}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="text-[9px] text-slate-400 font-mono font-bold uppercase block">Youth Academy</span>
                <span className="text-xs font-extrabold text-slate-800 mt-1 block capitalize text-violet-600">
                  {finances.academyCondition ? `${finances.academyCondition} (${finances.academyIts || 0} ITS)` : "feeble"}
                </span>
              </div>
            </div>
          </div>

          {/* Performance At-A-Glance Metric Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" id="metrics-dashboard">
            <div className="bg-white border border-slate-200/80 p-4.5 rounded-xl shadow-sm flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-slate-400 font-bold font-mono uppercase tracking-wider">Squad Strength</span>
                <span className="text-xl font-display font-black text-slate-800 tracking-tight mt-1">{squad.length} Players</span>
                <span className="text-[10px] text-slate-500 mt-1 font-semibold flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {activeNetsCount} Assigned to Nets
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-blue-50 text-blue-600"><Users className="w-5.5 h-5.5" /></div>
            </div>

            <div className="bg-white border border-slate-200/80 p-4.5 rounded-xl shadow-sm flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-slate-400 font-bold font-mono uppercase tracking-wider">Liquid Club Capital</span>
                <span className="text-xl font-display font-black text-slate-800 tracking-tight mt-1">
                  {finances.cash > 0 ? `£${finances.cash.toLocaleString()}` : "Sync finances"}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 font-semibold">
                  {finances.members > 0 ? `${finances.members.toLocaleString()} Members` : "No financial ledger"}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600"><Coins className="w-5.5 h-5.5" /></div>
            </div>

            <div className="bg-white border border-slate-200/80 p-4.5 rounded-xl shadow-sm flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-slate-400 font-bold font-mono uppercase tracking-wider">Squad Rating Index</span>
                <span className="text-xl font-display font-black text-slate-800 tracking-tight mt-1">{averageBtr.toLocaleString()} BTR</span>
                <span className="text-[10px] text-slate-500 mt-1 font-semibold">Average Age: {averageAge} Years</span>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600"><Trophy className="w-5.5 h-5.5" /></div>
            </div>

            <div className="bg-white border border-slate-200/80 p-4.5 rounded-xl shadow-sm flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-slate-400 font-bold font-mono uppercase tracking-wider">Weekly Wages</span>
                <span className="text-xl font-display font-black text-slate-800 tracking-tight mt-1">£{totalWages.toLocaleString()}</span>
                <span className="text-[10px] text-slate-500 mt-1 font-semibold">Staff Wages: £{(finances.staffWages || 0).toLocaleString()}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600"><Calculator className="w-5.5 h-5.5" /></div>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 md:p-8 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[10.5px] font-bold font-mono tracking-wider uppercase mb-3">
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              Strategic Cricket Intelligence
            </div>
            <h2 className="text-2xl sm:text-3xl font-display font-black tracking-tight text-slate-900 leading-tight">
              Synchronize & Manage Your Battrick Club
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-2.5 leading-relaxed max-w-2xl">
              Connect your active Battrick club using <strong>Direct Background Sync</strong> (1-click login) or <strong>Cut & Paste</strong> to instantly populate your player roster, net training schedules, finances, fixtures, and stadium capacity.
            </p>
          </div>
          <div className="flex flex-col items-center gap-3 shrink-0">
            {!hasEverSynced && (
              <button
                type="button"
                onClick={loadAllSamplesAtOnce}
                className="px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center gap-1.5 cursor-pointer font-sans"
              >
                <Sparkles className="w-4 h-4" />
                Explore with Demo Club
              </button>
            )}
          </div>
        </div>
      )}

      <SeasonCard />

      {/* Sync Box (Available in both states) */}
      {(showSyncControls || squad.length === 0) && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 mb-4">
            <h3 className="font-display font-bold text-base text-slate-800 flex items-center gap-2">
              <Upload className="w-5 h-5 text-indigo-600" />
              Club Synchronization Hub
            </h3>
          </div>

          {/* Clean 2-Tab Navigation */}
          <div className="flex border-b border-slate-200 mb-5">
            <button
              type="button"
              onClick={() => setImportTab('direct')}
              className={`flex-1 py-3 text-xs sm:text-sm font-bold border-b-2 transition flex items-center justify-center gap-2 ${
                importTab === 'direct'
                  ? 'border-indigo-600 text-indigo-600 bg-indigo-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
              }`}
            >
              <Wifi className="w-4 h-4 text-emerald-600" />
              <span>Direct Sync (1-Click Background)</span>
            </button>
            <button
              type="button"
              onClick={() => setImportTab('paste')}
              className={`flex-1 py-3 text-xs sm:text-sm font-bold border-b-2 transition flex items-center justify-center gap-2 ${
                importTab === 'paste'
                  ? 'border-indigo-600 text-indigo-600 bg-indigo-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
              }`}
            >
              <Clipboard className="w-4 h-4 text-slate-500" />
              <span>Cut & Paste (Manual Text / HTML)</span>
            </button>
          </div>

          {/* Tab 1: Direct Sync */}
          {importTab === 'direct' && (
            <div className="flex flex-col gap-5 animate-fadeIn text-xs">
              <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200/80 rounded-xl p-4">
                <h4 className="font-bold text-emerald-950 font-sans text-sm flex items-center gap-1.5">
                  <Wifi className="w-4.5 h-4.5 text-emerald-600" />
                  Direct 1-Click Background Synchronization
                </h4>
                <p className="text-emerald-800/90 mt-1 leading-relaxed font-sans text-xs">
                  Enter your Battrick.org login credentials. BattrickIQ logs in securely in the background and retrieves your chosen club pages simultaneously — no manual copy-pasting required!
                </p>
              </div>

              {/* Battrick Session Status (credentials are entered once via the auth bar at the top of the app) */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="flex items-center justify-between mb-1 flex-wrap gap-2">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
                    1. Battrick Account Session
                  </span>
                  {isBattrickAuthenticated ? (
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-100/90 px-2 py-0.5 rounded-md border border-emerald-200 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        Connected as {directUsername}
                      </span>
                      <button
                        type="button"
                        onClick={handleLogoutDirectSession}
                        className="text-[11px] font-mono font-bold text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-2 py-1 rounded-md border border-rose-200 transition cursor-pointer flex items-center gap-1.5"
                        title="Log out and remove stored password from this session"
                      >
                        <LogOut className="w-3 h-3" />
                        <span>Log Out / Clear Session</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={openPrompt}
                      className="text-[11px] font-mono font-bold text-white bg-amber-600 hover:bg-amber-700 px-2.5 py-1 rounded-md transition cursor-pointer flex items-center gap-1.5"
                    >
                      <Lock className="w-3 h-3" />
                      <span>Connect Battrick Account</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 font-sans mt-1">
                  {isBattrickAuthenticated
                    ? 'This login is shared across the whole app for the rest of your session \u2014 every sync button below (and on Opponent Scout / League Standings) will use it automatically.'
                    : 'Not connected yet. Use the "Connect Battrick" bar at the top of the page to authenticate once for this session.'}
                </p>
              </div>

              {/* Configurable Sync Sections Checklist */}
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3 flex-wrap gap-2">
                  <div>
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
                      2. Choose What to Synchronize
                    </span>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Tick each page you wish to fetch and update in your BattrickIQ manager database:
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={selectAllPages}
                      className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={deselectAllPages}
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-700 bg-slate-100 hover:bg-slate-200 px-2.5 py-1 rounded-md transition"
                    >
                      Clear All
                    </button>
                  </div>
                </div>

                {/* 2-Column Grid of Toggle Checkboxes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {AVAILABLE_SYNC_OPTIONS.map((opt) => {
                    const isChecked = selectedSyncPages.includes(opt.id);
                    const IconComponent = opt.icon;
                    return (
                      <div
                        key={opt.id}
                        onClick={() => toggleSyncPage(opt.id)}
                        className={`p-3 rounded-xl border transition cursor-pointer flex items-start gap-3 select-none ${
                          isChecked 
                            ? 'bg-indigo-50/50 border-indigo-300 ring-1 ring-indigo-300/40 shadow-xs' 
                            : 'bg-slate-50/60 border-slate-200 hover:border-slate-300 opacity-75'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0 text-indigo-600">
                          {isChecked ? (
                            <CheckSquare className="w-4.5 h-4.5 text-indigo-600 fill-indigo-100" />
                          ) : (
                            <Square className="w-4.5 h-4.5 text-slate-400" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                              <span className={`w-5 h-5 rounded flex items-center justify-center text-[10px] ${opt.color}`}>
                                <IconComponent className="w-3 h-3" />
                              </span>
                              {opt.label}
                            </span>
                            <span className="text-[9px] font-mono text-slate-400 bg-white border border-slate-200 px-1.5 py-0.2 rounded">
                              {opt.url}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                            {opt.description}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Sync Trigger Buttons */}
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => handleDirectSync()}
                  disabled={directSyncing || diagnosticRunning || selectedSyncPages.length === 0}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm px-5 py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer font-sans"
                >
                  {directSyncing ? (
                    <RefreshCw className="w-4.5 h-4.5 animate-spin" />
                  ) : (
                    <Wifi className="w-4.5 h-4.5" />
                  )}
                  {directSyncing 
                    ? 'Connecting & fetching selected pages in background...' 
                    : `Run Direct Sync (${selectedSyncPages.length} pages selected)`}
                </button>

                <button
                  type="button"
                  onClick={runDiagnosticTest}
                  disabled={directSyncing || diagnosticRunning}
                  className="px-4 py-3 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer font-sans shrink-0"
                  title="Run a real-time connectivity & handshake test between this server and Battrick"
                >
                  {diagnosticRunning ? (
                    <RefreshCw className="w-4 h-4 animate-spin text-amber-400" />
                  ) : (
                    <Activity className="w-4 h-4 text-amber-400" />
                  )}
                  <span>{diagnosticRunning ? 'Testing Connection...' : 'Test Connection & Logs'}</span>
                </button>
              </div>
              <p className="text-[10px] text-slate-400 -mt-1.5">
                <strong className="text-slate-500">Run Direct Sync</strong> steps through every ticked section/page — squad → nets → finances → club → fixtures → pavilion — one at a time, showing the record count returned for each before moving to the next. Tick "select all" above to sync everything in one run.
              </p>

              {/* Real-time Diagnostic Log Console */}
              {diagnosticResult && (
                <div className="border border-slate-700 bg-slate-950 rounded-xl p-4 text-slate-200 shadow-md animate-fadeIn font-mono text-[11px]">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-2.5">
                    <div className="flex flex-col">
                      <span className="font-bold flex items-center gap-2 text-slate-100">
                        <span className={`w-2.5 h-2.5 rounded-full ${diagnosticResult.success ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                        Live Server-to-Battrick Connection Diagnostics
                      </span>
                      {diagnosticResult.backendVersion && (
                        <span className="text-[10px] text-slate-400 pl-4.5 mt-0.5 flex items-center gap-1.5 font-mono">
                          <span className="text-emerald-400">● Backend Active:</span>
                          <span className="text-indigo-300 font-semibold">{diagnosticResult.backendVersion}</span>
                        </span>
                      )}
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      diagnosticResult.success ? 'bg-emerald-950 text-emerald-300 border border-emerald-800' : 'bg-rose-950 text-rose-300 border border-rose-800'
                    }`}>
                      {diagnosticResult.success ? 'All Tests Passed' : 'Test Issue Encountered'}
                    </span>
                  </div>

                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    {diagnosticResult.log.map((entry, idx) => (
                      <div key={idx} className={`leading-relaxed ${
                        entry.includes('Failed') || entry.includes('Exception') || entry.includes('failed')
                          ? 'text-rose-400 font-semibold'
                          : entry.includes('Success') || entry.includes('Authenticated')
                          ? 'text-emerald-400 font-semibold'
                          : 'text-slate-300'
                      }`}>
                        {entry}
                      </div>
                    ))}
                  </div>

                  {diagnosticResult.error && (
                    <div className="mt-3 p-2.5 bg-rose-950/70 border border-rose-800/80 rounded-lg text-rose-200 text-xs">
                      <strong>Diagnostic Result:</strong> {diagnosticResult.error}
                    </div>
                  )}
                </div>
              )}

              {/* Error Box */}
              {directSyncError && (
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 animate-fadeIn">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
                    <div className="leading-relaxed">
                      <span className="font-bold block text-sm">Direct Sync Issue</span>
                      <span className="text-xs text-rose-700">{directSyncError}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImportTab('paste')}
                    className="shrink-0 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold text-xs shadow-sm transition flex items-center gap-1.5 cursor-pointer font-sans"
                  >
                    <Clipboard className="w-3.5 h-3.5" />
                    Switch to Cut & Paste Tab
                  </button>
                </div>
              )}

              {/* Page Results Feedback */}
              {directPageStatuses && (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden bg-white shadow-sm">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 font-mono font-bold text-[10px] uppercase text-slate-400">
                    Direct Background Sync Results
                  </div>
                  {directPageStatuses.map((p) => (
                    <div key={p.name} className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="font-bold text-slate-800 capitalize font-sans text-xs flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-slate-300" />
                        {p.name}
                      </span>
                      {p.success ? (
                        <span className="flex items-center gap-1 text-emerald-600 font-bold text-xs bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200/60">
                          <Check className="w-3.5 h-3.5" /> Synchronized
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-rose-600 font-bold text-xs bg-rose-50 px-2 py-0.5 rounded border border-rose-200/60" title={p.error || ''}>
                          <AlertCircle className="w-3.5 h-3.5" /> Failed
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Cut & Paste */}
          {importTab === 'paste' && (
            <div className="flex flex-col gap-4 animate-fadeIn text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                <h4 className="font-bold text-slate-800 font-sans text-sm flex items-center gap-1.5">
                  <Clipboard className="w-4 h-4 text-indigo-600" />
                  Cut & Paste Manual Data Importer
                </h4>
                <p className="text-slate-600 mt-1 leading-relaxed font-sans text-xs">
                  Simply open any Battrick page (Squad, Training Nets, Finances, Club, Fixtures, or Ground), select all (<kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">Ctrl+A</kbd> / <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">Cmd+A</kbd>), copy it (<kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">Ctrl+C</kbd> / <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">Cmd+C</kbd>), and paste it into the box below.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-[11px] font-bold text-slate-700 font-sans">
                  Target Page Content Detection:
                </label>
                <select
                  value={selectedMapping}
                  onChange={(e) => setSelectedMapping(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                >
                  <option value="auto">Auto-Detect Page (Recommended)</option>
                  <option value="squad">Squad Roster (squad.asp)</option>
                  <option value="nets">Training Nets (nets.asp)</option>
                  <option value="finances">Club Finances (finances.asp)</option>
                  <option value="club">Club Staff & Morale (club.asp)</option>
                  <option value="fixtures">Match Fixtures (fixtures.asp)</option>
                  <option value="ground">Stadium & Pavilion (ground.asp)</option>
                </select>
              </div>

              <textarea
                id="sync-textarea-pasted"
                rows={7}
                value={pasteInput}
                onChange={(e) => setPasteInput(e.target.value)}
                placeholder="Paste raw Battrick text or webpage HTML content here (e.g. copied from squad.asp, nets.asp, finances.asp)..."
                className="w-full p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 font-mono placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 shadow-inner"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleImport(pasteInput, selectedMapping === 'auto' ? undefined : selectedMapping)}
                  disabled={!pasteInput.trim()}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold shadow-sm transition flex items-center justify-center gap-2 cursor-pointer font-sans"
                >
                  <RefreshCw className="w-4 h-4" />
                  Analyze & Parse Content
                </button>
                {pasteInput && (
                  <button
                    type="button"
                    onClick={() => setPasteInput('')}
                    className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sync Logs Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
          <h3 className="font-display font-bold text-sm text-slate-800 flex items-center gap-2">
            <ShieldCheck className="w-4.5 h-4.5 text-indigo-600" />
            Last Synchronized Log Records
          </h3>
          <span className="text-[10px] font-mono font-semibold bg-slate-100 text-slate-600 px-2 py-0.5 rounded border border-slate-200">
            {syncLogs.length} Records Stored
          </span>
        </div>

        {syncLogs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead>
                <tr className="border-b border-slate-100 font-mono font-bold text-slate-400 text-[10px] uppercase">
                  {renderLogsHeader('Date & Time', 'timestamp', 'pb-2.5')}
                  {renderLogsHeader('Category', 'type', 'pb-2.5')}
                  {renderLogsHeader('Sync Details', 'description', 'pb-2.5')}
                  {renderLogsHeader('Status', 'status', 'pb-2.5 text-right')}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...syncLogs]
                  .sort((a, b) => {
                    let valA = a[logsSortField as keyof typeof a] || '';
                    let valB = b[logsSortField as keyof typeof b] || '';

                    return logsSortDirection === 'asc' 
                      ? valA.localeCompare(valB) 
                      : valB.localeCompare(valA);
                  })
                  .map((log, index) => (
                    <tr key={index} className="hover:bg-slate-50/50 transition">
                      <td className="py-2.5 font-semibold font-mono text-slate-700">
                        {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </td>
                      <td className="py-2.5 capitalize font-bold text-slate-800">{log.type}</td>
                      <td className="py-2.5 font-medium text-slate-700">{log.description}</td>
                      <td className="py-2.5 text-right">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          log.status === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 'bg-rose-50 text-rose-700 border-rose-100'
                        }`}>
                          {log.status === 'success' ? 'Synced' : 'Failed'}
                        </span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-center py-6 text-slate-400 text-xs">
            No sync history logs recorded yet. Use Direct Sync or Cut & Paste above to populate your club.
          </div>
        )}
      </div>

      {/* Wipe confirmation */}
      {showWipeConfirm && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[99999] flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setShowWipeConfirm(false); }}
        >
          <div className="bg-white border border-slate-200 shadow-2xl rounded-2xl max-w-md w-full p-6 text-center flex flex-col items-center gap-4 animate-scaleUp">
            <div className="w-14 h-14 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
              <Trash2 className="w-7 h-7" />
            </div>
            <div>
              <h3 className="font-display font-extrabold text-lg text-slate-900">Reset Club Data?</h3>
              <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                This will clear stored local club data so you can resynchronize clean data from scratch.
              </p>
            </div>
            <div className="flex gap-3 w-full mt-4">
              <button
                type="button"
                onClick={() => setShowWipeConfirm(false)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs py-2.5 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmClearAllData}
                className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs py-2.5 rounded-xl transition shadow-md cursor-pointer"
              >
                Reset Data
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Sequential Direct Sync progress dial - shows every page as it's
          fetched, with a per-page confirmation badge, and clearly announces
          "processing next step" as it moves down the queue. */}
      {sequentialModal && sequentialModal.isOpen && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[99999] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              abortSyncRef.current = true;
              setSequentialModal(null);
              setDirectSyncing(false);
            }
          }}
        >
          <div className="relative bg-white border border-slate-200 shadow-2xl rounded-2xl max-w-lg w-full p-6 flex flex-col gap-5 animate-scaleUp max-h-[90vh] overflow-y-auto">
            {/* Top Close Button */}
            <button
              type="button"
              onClick={() => {
                abortSyncRef.current = true;
                setSequentialModal(null);
                setDirectSyncing(false);
              }}
              className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
              title="Close & Cancel Sync"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Progress dial */}
            <div className="flex flex-col items-center gap-3">
              <div className="relative w-28 h-28 flex-shrink-0">
                <svg viewBox="0 0 120 120" className="w-28 h-28 -rotate-90">
                  <circle cx="60" cy="60" r="52" fill="none" stroke="#e2e8f0" strokeWidth="10" />
                  <circle
                    cx="60" cy="60" r="52" fill="none"
                    stroke={sequentialModal.isComplete ? (sequentialModal.hasErrors ? '#f43f5e' : '#10b981') : '#6366f1'}
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 52}
                    strokeDashoffset={2 * Math.PI * 52 * (1 - sequentialModal.progressPercent / 100)}
                    style={{ transition: 'stroke-dashoffset 0.5s ease, stroke 0.3s ease' }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  {sequentialModal.isComplete ? (
                    sequentialModal.hasErrors
                      ? <AlertCircle className="w-8 h-8 text-rose-500" />
                      : <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                  ) : (
                    <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
                  )}
                  <span className="text-xs font-black text-slate-700 mt-1">{sequentialModal.progressPercent}%</span>
                </div>
              </div>
              <div className="text-center">
                <h3 className="font-display font-extrabold text-base text-slate-900">{sequentialModal.activeStepName}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{sequentialModal.activeDetail}</p>
              </div>
            </div>

            {/* Per-page status panel - one row per page, each becoming its
                own confirmation box the instant it completes */}
            <div className="flex flex-col gap-2">
              {sequentialModal.steps.map((step) => {
                const Icon = step.icon;
                return (
                  <div
                    key={step.id}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-all duration-300 ${
                      step.status === 'completed' ? 'bg-emerald-50 border-emerald-200' :
                      step.status === 'failed' ? 'bg-rose-50 border-rose-200' :
                      step.status === 'processing' ? 'bg-indigo-50 border-indigo-200 ring-2 ring-indigo-100' :
                      'bg-slate-50 border-slate-100'
                    }`}
                  >
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                      step.status === 'completed' ? 'bg-emerald-100 text-emerald-600' :
                      step.status === 'failed' ? 'bg-rose-100 text-rose-600' :
                      step.status === 'processing' ? 'bg-indigo-100 text-indigo-600' :
                      'bg-slate-100 text-slate-400'
                    }`}>
                      {step.status === 'processing' ? <Loader2 className="w-4 h-4 animate-spin" /> :
                       step.status === 'completed' ? <Check className="w-4 h-4" /> :
                       step.status === 'failed' ? <XCircle className="w-4 h-4" /> :
                       <Icon className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 truncate">{step.label}</span>
                        {step.statBadge && step.status === 'completed' && (
                          <span className="text-[10px] font-black text-emerald-700 bg-emerald-100 rounded-full px-2 py-0.5 flex-shrink-0">
                            {step.statBadge}
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] mt-0.5 truncate ${step.status === 'failed' ? 'text-rose-600' : 'text-slate-500'}`}>
                        {step.message}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            {sequentialModal.isComplete ? (
              <button
                type="button"
                onClick={() => setSequentialModal(null)}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-3 rounded-xl transition shadow-md cursor-pointer"
              >
                {sequentialModal.hasErrors ? 'Got It - Review Warnings' : 'Awesome, All Synced!'}
              </button>
            ) : (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 text-indigo-500 animate-spin" />
                  <p className="text-[11px] text-slate-500 font-medium">
                    Syncing step {sequentialModal.currentStepIndex + 1} of {sequentialModal.totalSteps}...
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    abortSyncRef.current = true;
                    setSequentialModal(null);
                    setDirectSyncing(false);
                  }}
                  className="text-xs font-bold text-slate-500 hover:text-rose-600 px-3 py-1.5 rounded-lg border border-slate-200 hover:border-rose-200 hover:bg-rose-50 transition cursor-pointer"
                >
                  Cancel Sync
                </button>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Success Modal */}
      {successModal && successModal.isOpen && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[99999] flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setSuccessModal(null); }}
        >
          <div className="bg-white border border-slate-200 shadow-2xl rounded-2xl max-w-md w-full p-6 text-center flex flex-col items-center gap-4 animate-scaleUp">
            <div className="w-14 h-14 rounded-full flex items-center justify-center bg-emerald-50 text-emerald-600 border border-emerald-200">
              <CheckCircle className="w-7 h-7" />
            </div>
            <div>
              <h3 className="font-display font-extrabold text-lg text-slate-900">{successModal.title}</h3>
              <p className="text-xs text-slate-500 mt-2 leading-relaxed">{successModal.message}</p>
            </div>
            {successModal.stats && (
              <div className="grid grid-cols-2 gap-2.5 w-full my-1.5">
                {successModal.stats.map((stat, idx) => (
                  <div key={idx} className="bg-slate-50 border border-slate-100 rounded-xl p-3 text-left">
                    <span className="text-[10px] text-slate-400 font-mono font-bold uppercase tracking-wider block leading-none mb-1">{stat.label}</span>
                    <span className="text-xs font-black text-slate-800 truncate block">{stat.value}</span>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setSuccessModal(null)}
              className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-3 rounded-xl transition shadow-md cursor-pointer"
            >
              Awesome, Got It!
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
} 