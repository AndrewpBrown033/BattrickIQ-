/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export enum SkillName {
  Batting = 'Batting',
  Bowling = 'Bowling',
  Keeping = 'Keeping',
  Stamina = 'Stamina',
  Leadership = 'Leadership',
  Experience = 'Experience',
  Concentration = 'Concentration',
  Consistency = 'Consistency',
}

export const SKILL_LEVELS = [
  'useless',       // 0
  'worthless',     // 1
  'abysmal',       // 2
  'woeful',        // 3
  'feeble',        // 4
  'mediocre',      // 5
  'competent',     // 6
  'respectable',   // 7
  'proficient',    // 8
  'strong',        // 9
  'superb',        // 10
  'quality',       // 11
  'remarkable',    // 12
  'wonderful',     // 13
  'exceptional',   // 14
  'sensational',   // 15
  'exquisite',     // 16
  'masterful',     // 17
  'miraculous',    // 18
  'phenomenal',    // 19
  'elite',         // 20
];

export const STAMINA_LEVELS = [
  'useless',       // 0
  'worthless',     // 1
  'abysmal',       // 2
  'woeful',        // 3
  'feeble',        // 4
  'mediocre',      // 5
  'competent',     // 6
  'respectable',   // 7
  'proficient',    // 8
  'strong',        // 9
  'superb',        // 10
  'superb*',       // 11
];

export function getSkillLabel(skillKey: string, value: number): string {
  const normalizedKey = skillKey.trim().toLowerCase();
  if (normalizedKey.includes('stamina')) {
    return STAMINA_LEVELS[Math.min(value, STAMINA_LEVELS.length - 1)] || 'useless';
  }
  return SKILL_LEVELS[Math.min(value, SKILL_LEVELS.length - 1)] || 'useless';
}

export type PitchType = 'Flat' | 'Hard' | 'Green' | 'Dusty' | 'Cracked' | 'Uneven' | 'Slow';
export type WeatherType = 'Sunny' | 'Cloudy' | 'Windy' | 'Overcast' | 'Humid' | 'Partially Cloudy';
export type MatchFormat = 'First Class' | 'One Day' | 'Twenty20';

export interface BattrickPlayer {
  id: string;
  playerId?: number | string;
  name: string;
  age: number;
  wage: number;
  btRating: number;
  bowlingType: string;
  role: 'Batter' | 'Bowler' | 'Keeper' | 'All-rounder' | 'Prospect';
  roleManuallySet?: boolean;
  battingHand?: string;
  battingStyle?: string;
  bowlingHand?: string;
  bowlingStyle?: string;
  bowlingAggression?: string;
  battingFormLabel?: string;
  bowlingFormLabel?: string;
  fitnessLabel?: string;
  estimatedSkillLabel?: string;
  estimatedSkillLevel?: number;
  primaryRoleClassifier?: 'Batter' | 'Bowler' | 'All-Rounder' | 'Wicketkeeper' | 'Keeper' | 'All-rounder' | string;
  battingAverage?: number;
  bowlingAverage?: number;
  keeping?: number;
  teamId?: string;
  teamName?: string;
  skills: {
    batting: number;
    bowling: number;
    keeping: number;
    stamina: number;
    leadership: number;
    experience: number;
    concentration: number;
    consistency: number;
    fielding: number;
  };
  form: number; // 0-10
  fitness: number; // 0-10
  nets: {
    batting: number; // count of nets
    bowling: number;
    keeping: number;
    fielding: number;
    stamina: number;
  };
  careerStats?: {
    matches: number;
    runs: number;
    overs: number;
    fc?: { matches: number; runs: number; overs: number; };
    od?: { matches: number; runs: number; overs: number; };
    t20?: { matches: number; runs: number; overs: number; };
  };
  history?: {
    date?: string;
    season: number;
    week: number;
    btRating: number;
    wage: number;
    form?: number;
    fitness?: number;
    skills: {
      batting: number;
      bowling: number;
      keeping: number;
      stamina: number;
      concentration: number;
      consistency: number;
      fielding: number;
      leadership: number;
      experience: number;
    };
    note?: string;
  }[];
  stats?: any;
}

