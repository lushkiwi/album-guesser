/**
 * Guess normalisation + matching.
 * Pure JS: no React / DOM imports so this file can run under plain `node`.
 */

// Symbols that people spell out when typing (Ed Sheeran's `÷`, `×`, `+`, `=` ...).
const SYMBOL_WORDS = [
  [/÷/g, ' divide '],
  [/×/g, ' multiply '],
  [/[+＋]/g, ' plus '],
  [/=/g, ' equals '],
  [/&/g, ' and '],
];

const APOSTROPHES = /[‘’ʼ′`´]/g;

/**
 * lowercase, strip diacritics, & -> and, drop punctuation, collapse spaces.
 * Falls back to the raw lowercased string when stripping would leave nothing
 * (pure-symbol titles like `-`, or non-latin scripts).
 */
export function normalize(input) {
  if (input === null || input === undefined) return '';
  let s = String(input)
    .replace(/æ/gi, 'ae').replace(/œ/gi, 'oe').replace(/ø/gi, 'o').replace(/ß/g, 'ss').replace(/ł/gi, 'l').replace(/đ/gi, 'd') // ligatures NFD can't split ("Ænima")
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // combining marks (é -> e)
    .toLowerCase();

  s = s.replace(APOSTROPHES, "'");
  for (const [re, word] of SYMBOL_WORDS) s = s.replace(re, word);
  // Apostrophes and censor asterisks disappear rather than splitting a word:
  // "Sgt. Pepper's" -> "sgt peppers", "F***ing" -> "fing".
  s = s.replace(/['*]/g, '');

  const stripped = s
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped) return stripped;
  return String(input).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Every name an album answers to, normalized. */
export function albumNames(album) {
  if (!album) return [];
  const names = [album.title, ...(album.aliases || [])];
  const out = [];
  for (const n of names) {
    const v = normalize(n);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * Variants of a typed guess: the raw text plus "artist - title" / "title by artist" forms
 * with the artist stripped off either end.
 */
function guessVariants(text, artist) {
  const out = new Set();
  const base = normalize(text);
  if (base) out.add(base);

  // Split on separators before normalisation ("Pink Floyd - Animals", "Nas: Illmatic").
  const raw = String(text || '');
  for (const part of raw.split(/\s+[-–—:|]\s+/)) {
    const v = normalize(part);
    if (v) out.add(v);
  }
  const byMatch = raw.split(/\s+by\s+/i);
  if (byMatch.length > 1) {
    const v = normalize(byMatch[0]);
    if (v) out.add(v);
  }

  // Strip a leading / trailing artist name from the normalized form.
  const a = normalize(artist);
  if (a && base) {
    if (base.startsWith(a + ' ')) out.add(base.slice(a.length + 1).trim());
    if (base.endsWith(' ' + a)) {
      let rest = base.slice(0, base.length - a.length - 1).trim();
      if (rest.endsWith(' by')) rest = rest.slice(0, -3).trim();
      if (rest) out.add(rest);
    }
  }
  out.delete('');
  return [...out];
}

/**
 * `guess` is either a typed string or an album object picked from the autocomplete.
 * Correct when a normalized title/alias of the guess equals one of the target's.
 * The artist is never required.
 */
export function isCorrect(guess, album) {
  if (!guess || !album) return false;
  const targets = new Set(albumNames(album));
  if (targets.size === 0) return false;

  if (typeof guess === 'object') {
    if (guess.id && album.id && guess.id === album.id) return true;
    return albumNames(guess).some((n) => targets.has(n));
  }
  return guessVariants(guess, album.artist).some((v) => targets.has(v));
}

/* ------------------------------------------------------------------ search */

// Normalized fields are computed once per dataset (700 albums -> instant per keystroke).
const indexCache = new WeakMap();

function getIndex(albums) {
  let index = indexCache.get(albums);
  if (!index) {
    index = albums.map((album, i) => {
      const title = normalize(album.title);
      const artist = normalize(album.artist);
      return {
        album,
        i,
        names: albumNames(album),
        artist,
        combined: `${artist} ${title}`,
      };
    });
    indexCache.set(albums, index);
  }
  return index;
}

const wordPrefix = (haystack, q) => haystack.includes(' ' + q);

// Lower tier = better match.
function tierFor(entry, q) {
  let best = Infinity;
  for (const name of entry.names) {
    if (name.startsWith(q)) return 0;
    if (wordPrefix(name, q)) best = Math.min(best, 1);
    else if (name.includes(q)) best = Math.min(best, 2);
  }
  if (best !== Infinity) return best;
  if (entry.artist.startsWith(q) || wordPrefix(entry.artist, q)) return 3;
  if (entry.artist.includes(q)) return 4;
  if (entry.combined.includes(q)) return 5; // "pink floyd dark side"
  return Infinity;
}

/**
 * Rank: title prefix > title word-prefix > title substring > artist > combined.
 * Ties break on popularity (desc) then original dataset order, so results are stable.
 */
export function searchAlbums(query, albums, limit = 8) {
  const q = normalize(query);
  if (!q || !albums || !albums.length) return [];

  const hits = [];
  for (const entry of getIndex(albums)) {
    const tier = tierFor(entry, q);
    if (tier !== Infinity) hits.push({ entry, tier });
  }
  hits.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const pa = a.entry.album.popularity || 0;
    const pb = b.entry.album.popularity || 0;
    if (pa !== pb) return pb - pa;
    return a.entry.i - b.entry.i;
  });
  return hits.slice(0, limit).map((h) => h.entry.album);
}
