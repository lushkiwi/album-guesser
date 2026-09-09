#!/usr/bin/env node
// Resolve album cover art via Deezer (primary) and iTunes (fallback), with a
// manual-override file, a persistent cache, and a markdown audit report.
//
// Usage:
//   node scripts/resolve-art.mjs [--input data/albums.merged.json] [--output src/data/albums.json]
//                                 [--only <id>[,<id>]] [--force] [--retry-low] [--limit N] [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = {
    input: 'data/albums.merged.json',
    output: 'src/data/albums.json',
    only: null,
    force: false,
    retryLow: false,
    limit: null,
    dry: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input') out.input = argv[++i];
    else if (a === '--output') out.output = argv[++i];
    else if (a === '--only') out.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--force') out.force = true;
    else if (a === '--retry-low') out.retryLow = true;
    else if (a === '--limit') out.limit = parseInt(argv[++i], 10);
    else if (a === '--dry') out.dry = true;
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Normalization / matching helpers
// ---------------------------------------------------------------------------
function norm(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
}

// Artist-name normalization: same as norm(), but folds the stylized currency
// glyphs artists like to put in their names ("Ke$ha" -> "kesha",
// "A$AP Rocky" -> "asap rocky", "Ty Dolla $ign" -> "ty dolla sign").
function normArtist(s) {
  return norm(String(s ?? '').replace(/\$/g, 's').replace(/¥/g, 'y'));
}

const EDITION_PAREN_RE =
  /\s*[([][^)\]]*(deluxe|expanded|remaster|anniversary|edition|bonus|explicit|special|super|legacy|clean|edited|version|reissue|collector)[^)\]]*[)\]]\s*$/i;