export interface StadiumConfig {
  terracing: number;
  grass: number;
  seats: number;
  boxes: number;
  capacity: number;
  pitch?: string;
  groundName?: string;
}

export interface BattrickGame {
  matchId?: string;
  matchUrl?: string;
  summaryUrl?: string;
  graphsUrl?: string;
  commentaryUrl?: string;
  ordersUrl?: string;
  date: string;
  time?: string;
  opponent: string;
  homeTeam?: string;
  awayTeam?: string;
  opponentTeamId?: string;
  homeTeamId?: string;
  awayTeamId?: string;
  type: string;
  league?: string;
  leagueId?: string;
  leagueUrl?: string;
  venue: 'Home' | 'Away';
  result?: string;
  isBot?: boolean;
  section?: 'previous' | 'upcoming';
}

export interface LeagueLinkInfo {
  name: string; // e.g. "V.7", "IV.2", "IV.51"
  rankText?: string; // e.g. "#6", "#2", "#7"
  leagueId: string; // e.g. "2749", "212", "7532"
  url?: string;
}

export interface PavilionInfo {
  groundName: string;
  groundId?: string;
  pitchType?: string;
  capacity?: number;
  weather: string;
  established: string;
  membershipStatus: string;
  generalManager?: string;
  gmUserId?: string;
  country?: string;
  countryId?: string;
  region?: string;
  regionId?: string;
  firstClassLeague?: LeagueLinkInfo;
  oneDayLeague?: LeagueLinkInfo;
  bt20League?: LeagueLinkInfo;
  teamRankingNational?: string; // e.g. "#170 in Australia"
  teamRankingWorld?: string; // e.g. "#1202 in the World"
}

export interface BattrickLeagueTeam {
  position: number;
  teamName: string;
  teamId?: string;
  played: number;
  won: number;
  tied: number;
  lost: number;
  points: number;
  netRunRate?: string;
  bonusPoints?: number;
  isMyTeam?: boolean;
}

export interface BattrickLeagueTable {
  leagueId: string;
  leagueName: string; // e.g. "V.7", "IV.2", "IV.51"
  leagueType: 'First Class' | 'One Day' | 'BT20';
  country?: string;
  season?: string;
  teams: BattrickLeagueTeam[];
  lastUpdated?: string;
}

export interface ClubFinances {
  cash: number;
  members: number;
  prOfficers: number;
  finAdvisors: number;
  sponsorsIncome: number;
  gateReceipts: number;
  interestReceived: number;
  playerWages: number;
  staffWages: number;
  morale: string;
  sponsorsMood: string;
  membersConfidence?: string;
  academyCondition?: string;
  academyInvestment?: number;
  academyIts?: number;
  bowlingCoaches?: number;
  battingCoaches?: number;
  fieldingCoaches?: number;
  keepingCoaches?: number;
  staminaCoaches?: number;
  psychologists?: number;
  // Season-to-date account summary, from the top of finances.asp - the club's actual
  // running total for the season, as opposed to the single most recent week's figures above.
  seasonOpeningBalance?: number;
  seasonClosingBalance?: number;
  seasonPaymentsIn?: number;
  seasonPaymentsOut?: number;
  seasonProfitLoss?: number;
  seasonLabel?: string;
  /** Season number as printed on the finances page (e.g. 70), when it states one. */
  seasonNumber?: number;
  /** Real weekly Ground Maintenance bill from the latest billing week on finances.asp. */
  groundMaintenance?: number;
  /** One record per weekly billing run (Player Salaries / Staff / Maintenance / Sponsorship / Interest). */
  weeklyHistory?: FinanceWeekRecord[];
  /** Every individual Gate Receipts payment seen on finances.asp, by date. */
  gateHistory?: GateReceiptRecord[];
  /** Interest earned per week as a fraction of the balance at billing time (e.g. 0.048), derived from weeklyHistory. */
  interestRate?: number;
  /** Maximum weekly interest in POUNDS (not a balance), only set when a genuine plateau of identical payouts was seen. */
  interestCap?: number;
  /** Interest charged per week on an overdrawn balance, as a fraction of the overdraft. */
  overdraftRate?: number;
}

