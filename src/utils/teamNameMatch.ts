/**
 * Matching team NAMES, for looking up a team NUMBER (id).
 *
 * The old lookup treated two names as the same whenever one contained the other (3+ letters), so "Steve" matched
 * "Stevenage CC", and an opponent called "HairyBeanBags 2" matched the user's own club and was handed the
 * user's own team number. Names are not unique in Battrick either, so a wrong number is worse than no number:
 *
 *  - 'exact'  : the same name once case, punctuation, brackets and spacing are ignored;
 *  - 'loose'  : every word of the shorter name appears in the longer one, and the shorter name is distinctive
 *               (two or more words, or one long word). Callers must only act on a loose match if it is unique.
 */

export function normalizeTeamName(raw: string | undefined | null): string {
  return String(raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)/g, ' ') // "(bot)", "(you)"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export type NameMatch = 'exact' | 'loose' | null;

export function teamNameMatch(a: string | undefined | null, b: string | undefined | null): NameMatch {
  const x = normalizeTeamName(a);
  const y = normalizeTeamName(b);
  if (!x || !y) return null;
  if (x === y) return 'exact';
  const xt = x.split(' ');
  const yt = y.split(' ');
  const [short, long] = xt.length <= yt.length ? [xt, yt] : [yt, xt];
  if (short.length === long.length) return null; // same number of words but not equal
  const distinctive = short.length >= 2 || short[0].length >= 8;
  if (!distinctive) return null;
  const longSet = new Set(long);
  return short.every((t) => longSet.has(t)) ? 'loose' : null;
}

/**
 * Which side of a fixture is the user's club? Ids first (certain), then exact names, then a unique loose name match.
 * Returns null when it cannot tell, so callers leave the numbers blank instead of guessing.
 */
export function userSideOfFixture(opts: {
  homeTeam?: string;
  awayTeam?: string;
  homeTeamId?: string;
  awayTeamId?: string;
  userName?: string;
  ownTeamId?: string;
}): 'home' | 'away' | null {
  const own = String(opts.ownTeamId || '').trim();
  const hid = String(opts.homeTeamId || '').trim();
  const aid = String(opts.awayTeamId || '').trim();
  if (own && hid === own && aid !== own) return 'home';
  if (own && aid === own && hid !== own) return 'away';

  const h = teamNameMatch(opts.homeTeam, opts.userName);
  const a = teamNameMatch(opts.awayTeam, opts.userName);
  if (h === 'exact' && a !== 'exact') return 'home';
  if (a === 'exact' && h !== 'exact') return 'away';
  if (h === 'loose' && !a) return 'home';
  if (a === 'loose' && !h) return 'away';
  return null;
}