const EDITION_DASH_RE =
  /\s*[-–—]\s*(deluxe|expanded|remaster(?:ed)?|anniversary(?:\s+edition)?|special(?:\s+edition)?|explicit|bonus(?:\s+track)?(?:\s+version)?|edited|version|reissue|collector'?s?(?:\s+edition)?)\s*$/i;
// "House Of Balloons (Original)" — Deezer's tag for a re-released mixtape.
const ORIGINAL_PAREN_RE = /\s*[([]\s*original\s*[)\]]\s*$/i;
// K-pop release descriptors: "Perfect Velvet - The 2nd Album",
// "Armageddon - The 1st Album", "The Velvet - The 2nd Mini Album".
const KPOP_SUFFIX_RE =
  /\s*[-–—]\s*(?:the\s+)?\d+(?:st|nd|rd|th)\s+(?:full\s+|mini\s+|single\s+|special\s+|repackage\s+)*(?:album|ep|mini\s+album|single\s+album)(?:\s+repackage)?\s*$/i;

// Soundtrack descriptors. Deliberately anchored so the *whole* parenthetical has
// to be the marker: "(Original Motion Picture Soundtrack)" is stripped, but
// "(Japanese Original Motion Picture Soundtrack)" and
// "(Original Motion Picture Soundtrack/ Chinese Version)" are not, which keeps
// localized re-releases from impersonating the real thing.
const ST_MARKER =
  "(?:an\\s+)?(?:original\\s+)?(?:motion\\s+picture\\s+)?(?:soundtrack\\s+from\\s+the\\s+[^)\\]]{1,40}" +
  "|music\\s+from\\s+the\\s+[^)\\]]{1,40}" +
  "|songs\\s+from\\s+the\\s+[^)\\]]{1,40}" +
  "|original\\s+motion\\s+picture\\s+soundtrack" +
  "|original\\s+walt\\s+disney\\s+records\\s+soundtrack" +
  "|original\\s+broadway\\s+cast\\s+recording" +
  "|original\\s+cast\\s+recording" +
  "|broadway\\s+cast\\s+recording" +
  "|cast\\s+recording" +
  "|original\\s+soundtrack" +
  "|the\\s+soundtrack" +
  "|soundtrack)";
const ST_PAREN_RE = new RegExp(`\\s*[([]\\s*${ST_MARKER}\\s*[)\\]]\\s*$`, 'i');
const ST_TAIL_RE = new RegExp(`\\s*(?:[-–—:]\\s*)?${ST_MARKER}\\s*$`, 'i');
// Does the raw title advertise itself as a soundtrack at all?
const ST_ANY_RE =
  /(original\s+motion\s+picture\s+(soundtrack|score)|original\s+soundtrack|original\s+(broadway|london|cast)\s+cast\s+recording|cast\s+recording|music\s+from\s+the\s+(motion\s+picture|film|movie|series|show)|songs\s+from\s+the\s+|soundtrack\s+from\s+the\s+|walt\s+disney\s+records\s+soundtrack|[([]\s*(the\s+)?soundtrack\s*[)\]]|[-–—:]\s*the\s+soundtrack\s*$|\boriginal\s+motion\s+picture\s+soundtrack\b)/i;

// Localized re-releases sort below the original.
const LANGUAGE_RE =
  /\b(chinese|mandarin|cantonese|japanese|korean|vietnamese|tagalog|thai|hindi|deutsch\w*|german|nederland\w*|dutch|dansk|danish|svensk\w*|swedish|norsk|norwegian|suomi|finnish|alkuper\w*|fran[cç]ais\w*|french|italiano|italiana|italian|espa[nñ]ol|castellano|latino|portugu\w*|brasil\w*|polski|polish|magyar|t[uü]rk\w*|russian|ukrainian|hebrew|arabic|reo\s+m[aā]ori|maori|international)\b/i;

function stripEdition(title, { soundtrack = false } = {}) {
  let t = String(title ?? '');
  let changed = true;
  while (changed) {
    changed = false;
    if (EDITION_PAREN_RE.test(t)) { t = t.replace(EDITION_PAREN_RE, '').trim(); changed = true; }
    if (EDITION_DASH_RE.test(t)) { t = t.replace(EDITION_DASH_RE, '').trim(); changed = true; }
    if (ORIGINAL_PAREN_RE.test(t)) { t = t.replace(ORIGINAL_PAREN_RE, '').trim(); changed = true; }
    if (KPOP_SUFFIX_RE.test(t)) { t = t.replace(KPOP_SUFFIX_RE, '').trim(); changed = true; }
    if (soundtrack) {
      if (ST_PAREN_RE.test(t)) { t = t.replace(ST_PAREN_RE, '').trim(); changed = true; }
      else if (ST_TAIL_RE.test(t)) {
        const next = t.replace(ST_TAIL_RE, '').trim();
        if (next) { t = next; changed = true; }
      }
    }
  }
  return t.replace(/[\s:,\-–—]+$/, '').trim();
}

function stripParentheticals(title) {
  return String(title ?? '')
    .replace(/[([][^)\]]*[)\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// "The 2nd Album ‘EXODUS’", "NewJeans 1st EP 'New Jeans'" — the real album title
// lives inside the quotes.
const QUOTED_RE = /['‘“"「『]([^'’”"」』]{2,})['’”"」』]/u;
function extractQuoted(title) {
  const m = QUOTED_RE.exec(String(title ?? ''));
  return m ? m[1].trim() : null;
}

const REJECT_STRONG_RE =
  /karaoke|tribute|in the style of|instrumental|8-bit|lullaby|\bcovers?\b|remix(es)?\b|\blive\b|commentary|acoustic sessions|piano|radio release/i;
// "version" on its own is far weaker evidence: "Bangerz (Deluxe Version)" and
// "The Forever Story (Extended Version)" are the real albums. Only reject when
// the word survives edition-stripping.
const REJECT_VERSION_RE = /\bversion\b(?!.*deluxe)/i;
const REJECT_RE = new RegExp(`${REJECT_STRONG_RE.source}|\\bversion\\b`, 'i');
const TAYLORS_VERSION_RE = /taylor'?s\s+version/i;

function isRejectedTitle(candidateTitle, ourTitle, { soundtrack = false } = {}) {
  const ct = String(candidateTitle ?? '');
  if (REJECT_STRONG_RE.test(ct) && !REJECT_STRONG_RE.test(ourTitle)) return true;
  if (TAYLORS_VERSION_RE.test(ct) && !TAYLORS_VERSION_RE.test(ourTitle)) return true;
  if (REJECT_VERSION_RE.test(stripEdition(ct, { soundtrack })) && !REJECT_VERSION_RE.test(ourTitle)) return true;
  return false;
}

function albumIsSoundtrack(album) {
  return (
    (Array.isArray(album.genres) && album.genres.includes('Soundtrack')) ||
    normArtist(album.artist) === 'variousartists'
  );
}

// The forms of *our* title a candidate is allowed to equal.
function ourTitleForms(album) {
  const soundtrack = albumIsSoundtrack(album);
  const forms = new Set();
  const add = (v) => { const n = norm(v); if (n) forms.add(n); };
  add(album.title);
  add(stripParentheticals(album.title));
  add(stripEdition(album.title, { soundtrack }));
  if (soundtrack) add(stripEdition(stripParentheticals(album.title), { soundtrack }));
  return forms;
}

// Candidate-title forms, strongest first.
//   3 = the title as published
//   2 = the title minus an edition / soundtrack / K-pop-release suffix
//   1 = a quoted inner title (loose: only used once the artist is confirmed)
function titleVariants(candidateTitle, { soundtrack = false, loose = false } = {}) {
  const out = [];
  const push = (v, strength) => {
    const t = String(v ?? '').trim();
    if (t) out.push({ value: t, strength });
  };
  const raw = String(candidateTitle ?? '').trim();
  push(raw, 3);
  const stripped = stripEdition(raw, { soundtrack });
  if (norm(stripped) !== norm(raw)) push(stripped, 2);
  if (loose) {
    for (const base of [raw, stripped]) {
      const q = extractQuoted(base);
      if (!q) continue;
      push(q, 1);
      const qs = stripEdition(q, { soundtrack });
      if (norm(qs) !== norm(q)) push(qs, 1);
    }
  }
  return out;
}

// Returns the strength of the best title match, or null.
function titleMatchStrength(candidateTitle, album, { loose = false } = {}) {
  const soundtrack = albumIsSoundtrack(album);
  if (isRejectedTitle(candidateTitle, album.title, { soundtrack })) return null;
  const ours = ourTitleForms(album);
  let best = null;
  for (const v of titleVariants(candidateTitle, { soundtrack, loose })) {
    if (ours.has(norm(v.value)) && (best == null || v.strength > best)) best = v.strength;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Artist matching
// ---------------------------------------------------------------------------
// Stylized / alternate credits we cannot derive mechanically. Keys are
// normArtist() of our dataset's artist string.
const ARTIST_ALIASES = {
  kesha: ['Ke$ha'],
  asaprocky: ['A$AP Rocky', 'ASAP Rocky'],
  asapferg: ['A$AP Ferg', 'ASAP Ferg'],
  jayz: ['JAY-Z', 'JAŸ-Z', 'Jay Z'],
  tomorrowxtogether: ['TXT', 'TOMORROW X TOGETHER'],
  txt: ['TOMORROW X TOGETHER'],
  kanyewestandtydollasign: ['¥$', 'Kanye West', 'Ty Dolla $ign'],
  marinaandthediamonds: ['Marina', 'MARINA'],
  pdiddy: ['Puff Daddy', 'Diddy'],
  ozzyosbourne: ['Ozzy Osbourne'],
};

const ARTIST_STOPWORDS = new Set([
  'the', 'and', 'feat', 'featuring', 'with', 'band', 'various', 'artists', 'artist',
  'original', 'cast', 'soundtrack', 'motion', 'picture', 'music', 'from', 'records',
  'presents', 'orchestra', 'ensemble', 'his', 'her', 'les', 'los', 'las', 'del',
  'der', 'die', 'das', 'dos', 'que', 'for', 'all', 'off', 'you', 'ost',
]);

function significantArtistTokens(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\$/g, 's')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && /[a-z]/.test(t) && !ARTIST_STOPWORDS.has(t));
}

// Credits that stand in for "Various Artists" on a soundtrack.
const VA_ISH_RE =
  /^(various artists?|soundtrack|original soundtrack|ost)$|\bcast\b|\bensemble\b|^original (motion picture|broadway|london|television)\b|\bcompany\b|\bchorus\b|\bplayers\b/i;

function collabParts(artist) {
  return String(artist ?? '')
    .split(/\s+&\s+|\s+and\s+|,\s*|\s+feat\.?\s+|\s+x\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

function aliasNamesFor(artist) {
  return ARTIST_ALIASES[normArtist(artist)] ?? [];
}

// Search strings to try against Deezer's artist index, strongest first.
// `partial` marks a name that is only one half of a collaboration credit.
function artistSearchNames(artist) {
  const out = [];
  const seen = new Set();
  const push = (name, partial) => {
    const n = String(name ?? '').trim();
    if (!n) return;
    const k = normArtist(n) + '|' + n.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ name: n, partial });
  };

  push(artist, false);
  for (const alias of aliasNamesFor(artist)) push(alias, false);

  const raw = String(artist ?? '');
  if (raw.includes('$')) {
    push(raw.replace(/\$/g, 's'), false);
    push(raw.replace(/\$/g, 'S'), false);
  } else if (/s/i.test(raw)) {
    push(raw.replace(/([A-Za-z])s(?=[a-z])/g, '$1$'), false); // Kesha -> Ke$ha
  }
  if (/^the\s+/i.test(raw)) push(raw.replace(/^the\s+/i, ''), false);
  else push('The ' + raw, false);
  const trimmedSuffix = raw.replace(/\s*(&|and)\s+the\s+.+$/i, '').trim();
  if (trimmedSuffix && trimmedSuffix !== raw) push(trimmedSuffix, false);

  const parts = collabParts(artist);
  if (parts.length > 1) for (const p of parts) push(p, true);

  return out;
}

function artistTier(candArtist, album) {
  const ca = normArtist(candArtist);
  const na = normArtist(album.artist);
  if (!ca) return null;
  if (ca === na) return 'exact';
  if (ca === normArtist('the ' + album.artist) || na === normArtist('the ' + candArtist)) return 'exact';
  const cand = String(candArtist ?? '').trim();
  for (const alias of aliasNamesFor(album.artist)) {
    if (normArtist(alias) === ca || alias === cand) return 'exact';
  }
  const parts = collabParts(album.artist);
  if (parts.length > 1 && parts.some((p) => normArtist(p) === ca)) return 'partial';
  if (albumIsSoundtrack(album) && VA_ISH_RE.test(cand)) return 'partial';
  return null;
}

// The fallback (0.6-confidence) tier used to accept a title-only match with no
// artist check at all, which let novelty acts and random rappers hand us covers
// for "Bangerz", "Goblin", "FML"… Now the candidate credit has to overlap ours,
// stand in for "Various Artists" on a soundtrack, or be a known alias.
function isNoveltyArtistName(name) {
  return REJECT_RE.test(String(name ?? ''));
}

function titleOnlyArtistAcceptable(candArtist, album) {
  const cand = String(candArtist ?? '').trim();
  if (!cand) return false;
  if (isNoveltyArtistName(cand)) return false;
  // exact / collab-part / "Various Artists"-ish credits, plus ARTIST_ALIASES
  if (artistTier(cand, album)) return true;
  const ours = new Set(significantArtistTokens(album.artist));
  return significantArtistTokens(cand).some((t) => ours.has(t));
}

// A soundtrack whose title says so ("… (Original Motion Picture Soundtrack)")
// is credited to composers, casts and labels in every conceivable way, so the
// title marker itself carries the evidence the artist name can't.
function hasSoundtrackMarker(title) {
  return ST_ANY_RE.test(String(title ?? ''));
}

function scoreCandidate(candTitle, candArtist, album) {
  const tier = artistTier(candArtist, album);
  if (tier) {
    const strength = titleMatchStrength(candTitle, album, { loose: true });
    if (strength) {
      let confidence;
      if (tier === 'exact') confidence = strength === 3 ? 1.0 : 0.95;
      else confidence = strength === 3 ? 0.85 : 0.8;
      return { confidence, strength, tier };
    }
  }
  if (albumIsSoundtrack(album) && hasSoundtrackMarker(candTitle) && !isNoveltyArtistName(candArtist)) {
    const strength = titleMatchStrength(candTitle, album, { loose: true });
    if (strength) return { confidence: 0.85, strength, tier: 'soundtrack' };
  }
  return null;
}

function ourTitleHasEP(album) {
  if (/\bEP\b/i.test(album.title)) return true;
  return (album.aliases ?? []).some((a) => /\bEP\b/i.test(a));
}

// ---------------------------------------------------------------------------
// Rate limiting + fetch with retry
// ---------------------------------------------------------------------------
function makeLimiter({ concurrency, minSpacingMs }) {
  let active = 0;
  let lastStart = 0;
  const waiters = [];

  function pump() {
    if (active >= concurrency || waiters.length === 0) return;
    const now = Date.now();
    const delay = Math.max(0, lastStart + minSpacingMs - now);
    const resolve = waiters.shift();
    active++;
    lastStart = Math.max(now, lastStart + minSpacingMs);
    setTimeout(resolve, delay);
  }

  return {
    async run(fn) {
      await new Promise((resolve) => {
        waiters.push(resolve);
        pump();
      });
      try {
        return await fn();
      } finally {
        active--;
        pump();
      }
    },
  };
}

const deezerLimiter = makeLimiter({ concurrency: 3, minSpacingMs: 130 });
const itunesLimiter = makeLimiter({ concurrency: 1, minSpacingMs: 3200 });

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(url, limiter) {
  const backoffs = [1000, 2000, 4000, 8000];
  let attempt = 0;
  for (;;) {
    try {
      const res = await limiter.run(() => fetch(url, { signal: AbortSignal.timeout(15000) }));
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) return null; // other 4xx: not retryable, treat as no result
      return await res.json();
    } catch (err) {
      if (attempt >= backoffs.length) {
        console.error(`  ! fetch failed (giving up): ${url} :: ${err.message}`);
        return null;
      }
      await sleep(backoffs[attempt++]);
    }
  }
}

// ---------------------------------------------------------------------------
// Source-specific search + candidate selection
// ---------------------------------------------------------------------------
async function deezerSearch(query) {
  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(query)}&limit=25`;
  const json = await fetchJsonWithRetry(url, deezerLimiter);
  return json?.data ?? [];
}

async function itunesSearch(query) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=album&limit=25&country=US`;
  const json = await fetchJsonWithRetry(url, itunesLimiter);
  return json?.results ?? [];
}

const artistSearchCache = new Map();
async function deezerArtistSearch(query) {
  const key = query.toLowerCase();
  if (artistSearchCache.has(key)) return artistSearchCache.get(key);
  const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(query)}&limit=5`;
  const json = await fetchJsonWithRetry(url, deezerLimiter);
  const data = json?.data ?? [];
  artistSearchCache.set(key, data);
  return data;
}

const artistAlbumsCache = new Map();
async function deezerArtistAlbums(artistId) {
  if (artistAlbumsCache.has(artistId)) return artistAlbumsCache.get(artistId);
  const out = [];
  let url = `https://api.deezer.com/artist/${artistId}/albums?limit=300`;
  for (let page = 0; url && page < 5; page++) {
    const json = await fetchJsonWithRetry(url, deezerLimiter);
    if (!json?.data) break;
    out.push(...json.data);
    url = json.next || null;
  }
  artistAlbumsCache.set(artistId, out);
  return out;
}