/** A single weekly billing run parsed from the finances.asp transaction list. */
export interface FinanceWeekRecord {
  /** ISO date (YYYY-MM-DD) of the billing run. */
  date: string;
  playerSalaries: number;
  staffSalaries: number;
  groundMaintenance: number;
  sponsorship: number;
  interestReceived: number;
  interestPaid: number;
  /** Account balance immediately before this billing run (derived: after minus the run's net). */
  balanceBefore?: number;
  balanceAfter?: number;
}

export interface GateReceiptRecord {
  /** ISO date (YYYY-MM-DD) the gate receipts were paid. */
  date: string;
  amount: number;
}

/**
 * A single row from the club diary / cash-book page (diary.asp) — a running
 * ledger of weekly income & outgoings, membership counts, and (where the
 * entry relates to a fixture) the match it ties back to.
 */
export interface DiaryEntry {
  week?: number;
  season?: number;
  date: string;
  description: string;
  /** Signed amount: positive = income, negative = expense/outgoing. */
  amount: number;
  /** Running account balance after this entry, if shown on the page. */
  balance?: number;
  /** Club member count as of this entry, if shown. */
  members?: number;
  /** Change in member count vs the previous entry, if derivable. */
  membersDelta?: number;
  /** matchID this entry is tied to (e.g. gate receipts for a specific fixture). */
  matchId?: string;
  matchUrl?: string;
  category?: 'gate receipts' | 'sponsorship' | 'interest' | 'wages' | 'transfer' | 'other';
}

/**
 * A financial projection for a fixture, built by cross-mapping diary
 * entries (actuals, keyed by matchId) against the fixtures list.
 */
export interface FinancialProjection {
  matchId: string;
  opponent?: string;
  date?: string;
  venue?: 'Home' | 'Away';
  type?: string;
  /** Actual gate receipts if this fixture already has a matching diary entry. */
  actualGateReceipts?: number;
  /** Projected gate receipts, based on historical averages for similar fixtures. */
  projectedGateReceipts: number;
  /** Projected change in membership by matchday, extrapolated from diary trend. */
  projectedMembersDelta: number;
  /** How many historical diary entries the projection is based on. */
  basedOnEntries: number;
  confidence: 'low' | 'medium' | 'high';
}

export interface LineupPlayer {
  id: string;
  name: string;
  role: 'Batter' | 'Bowler' | 'Keeper' | 'All-rounder';
  batting: number;
  bowling: number;
  keeping: number;
  fielding: number;
  stamina: number;
  experience: number;
  /** Secondary skill (0-20) that boosts effective batting value: Batting + 0.25 x Concentration */
  concentration?: number;
  /** Secondary skill (0-20) that boosts effective bowling value: Bowling + 0.25 x Consistency */
  consistency?: number;
  /** Current form, 0-10 (Battrick convention). 10 = Sublime, 0 = Woeful. */
  form?: number;
  /** Batting / bowling form, 0-10, tracked separately by Battrick. Fall back to `form` when absent. */
  batForm?: number;
  bowlForm?: number;
  /** Current PFL / fitness, 0-10 (Battrick convention). 10 = Saturated, 0 = Shattered. */
  fitness?: number;
  btRating?: number;
  bowlingType: string;
  order: number; // 1-11
}

export interface MatchConditions {
  pitch: PitchType;
  weather: WeatherType;
  format: MatchFormat;
}

export interface OpponentPlayer {
  id: string;
  name: string;
  age: number;
  wage: number;
  btRating: number;
  role: 'Batter' | 'Bowler' | 'Keeper' | 'All-rounder' | 'Prospect';
  roleManuallySet?: boolean;
  bowlingType: string;
  batting: number;
  bowling: number;
  keeping: number;
  stamina: number;
  experience: number;
  concentration?: number;
  consistency?: number;
  fielding?: number;
  order?: number;
  battingHand?: string;
  battingStyle?: string;
  bowlingHand?: string;
  bowlingStyle?: string;
  bowlingAggression?: string;
  battingFormLabel?: string;
  bowlingFormLabel?: string;
  fitnessLabel?: string;
  estimatedSkillLabel?: string;
  estimatedSkillLevel?: number;
  primaryRoleClassifier?: 'Batter' | 'Bowler' | 'All-Rounder' | 'Wicketkeeper' | 'Keeper' | 'All-rounder' | string;
  battingAverage?: number;
  bowlingAverage?: number;
  teamId?: string;
  teamName?: string;
  playerId?: string;
  careerStats?: {
    matches: number;
    runs: number;
    overs: number;
    fc?: { matches: number; runs: number; overs: number; };
    od?: { matches: number; runs: number; overs: number; };
    t20?: { matches: number; runs: number; overs: number; };
  };
}

