/**
 * Filtering + weighted random album selection.
 * Pure JS: no React / DOM imports so this file can run under plain `node`.
 */

// Exactly the taxonomy in data/SCHEMA.md.
export const GENRES = [
  'Pop',
  'Hip-Hop',
  'R&B',
  'Soul',
  'Rock',
  'Indie',
  'Alternative',
  'Metal',
  'Punk',
  'Electronic',
  'Country',
  'Folk',
  'Jazz',
  'K-Pop',
  'Latin',
  'Reggae',
  'Soundtrack',
];

export const YEAR_MIN = 1955;
export const YEAR_MAX = 2026;

export const DECADES = [
  { label: '60s', from: 1960, to: 1969 },
  { label: '70s', from: 1970, to: 1979 },
  { label: '80s', from: 1980, to: 1989 },
  { label: '90s', from: 1990, to: 1999 },
  { label: '2000s', from: 2000, to: 2009 },
  { label: '2010s', from: 2010, to: 2019 },
  { label: '2020s', from: 2020, to: YEAR_MAX },
];

/**
 * minPopularity / maxPopularity are inclusive floors+ceilings on the pool.
 * exponent 0 => uniform weights.
 */
export const DIFFICULTY = {
  mainstream: {
    id: 'mainstream',
    label: 'Mainstream',
    hint: 'Only the albums almost everyone knows.',
    minPopularity: 7,
    maxPopularity: 10,
    exponent: 3,
  },
  mixed: {
    id: 'mixed',
    label: 'Mixed',
    hint: 'Everything, still weighted toward the famous ones.',
    minPopularity: 0,
    maxPopularity: 10,
    exponent: 2,
  },
  deep: {
    id: 'deep',
    label: 'Deep cuts',
    hint: 'Only the lesser-known records, picked evenly.',
    minPopularity: 0,
    maxPopularity: 6,
    exponent: 0,
  },
};

export const DEFAULT_DIFFICULTY = 'mainstream';

export const DEFAULT_FILTERS = {
  genres: [],
  yearFrom: YEAR_MIN,
  yearTo: YEAR_MAX,
  difficulty: DEFAULT_DIFFICULTY,
  curatedOnly: false, // true = hand-picked albums only (album.curated !== false)
};

export function difficultyOf(id) {
  return DIFFICULTY[id] || DIFFICULTY[DEFAULT_DIFFICULTY];
}

/**
 * Albums passing: has a cover, year in range, any selected genre (none = all),
 * and the difficulty's popularity window.
 */
export function buildPool(albums, filters = {}) {
  const {
    genres = [],
    yearFrom = YEAR_MIN,
    yearTo = YEAR_MAX,
    difficulty = DEFAULT_DIFFICULTY,
    curatedOnly = false,
  } = filters;
  const diff = difficultyOf(difficulty);
  const wanted = genres.length ? new Set(genres) : null;
  const from = Math.min(yearFrom, yearTo);
  const to = Math.max(yearFrom, yearTo);

  return (albums || []).filter((album) => {
    if (!album || !album.cover) return false;
    if (curatedOnly && album.curated === false) return false;
    if (typeof album.year !== 'number' || album.year < from || album.year > to) return false;
    const pop = album.popularity || 0;
    if (pop < diff.minPopularity || pop > diff.maxPopularity) return false;
    if (wanted) {
      const gs = album.genres || [];
      let hit = false;
      for (const g of gs) {
        if (wanted.has(g)) {
          hit = true;
          break;
        }
      }
      if (!hit) return false;
    }
    return true;
  });
}

export function weightOf(album, difficulty) {
  const diff = difficultyOf(difficulty);
  if (diff.exponent === 0) return 1;
  const pop = Math.max(1, album.popularity || 1);
  return Math.pow(pop, diff.exponent);
}

/**
 * Weighted random pick that skips already-seen ids. When every album in the
 * pool has been seen it falls back to the whole pool (caller resets `seenIds`).
 * `rng` is injectable for the sanity checks.
 */
export function weightedPick(pool, seenIds, difficulty = DEFAULT_DIFFICULTY, rng = Math.random) {
  if (!pool || pool.length === 0) return null;
  const seen = seenIds instanceof Set ? seenIds : new Set(seenIds || []);
  let candidates = pool.filter((a) => !seen.has(a.id));
  if (candidates.length === 0) candidates = pool;

  let total = 0;
  const weights = candidates.map((a) => {
    const w = weightOf(a, difficulty);
    total += w;
    return w;
  });
  if (total <= 0) return candidates[Math.floor(rng() * candidates.length)] || candidates[0];

  let roll = rng() * total;
  for (let i = 0; i < candidates.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

/** Short human summary of the active filters, for the bottom bar. */
export function describeFilters(filters = {}) {
  const {
    genres = [],
    yearFrom = YEAR_MIN,
    yearTo = YEAR_MAX,
    difficulty = DEFAULT_DIFFICULTY,
    curatedOnly = false,
  } = filters;
  const parts = [difficultyOf(difficulty).label];
  parts.push(genres.length ? genres.join(', ') : 'All genres');
  if (yearFrom !== YEAR_MIN || yearTo !== YEAR_MAX) parts.push(`${yearFrom}–${yearTo}`);
  if (curatedOnly) parts.push('Curated only');
  return parts.join(' · ');
}