function deezerCoverUrl(c) {
  return c.cover_xl || c.cover_big || `https://api.deezer.com/album/${c.id}/image?size=xl`;
}

function itunesCoverUrl(r) {
  return (r.artworkUrl100 || '').replace('100x100bb', '600x600bb');
}

function languagePenalty(title) {
  return LANGUAGE_RE.test(String(title ?? '')) ? 1 : 0;
}

function rankScored(scored, album, getTitle, getRecordType) {
  const wantMarker = albumIsSoundtrack(album);
  scored.sort((a, b) => {
    const tierRank = { exact: 0, partial: 1, soundtrack: 1 };
    const at = tierRank[a.tier] ?? 2;
    const bt = tierRank[b.tier] ?? 2;
    if (at !== bt) return at - bt;
    if (wantMarker) {
      const am = hasSoundtrackMarker(getTitle(a.r)) ? 0 : 1;
      const bm = hasSoundtrackMarker(getTitle(b.r)) ? 0 : 1;
      if (am !== bm) return am - bm;
    }
    if (getRecordType) {
      const aAlbum = getRecordType(a.r) === 'album' ? 0 : 1;
      const bAlbum = getRecordType(b.r) === 'album' ? 0 : 1;
      if (aAlbum !== bAlbum) return aAlbum - bAlbum;
    }
    if (a.strength !== b.strength) return b.strength - a.strength;
    const al = languagePenalty(getTitle(a.r));
    const bl = languagePenalty(getTitle(b.r));
    if (al !== bl) return al - bl;
    const alen = String(getTitle(a.r) ?? '').length;
    const blen = String(getTitle(b.r) ?? '').length;
    if (alen !== blen) return alen - blen;
    return 0; // stable sort preserves original (result-order) position
  });
  return scored;
}