export interface OpponentVulnerability {
  id: string;
  severity: 'critical' | 'moderate' | 'minor' | 'strength';
  category: 'batting_tail' | 'fifth_bowler' | 'pitch_mismatch' | 'stamina_fatigue' | 'spin_weakness' | 'pace_weakness';
  title: string;
  description: string;
  tacticalAction: string;
}

export interface OpponentScoutDossier {
  clubName: string;
  scoutedDate: string;
  players: OpponentPlayer[];
  topOrderRating: number;
  middleOrderRating: number;
  tailVulnerabilityRating: number;
  paceAttackRating: number;
  spinAttackRating: number;
  overallSquadPower: number;
  winProbability: number;
  keyThreats: {
    batters: OpponentPlayer[];
    bowlers: OpponentPlayer[];
  };
  vulnerabilities: OpponentVulnerability[];
  recommendedMatchIntensity: 'Take It Easy' | 'Play As Normal' | 'Go For It';
  battingAggressionAdvice: string;
  bowlingRotationAdvice: string;
  fieldingPressureAdvice: string;
}

export interface MatchSummaryRatings {
  topOrder: string;
  topOrderScore: number;
  middleOrder: string;
  middleOrderScore: number;
  lowerOrder: string;
  lowerOrderScore: number;
  seamBowling: string;
  seamBowlingScore: number;
  spinBowling: string;
  spinBowlingScore: number;
  fielding: string;
  fieldingScore: number;
  batstat: number;
}

export interface MatchBatterStat {
  order: number;
  name: string;
  id?: string;
  dismissal: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  group: 'Top Order' | 'Middle Order' | 'Lower Order';
  estimatedSkillGrade?: string;
}

export interface MatchBowlerStat {
  order: number;
  name: string;
  id?: string;
  overs: number;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  bowlingType?: string;
  isSeam?: boolean;
  isSpin?: boolean;
}

export interface MatchFallOfWicket {
  wicket: number;
  score: number;
  player: string;
  over: string;
}

export interface MatchInnings {
  teamName: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  overs: string;
  batters: MatchBatterStat[];
  bowlers: MatchBowlerStat[];
  fallOfWickets: MatchFallOfWicket[];
}

export interface BatstatDecomposition {
  teamName: string;
  batstatValue: number;
  topOrderRatingText: string;
  topOrderRatingValue: number;
  middleOrderRatingText: string;
  middleOrderRatingValue: number;
  lowerOrderRatingText: string;
  lowerOrderRatingValue: number;
  seamBowlingText: string;
  spinBowlingText: string;
  fieldingText: string;
  tailDropoffPercent: number; // percentage drop from top order to tail
  topOrderContributionPct: number;
  fifthBowlerConceded: number;
  fifthBowlerEcon: number;
  fifthBowlerName: string;
  keyInsights: string[];
  tacticalExploits: string[];
}

export interface ParsedBattrickMatch {
  matchId: string;
  matchUrl: string;
  summaryUrl: string;
  matchDate: string;
  matchType: string;
  homeTeam: string;
  awayTeam: string;
  homeTeamId?: string;
  awayTeamId?: string;
  venue: string;
  crowd?: string;
  toss?: string;
  pitch: PitchType;
  weather: WeatherType;
  result: string;
  homeRatings?: MatchSummaryRatings;
  awayRatings?: MatchSummaryRatings;
  innings: MatchInnings[];
  batstatAnalysis?: BatstatDecomposition[];
}

export type LLMProvider = 'openrouter';

export interface LLMConfig {
  provider: LLMProvider;
  model: string;
  openRouterApiKey?: string;
} 