function pickBestDeezerCandidate(results, album) {
  const epAllowed = ourTitleHasEP(album);
  const filtered = results.filter((r) => r.record_type !== 'single');

  const scored = [];
  for (const r of filtered) {
    const s = scoreCandidate(r.title, r.artist?.name ?? '', album);
    if (!s) continue;
    // An EP is only ever acceptable when we asked for one, or when both the
    // artist and the published title match exactly (famous K-pop / rap EPs).
    if (r.record_type === 'ep' && !epAllowed && !(s.tier === 'exact' && s.strength === 3)) continue;
    scored.push({ r, ...s });
  }
  if (scored.length) {
    rankScored(scored, album, (r) => r.title, (r) => r.record_type);
    return { candidate: scored[0].r, confidence: scored[0].confidence };
  }

  const titleOnly = filtered.filter(
    (r) =>
      r.record_type === 'album' &&
      titleMatchStrength(r.title, album) != null &&
      titleOnlyArtistAcceptable(r.artist?.name, album)
  );
  if (titleOnly.length === 1) return { candidate: titleOnly[0], confidence: 0.6 };
  return null;
}

function pickBestItunesCandidate(results, album) {
  const filtered = results
    .filter((r) => r.wrapperType === 'collection' && r.collectionType === 'Album')
    .filter((r) => !/-\s*(single|ep)\s*$/i.test(r.collectionName || ''));

  const scored = [];
  for (const r of filtered) {
    const s = scoreCandidate(r.collectionName, r.artistName, album);
    if (s) scored.push({ r, ...s });
  }
  if (scored.length) {
    rankScored(scored, album, (r) => r.collectionName, null);
    return { candidate: scored[0].r, confidence: scored[0].confidence };
  }

  const titleOnly = filtered.filter(
    (r) => titleMatchStrength(r.collectionName, album) != null && titleOnlyArtistAcceptable(r.artistName, album)
  );
  if (titleOnly.length === 1) return { candidate: titleOnly[0], confidence: 0.6 };
  return null;
}

// ---------------------------------------------------------------------------
// Deezer artist-lookup route
// ---------------------------------------------------------------------------
// Searching albums by "<artist> <title>" is at the mercy of Deezer's relevance
// ranking, which happily puts a SoundCloud rapper's "GOBLIN" above Tyler's.
// Resolving the *artist* first and then walking their own discography is exact.
function pickDeezerArtist(results, wanted) {
  const nw = normArtist(wanted);
  const matches = (results ?? []).filter((a) => {
    const cand = String(a.name ?? '').trim();
    if (!nw) return cand === String(wanted).trim();
    const ca = normArtist(cand);
    return ca === nw || ca === normArtist('the ' + wanted) || nw === normArtist('the ' + cand);
  });
  if (!matches.length) return null;
  matches.sort((a, b) => {
    const aHas = (a.nb_album ?? 0) > 0 ? 0 : 1;
    const bHas = (b.nb_album ?? 0) > 0 ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    return (b.nb_fan ?? 0) - (a.nb_fan ?? 0);
  });
  return matches[0];
}

function pickFromArtistDiscography(albums, album, { partial }) {
  const scored = [];
  for (const r of albums) {
    if (r.record_type === 'single') continue;
    const strength = titleMatchStrength(r.title, album, { loose: true });
    if (!strength) continue;
    let confidence;
    if (r.record_type === 'ep') confidence = 0.9;
    else confidence = strength === 3 ? 1.0 : 0.95;
    if (partial) confidence -= 0.05; // matched one half of a collaboration credit
    confidence = Math.round(confidence * 100) / 100;
    scored.push({ r, strength, confidence, tier: 'exact' });
  }
  if (!scored.length) return null;
  rankScored(scored, album, (r) => r.title, (r) => r.record_type);
  return { candidate: scored[0].r, confidence: scored[0].confidence };
}

async function resolveViaDeezerArtist(album) {
  if (normArtist(album.artist) === 'variousartists') return null;
  for (const { name, partial } of artistSearchNames(album.artist)) {
    const artists = await deezerArtistSearch(name);
    const artist = pickDeezerArtist(artists, name);
    if (!artist) continue;
    const discography = await deezerArtistAlbums(artist.id);
    if (!discography.length) continue;
    const best = pickFromArtistDiscography(discography, album, { partial });
    if (best) {
      const c = best.candidate;
      return {
        cover: deezerCoverUrl(c),
        coverSource: 'deezer',
        matchedArtist: artist.name ?? null,
        matchedTitle: c.title ?? null,
        confidence: best.confidence,
        query: `(deezer artist: ${artist.name} #${artist.id})`,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Full search pipeline
// ---------------------------------------------------------------------------
function searchAttempts(album, baseQuery) {
  const soundtrack = albumIsSoundtrack(album);
  const bare = stripEdition(album.title, { soundtrack });
  const raw = [
    { source: 'deezer', query: baseQuery },
    ...(soundtrack
      ? [
          { source: 'deezer', query: `${bare} original motion picture soundtrack` },
          { source: 'deezer', query: `${bare} soundtrack` },
        ]
      : []),
    { source: 'deezer', query: album.title },
    { source: 'deezer', query: stripParentheticals(album.title) },
    { source: 'itunes', query: baseQuery },
    ...(soundtrack
      ? [
          { source: 'itunes', query: `${bare} original motion picture soundtrack` },
          { source: 'itunes', query: `${bare} soundtrack` },
        ]
      : []),
    { source: 'itunes', query: album.title },
  ];

  const seen = new Set();
  return raw.filter((a) => {
    if (!a.query) return false;
    const k = a.source + '::' + a.query.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function runSearchAttempts(album, attempts) {
  for (const attempt of attempts) {
    if (attempt.source === 'deezer') {
      const results = await deezerSearch(attempt.query);
      const best = pickBestDeezerCandidate(results, album);
      if (best) {
        const c = best.candidate;
        return {
          cover: deezerCoverUrl(c),
          coverSource: 'deezer',
          matchedArtist: c.artist?.name ?? null,
          matchedTitle: c.title ?? null,
          confidence: best.confidence,
          query: attempt.query,
        };
      }
    } else {
      const results = await itunesSearch(attempt.query);
      const best = pickBestItunesCandidate(results, album);
      if (best) {
        const c = best.candidate;
        return {
          cover: itunesCoverUrl(c),
          coverSource: 'itunes',
          matchedArtist: c.artistName ?? null,
          matchedTitle: c.collectionName ?? null,
          confidence: best.confidence,
          query: attempt.query,
        };
      }
    }
  }
  return null;
}

async function resolveViaSearch(album, { queryOverride } = {}) {
  if (queryOverride) {
    // A hand-written query is a deliberate steer: honour it before the
    // discography route gets a say.
    const steered = await runSearchAttempts(album, searchAttempts(album, queryOverride));
    if (steered) return steered;
    return resolveViaDeezerArtist(album);
  }
  const viaArtist = await resolveViaDeezerArtist(album);
  if (viaArtist) return viaArtist;
  return runSearchAttempts(album, searchAttempts(album, `${album.artist} ${album.title}`));
}

// ---------------------------------------------------------------------------
// Overrides + full per-album resolution
// ---------------------------------------------------------------------------
async function resolveAlbumCover(album, overrides) {
  const checkedAt = new Date().toISOString();
  const finalize = (r) => ({ ...r, checkedAt });
  const override = overrides[album.id];

  if (override) {
    if (override.cover) {
      return finalize({
        cover: override.cover,
        coverSource: 'override',
        matchedArtist: album.artist,
        matchedTitle: album.title,
        confidence: 1,
        query: '(override: cover)',
      });
    }
    if (override.deezerAlbumId) {
      const json = await fetchJsonWithRetry(`https://api.deezer.com/album/${override.deezerAlbumId}`, deezerLimiter);
      if (json && !json.error) {
        return finalize({
          cover: deezerCoverUrl(json),
          coverSource: 'override',
          matchedArtist: json.artist?.name ?? null,
          matchedTitle: json.title ?? null,
          confidence: 1,
          query: `(override: deezerAlbumId ${override.deezerAlbumId})`,
        });
      }
    }
    if (override.itunesCollectionId) {
      const json = await fetchJsonWithRetry(
        `https://itunes.apple.com/lookup?id=${override.itunesCollectionId}&country=US`,
        itunesLimiter
      );
      const r = json?.results?.[0];
      if (r) {
        return finalize({
          cover: itunesCoverUrl(r),
          coverSource: 'override',
          matchedArtist: r.artistName ?? null,
          matchedTitle: r.collectionName ?? null,
          confidence: 1,
          query: `(override: itunesCollectionId ${override.itunesCollectionId})`,
        });
      }
    }
    if (override.query) {
      const result = await resolveViaSearch(album, { queryOverride: override.query });
      if (result) return finalize(result); // coverSource is whichever source actually resolved it
    }
    // override present but produced nothing usable -> fall through to the normal pipeline
  }

  const result = await resolveViaSearch(album);
  if (result) return finalize(result);
  return finalize({
    cover: null,
    coverSource: null,
    matchedArtist: null,
    matchedTitle: null,
    confidence: 0,
    query: `${album.artist} ${album.title}`,
  });
}

// ---------------------------------------------------------------------------
// Cache freshness / scheduling
// ---------------------------------------------------------------------------
function cacheIsFresh(entry) {
  if (!entry) return false;
  if (entry.cover) return true;
  const checked = Date.parse(entry.checkedAt || 0);
  if (Number.isNaN(checked)) return false;
  return Date.now() - checked < ONE_DAY_MS;
}

function needsResolution(id, cache, overrides, { force, onlySet, retryLow }) {
  if (force) return true;
  if (onlySet && onlySet.has(id)) return true;
  if (overrides[id]) return true; // overrides always win, re-applied every run
  if (retryLow) {
    const entry = cache[id];
    if (!entry || !entry.cover || (entry.confidence ?? 0) < 0.9) return true;
  }
  return !cacheIsFresh(cache[id]);
}

// ---------------------------------------------------------------------------
// Concurrency helper
// ---------------------------------------------------------------------------
async function pMap(items, fn, concurrency) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// Report generation
// ---------------------------------------------------------------------------
function writeReport(reportPath, albums, cache) {
  const rows = albums.map((a) => ({ album: a, entry: cache[a.id] }));
  const unresolved = rows.filter((r) => !r.entry || !r.entry.cover);
  const lowConfidence = rows.filter((r) => r.entry && r.entry.cover && (r.entry.confidence ?? 0) < 0.9);
  const bySource = {};
  for (const r of rows) {
    const src = r.entry && r.entry.cover ? r.entry.coverSource ?? 'unknown' : 'none';
    bySource[src] = (bySource[src] ?? 0) + 1;
  }

  const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
  const lines = [];
  lines.push('# Album art resolution report');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push(`## 1. Unresolved albums (${unresolved.length})`);
  lines.push('');
  lines.push('| id | artist | title | year |');
  lines.push('|---|---|---|---|');
  for (const r of unresolved) {
    lines.push(`| ${esc(r.album.id)} | ${esc(r.album.artist)} | ${esc(r.album.title)} | ${r.album.year} |`);
  }
  lines.push('');
  lines.push(`## 2. Low-confidence matches, confidence < 0.9 (${lowConfidence.length})`);
  lines.push('');
  lines.push('| id | our artist / title | matched artist / title | source | confidence | cover |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of lowConfidence) {
    const e = r.entry;
    const img = e.cover ? `![cover](${e.cover})` : '';
    lines.push(
      `| ${esc(r.album.id)} | ${esc(r.album.artist)} / ${esc(r.album.title)} | ` +
      `${esc(e.matchedArtist)} / ${esc(e.matchedTitle)} | ${esc(e.coverSource)} | ${e.confidence} | ${img} |`
    );
  }
  lines.push('');
  lines.push('## 3. Totals by source');
  lines.push('');
  lines.push('| source | count |');
  lines.push('|---|---|');
  for (const [src, count] of Object.entries(bySource).sort((a, b) => b[1] - a[1])) {
    lines.push(`| ${esc(src)} | ${count} |`);
  }
  lines.push('');
  fs.writeFileSync(reportPath, lines.join('\n'));
}

function writeCache(cachePath, cache) {
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(ROOT, args.input);
  const outputPath = path.resolve(ROOT, args.output);
  const cachePath = path.join(ROOT, 'data', 'art-cache.json');
  const overridesPath = path.join(ROOT, 'data', 'art-overrides.json');
  const reportPath = path.join(ROOT, 'data', 'art-report.md');

  if (!fs.existsSync(inputPath)) {
    console.error(`✖ Input file not found: ${inputPath}. Run merge-albums.mjs first.`);
    process.exit(1);
  }
  const albums = JSON.parse(fs.readFileSync(inputPath, 'utf8'));

  let cache = {};
  if (fs.existsSync(cachePath)) {
    try {
      cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    } catch {
      console.error(`  warn: could not parse ${cachePath}, starting with an empty cache`);
      cache = {};
    }
  }

  let overrides = {};
  if (fs.existsSync(overridesPath)) {
    try {
      overrides = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
    } catch {
      console.error(`  warn: could not parse ${overridesPath}, treating as empty`);
      overrides = {};
    }
  } else {
    fs.writeFileSync(overridesPath, '{}\n');
    console.log(`Created ${path.relative(ROOT, overridesPath)}`);
  }

  const onlySet = args.only ? new Set(args.only) : null;
  const targets = onlySet ? albums.filter((a) => onlySet.has(a.id)) : albums.slice();

  // Albums that arrive with a cover already (auto-expanded from Deezer) are passed through untouched.
  const preResolved = (a) => typeof a.cover === 'string' && a.cover && !overrides[a.id] && !cache[a.id];
  let toResolve = targets.filter((a) =>
    !preResolved(a) && needsResolution(a.id, cache, overrides, { force: args.force, onlySet, retryLow: args.retryLow })
  );
  if (args.limit != null && Number.isFinite(args.limit)) toResolve = toResolve.slice(0, args.limit);

  console.log(`Loaded ${albums.length} albums from ${args.input}`);
  console.log(
    `Targets: ${targets.length}${onlySet ? ' (--only)' : ''}; ` +
    `needing resolution this run: ${toResolve.length}${args.limit != null ? ` (--limit ${args.limit})` : ''}` +
    `${args.force ? ' (--force)' : ''}${args.retryLow ? ' (--retry-low)' : ''}`
  );
  if (args.dry) console.log('(--dry: no network calls will be made, no files will be written)');
  console.log('');

  let processed = 0;
  let okCount = 0;
  let failCount = 0;

  async function handleAlbum(album) {
    if (args.dry) {
      console.log(`… ${album.id} (dry run — would resolve)`);
      return;
    }
    const result = await resolveAlbumCover(album, overrides);
    cache[album.id] = result;
    processed++;
    if (result.cover) okCount++;
    else failCount++;
    const mark = result.cover ? '✔' : '✖';
    console.log(
      `${mark} ${album.id} → ${result.matchedArtist ?? '?'} – ${result.matchedTitle ?? '?'} ` +
      `(${result.coverSource ?? 'none'}, ${result.confidence ?? 0})`
    );
    if (processed % 10 === 0) writeCache(cachePath, cache);
  }

  await pMap(toResolve, handleAlbum, 5);

  if (!args.dry) writeCache(cachePath, cache);

  // Build final output array in the shape src/data/albums.json expects.
  const output = albums.map((a) => {
    const entry = cache[a.id];
    const cover = entry?.cover ?? (preResolved(a) ? a.cover : null);
    const coverSource = cover ? entry?.coverSource ?? a.coverSource ?? null : null;
    const row = {
      id: a.id,
      title: a.title,
      artist: a.artist,
      year: a.year,
      genres: a.genres,
      popularity: a.popularity,
      aliases: a.aliases ?? [],
      cover,
      coverSource,
    };
    if (a.curated === false) row.curated = false; // absent = curated
    return row;
  });

  let invalidCoverCount = 0;
  let nullCount = 0;
  for (const a of output) {
    if (a.cover === null) nullCount++;
    else if (typeof a.cover !== 'string') {
      invalidCoverCount++;
      console.error(`  ! invalid cover value on ${a.id}: ${JSON.stringify(a.cover)}`);
    }
  }
  if (invalidCoverCount) console.error(`${invalidCoverCount} albums have a non-string, non-null cover value.`);

  console.log('');
  console.log(`Resolved this run: ${okCount} ok, ${failCount} unresolved (out of ${processed} processed).`);
  console.log(`Final dataset: ${output.length} albums, ${output.length - nullCount} with a cover, ${nullCount} null.`);

  if (!args.dry) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n');
    console.log(`Wrote ${path.relative(ROOT, outputPath)}`);
    writeReport(reportPath, albums.filter((a) => !preResolved(a)), cache);
    console.log(`Wrote ${path.relative(ROOT, reportPath)}`);
  }

  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
