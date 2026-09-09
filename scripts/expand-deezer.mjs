#!/usr/bin/env node
// Expand the dataset with popular albums pulled from Deezer (no API key needed).
//
// Seeds: every curated artist (data/albums.merged.json, curated entries only), the Deezer
// per-genre album charts, and one hop of Deezer "related artists" from the curated artists.
// For each artist: discography -> studio albums only -> editions deduped -> scored by Deezer
// fan count, calibrated against the fan counts of the curated albums (quantile matching), capped
// at 9 so a 10 is always a curated call. Output: data/auto/deezer-albums.json, which
// merge-albums.mjs reads after the curated files (curated always wins on collision).
//
// Usage: node scripts/expand-deezer.mjs [--max-artists 1500] [--min-artist-fans 400000]
//        [--per-artist 8] [--max-albums 4000] [--no-related] [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slug, normalizeKey, GENRES } from './validate-albums.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MERGED_FILE = path.join(ROOT, 'data', 'albums.merged.json');
const CACHE_FILE = path.join(ROOT, 'data', 'art-cache.json');
const OUT_DIR = path.join(ROOT, 'data', 'auto');
const OUT_FILE = path.join(OUT_DIR, 'deezer-albums.json');
const ARTIST_CACHE_FILE = path.join(OUT_DIR, 'deezer-artist-cache.json');
const REPORT_FILE = path.join(OUT_DIR, 'deezer-report.md');

/* ------------------------------------------------------------------ args */

function parseArgs(argv) {
  const a = { maxArtists: 1500, minArtistFans: 1_000_000, perArtist: 8, maxAlbums: 4000, related: true, charts: false, dry: false };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--max-artists') { a.maxArtists = Number(v); i += 1; }
    else if (k === '--min-artist-fans') { a.minArtistFans = Number(v); i += 1; }
    else if (k === '--per-artist') { a.perArtist = Number(v); i += 1; }
    else if (k === '--max-albums') { a.maxAlbums = Number(v); i += 1; }
    else if (k === '--no-related') a.related = false;
    else if (k === '--charts') a.charts = true; // Deezer editorial charts skew French; off by default
    else if (k === '--sample') { a.sample = Number(v); i += 1; } // only the first N curated artists (smoke tests)
    else if (k === '--dry') a.dry = true;
  }
  return a;
}

/* ---------------------------------------------------------------- genres */

// Deezer genre id -> our taxonomy. Unlisted ids are either skipped (SKIP_GENRES) or inherit the seed's genres.
const DEEZER_GENRE = {
  132: 'Pop', 116: 'Hip-Hop', 122: 'Latin', 152: 'Rock', 113: 'Electronic', 165: 'R&B', 85: 'Alternative',
  106: 'Electronic', 466: 'Folk', 144: 'Reggae', 129: 'Jazz', 84: 'Country', 464: 'Metal', 169: 'Soul',
  173: 'Soundtrack', 197: 'Latin', 67: 'Latin', 65: 'Latin', 71: 'Latin', 75: 'Latin', 16: 'K-Pop',
};
const SKIP_GENRES = new Set([186, 98, 95, 2, 81, 153]); // christian, classical, kids, african, indian, blues
// Which Deezer charts to pull for seeds (genre id -> our genre for albums that carry no usable genre_id).
const CHART_SEEDS = {
  132: 'Pop', 116: 'Hip-Hop', 165: 'R&B', 169: 'Soul', 152: 'Rock', 85: 'Alternative', 464: 'Metal',
  106: 'Electronic', 113: 'Electronic', 84: 'Country', 466: 'Folk', 129: 'Jazz', 16: 'K-Pop',
  197: 'Latin', 122: 'Latin', 144: 'Reggae', 173: 'Soundtrack',
};

/* ---------------------------------------------------------------- titles */

const EDITION_PAREN_RE = /\s*[([][^)\]]*\b(deluxe|expanded|remaster(ed)?|anniversary|edition|bonus|explicit|special|super|legacy|clean|edited|version|reissue|collector'?s?|complete|platinum|international|tour|extended|digital|standard|redux|édition|remix(es)?|ed\.)\b[^)\]]*[)\]]\s*$/i;
const EDITION_DASH_RE = /\s*[-–:]?\s+(deluxe|expanded|remaster(ed)?( \d{4})?|\d{4} remaster(ed)?|anniversary edition|bonus track version|explicit|edited|clean|special edition|extended( version| edition)?|deluxe (edition|version)|super deluxe|the complete edition|edition)\s*$/i;
const YEAR_REMASTER_RE = /\s*\(\s*\d{4}\s*(remaster(ed)?|version|mix|edition)?\s*\)\s*$/i;
// K-pop release naming: "TITLE - The 5th Album", "TITLE – The 1st Mini Album", "TITLE (2nd Full Album)".
const KPOP_SUFFIX_RE = /\s*[-–:(]?\s*(the\s+)?\d+(st|nd|rd|th)\s+(mini\s+|full\s+|studio\s+|special\s+|repackage\s+)?album\s*\)?\s*$/i;
// "TITLE Soundtrack", "TITLE (Original Motion Picture Soundtrack)" -> TITLE (for comparing against curated).
const SOUNDTRACK_SUFFIX_RE = /\s*[-–:(]?\s*(the\s+)?(original\s+)?(motion\s+picture\s+|broadway\s+cast\s+)?(soundtrack|score|recording)\s*\)?\s*$/i;

export function stripEdition(title) {
  let t = String(title).trim();
  for (let i = 0; i < 4; i += 1) {
    const next = t.replace(EDITION_PAREN_RE, '').replace(EDITION_DASH_RE, '').replace(YEAR_REMASTER_RE, '').replace(KPOP_SUFFIX_RE, '').trim();
    if (next === t) break;
    t = next;
  }
  return t || String(title).trim();
}

// Titles that are not "the album" (compilations, live, novelty, holiday, ...).
const REJECT_TITLE_RE = /karaoke|tribute|\blive\b|\bremix(es|ed)?\b|instrumentals?\b|acoustic|commentary|greatest hits|best of|the essential|essentials|anthology|\bcollection\b|b-sides|rarities|demos\b|sessions?\b|unplugged|megamix|\bhits\b|the singles|\bcovers?\b|piano|lullab|8-bit|meditation|\bsleep\b|christmas|holiday|xmas|noël|navidad|mistletoe|\bconcert\b|\bin concert\b|\btour\b|\bep\b|\bsingles\b|\bmixtape\b|\bmixes\b|\bspotify\b|\bapple music\b|\bamazon\b|\bsymphonic\b|\borchestral\b|\bversions\b|\bchapter one\b|box set|\bboxset\b|the very best|number ones|#1's|\bplaylist\b|\bkaraoké\b|the complete|\bcompilation\b|\bcollector\b|\bthe ultimate\b|\bicon\b|\bclassics\b|\blegacy\b|\bretrospective\b|\bfrom the vault\b/i;
// Artists whose catalog is mostly French-language are out of scope for a US audience (Deezer is French).
const FRENCH_TITLE_RE = /[àâçéèêëîïôûùÿœ]|\b(le|la|les|des|mon|ma|mes|nous|vous|dans|pour|avec|c'est|j'ai|qu'|l'|une|un|et|tout|toute|rien|jamais|toujours|amour|vie|coeur|cœur)\b/i;
const mostlyFrench = (titles) => titles.length >= 3 && titles.filter((t) => FRENCH_TITLE_RE.test(t)).length / titles.length >= 0.4;
const SOUNDTRACK_RE = /soundtrack|motion picture|original score|\bost\b|music from|cast recording|songs from/i;
const NOVELTY_ARTIST_RE = /karaoke|tribute|lullab|8-bit|piano|orchestra|cover|kids|relax|sleep|meditation|various artists|original cast|ensemble/i;

/* ------------------------------------------------------------------ http */

const API = 'https://api.deezer.com';
let inflight = 0;
let lastStart = 0;
const CONCURRENCY = 4;
const SPACING_MS = 110;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let requestCount = 0;

async function acquire() {
  for (;;) {
    const now = Date.now();
    if (inflight < CONCURRENCY && now - lastStart >= SPACING_MS) {
      inflight += 1;
      lastStart = now;
      return;
    }
    await sleep(25);
  }
}

async function getJson(url) {
  await acquire();
  try {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        requestCount += 1;
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json && json.error) {
          if (json.error.code === 4 || /quota/i.test(json.error.message || '')) throw new Error('quota');
          return null; // e.g. unknown artist id
        }
        return json;
      } catch (e) {
        const wait = e.message === 'quota' ? 5000 * (attempt + 1) : 1000 * 2 ** attempt;
        if (attempt === 5) { console.error(`  ! giving up on ${url}: ${e.message}`); return null; }
        await sleep(wait);
      }
    }
    return null;
  } finally {
    inflight -= 1;
  }
}

async function pMap(items, fn, concurrency = CONCURRENCY) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/* ------------------------------------------------------------- helpers */

const normArtist = (s) => normalizeKey(String(s).replace(/\$/g, 's').replace(/¥/g, 'y'));
const md5FromCover = (url) => (String(url || '').match(/\/cover\/([0-9a-f]{32})\//) || [])[1] || null;

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function artistMatches(candName, wanted) {
  const c = normArtist(candName);
  const w = normArtist(wanted);
  if (!c || !w) return false;
  if (c === w) return true;
  if (c === 'the' + w || w === 'the' + c) return true;
  return false;
}

async function findArtist(name) {
  const res = await getJson(`${API}/search/artist?q=${encodeURIComponent(name)}&limit=5`);
  const data = (res && res.data) || [];
  const exact = data.filter((a) => artistMatches(a.name, name)).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
  if (exact.length) return exact[0];
  // Collab credits: try the first part ("Jay-Z & Kanye West" -> "Jay-Z").
  const part = String(name).split(/\s+(?:&|and|x|feat\.?|featuring)\s+|,\s+/i)[0];
  if (part && part !== name) {
    const res2 = await getJson(`${API}/search/artist?q=${encodeURIComponent(part)}&limit=5`);
    const d2 = ((res2 && res2.data) || []).filter((a) => artistMatches(a.name, part)).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
    if (d2.length) return d2[0];
  }
  return null;
}

async function fetchDiscography(artistId) {
  const albums = [];
  let url = `${API}/artist/${artistId}/albums?limit=100`;
  for (let page = 0; page < 4 && url; page += 1) {
    const res = await getJson(url);
    if (!res || !Array.isArray(res.data)) break;
    for (const a of res.data) {
      albums.push({
        id: a.id,
        title: a.title,
        fans: a.fans || 0,
        release: a.release_date || null,
        type: a.record_type,
        genreId: a.genre_id,
        md5: a.md5_image || md5FromCover(a.cover_xl || a.cover_big),
      });
    }
    url = res.next || null;
  }
  return albums;
}

const coverUrl = (md5) => `https://cdn-images.dzcdn.net/images/cover/${md5}/1000x1000-000000-80-0-0.jpg`;

/* ------------------------------------------------------------------ main */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const merged = readJson(MERGED_FILE, null);
  if (!Array.isArray(merged)) {
    console.error(`✖ ${path.relative(ROOT, MERGED_FILE)} not found — run scripts/merge-albums.mjs first.`);
    process.exit(1);
  }
  const curated = merged.filter((a) => a.curated !== false);
  const artCache = readJson(CACHE_FILE, {});
  const artistCache = readJson(ARTIST_CACHE_FILE, {}); // deezerArtistId -> { name, nb_fan, albums }
  const curatedKeys = new Set(curated.map((a) => normalizeKey(a.artist) + '|' + normalizeKey(stripEdition(a.title))));
  // Title-only index for catching collab / soundtrack credits ("Lady Gaga – A Star Is Born Soundtrack"
  // vs curated "Lady Gaga & Bradley Cooper – A Star Is Born").
  const curatedByTitle = new Map(); // normalized title -> [normalized artists]
  for (const a of curated) {
    const k = normalizeKey(stripEdition(a.title).replace(SOUNDTRACK_SUFFIX_RE, ''));
    if (!curatedByTitle.has(k)) curatedByTitle.set(k, []);
    curatedByTitle.get(k).push(normArtist(a.artist));
  }
  const duplicatesCurated = (artistName, title) => {
    const na = normArtist(artistName);
    const k = normalizeKey(title.replace(SOUNDTRACK_SUFFIX_RE, ''));
    const artistsForTitle = curatedByTitle.get(k);
    if (!artistsForTitle) return false;
    return artistsForTitle.some((ca) => ca === na || (na.length >= 4 && ca.includes(na)) || (ca.length >= 4 && na.includes(ca)));
  };
  const curatedMd5 = new Map(); // cover md5 -> curated album
  for (const a of curated) {
    const entry = artCache[a.id];
    const md5 = md5FromCover(entry && entry.cover);
    if (md5) curatedMd5.set(md5, a);
  }

  // Genres per curated artist (majority vote across their curated albums).
  const curatedArtistGenres = new Map();
  for (const a of curated) {
    const k = normArtist(a.artist);
    const counts = curatedArtistGenres.get(k) || new Map();
    for (const g of a.genres) counts.set(g, (counts.get(g) || 0) + 1);
    curatedArtistGenres.set(k, counts);
  }
  const topGenres = (counts) => [...counts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map((e) => e[0]);

  console.log(`Curated: ${curated.length} albums, ${curatedArtistGenres.size} artists`);

  /* ---- 1. Resolve curated artists to Deezer ids ---- */
  const curatedArtistNames = [...new Set(curated.map((a) => a.artist))].slice(0, args.sample || Infinity);
  const artists = new Map(); // deezerArtistId -> { id, name, nb_fan, seedGenres, curated: bool }
  let unresolvedArtists = 0;
  await pMap(curatedArtistNames, async (name) => {
    const found = await findArtist(name);
    if (!found) { unresolvedArtists += 1; return; }
    const seedGenres = topGenres(curatedArtistGenres.get(normArtist(name)) || new Map());
    const existing = artists.get(found.id);
    if (existing) {
      existing.curated = true;
      for (const g of seedGenres) if (!existing.seedGenres.includes(g)) existing.seedGenres.push(g);
      return;
    }
    artists.set(found.id, { id: found.id, name: found.name, nb_fan: found.nb_fan || 0, seedGenres, curated: true });
  });
  console.log(`Resolved ${artists.size} curated artists on Deezer (${unresolvedArtists} not found)`);

  /* ---- 2. Genre charts (opt-in) ---- */
  const chartArtistIds = new Set();
  await pMap(args.charts ? Object.entries(CHART_SEEDS) : [], async ([gid, genre]) => {
    const res = await getJson(`${API}/chart/${gid}/albums?limit=100`);
    for (const a of (res && res.data) || []) {
      if (!a.artist || NOVELTY_ARTIST_RE.test(a.artist.name)) continue;
      chartArtistIds.add(a.artist.id);
      if (!artists.has(a.artist.id)) {
        artists.set(a.artist.id, { id: a.artist.id, name: a.artist.name, nb_fan: 0, seedGenres: [genre], curated: false });
      } else if (!artists.get(a.artist.id).seedGenres.includes(genre) && artists.get(a.artist.id).seedGenres.length < 3) {
        artists.get(a.artist.id).seedGenres.push(genre);
      }
    }
  });
  console.log(`Chart seeds: ${chartArtistIds.size} artists across ${Object.keys(CHART_SEEDS).length} genre charts`);

  /* ---- 3. Related artists (one hop from curated artists) ---- */
  if (args.related) {
    const seeds = [...artists.values()].filter((a) => a.curated);
    let added = 0;
    await pMap(seeds, async (seed) => {
      const res = await getJson(`${API}/artist/${seed.id}/related`);
      for (const r of (res && res.data) || []) {
        if ((r.nb_fan || 0) < args.minArtistFans || NOVELTY_ARTIST_RE.test(r.name)) continue;
        const existing = artists.get(r.id);
        if (existing) {
          existing.nb_fan = Math.max(existing.nb_fan, r.nb_fan || 0);
          continue;
        }
        artists.set(r.id, { id: r.id, name: r.name, nb_fan: r.nb_fan || 0, seedGenres: [...seed.seedGenres], curated: false });
        added += 1;
      }
    });
    console.log(`Related artists: +${added} (min ${args.minArtistFans.toLocaleString()} fans)`);
  }

  // Fill in fan counts for chart artists we only know by id (needed for ranking).
  const needFans = [...artists.values()].filter((a) => !a.nb_fan);
  await pMap(needFans, async (a) => {
    const res = await getJson(`${API}/artist/${a.id}`);
    if (res) a.nb_fan = res.nb_fan || 0;
  });

  /* ---- 4. Choose artists ---- */
  const ranked = [...artists.values()].sort((x, y) => (y.curated - x.curated) || (y.nb_fan - x.nb_fan));
  const chosen = ranked.filter((a, i) => a.curated || (i < args.maxArtists && a.nb_fan >= args.minArtistFans));
  console.log(`Fetching discographies for ${chosen.length} artists (${chosen.filter((a) => a.curated).length} curated)…`);

  /* ---- 5. Discographies ---- */
  let done = 0;
  await pMap(chosen, async (a) => {
    if (!artistCache[a.id] || !Array.isArray(artistCache[a.id].albums)) {
      const albums = await fetchDiscography(a.id);
      artistCache[a.id] = { name: a.name, nb_fan: a.nb_fan, albums, fetchedAt: new Date().toISOString() };
    }
    done += 1;
    if (done % 100 === 0) {
      console.log(`  …${done}/${chosen.length} discographies (${requestCount} requests)`);
      fs.writeFileSync(ARTIST_CACHE_FILE, JSON.stringify(artistCache));
    }
  });
  fs.writeFileSync(ARTIST_CACHE_FILE, JSON.stringify(artistCache));

  /* ---- 6. Candidate albums + calibration ---- */
  const nowYear = new Date().getFullYear();
  // Calibration: for each curated album seen in a discography, the MAX fans across its editions
  // (singles and deluxe re-releases share the cover md5 but carry tiny fan counts of their own).
  const calibrationById = new Map(); // curated id -> { popularity, fans, year }
  const candidates = []; // auto albums before scoring
  let rejectedTitles = 0;
  let skippedFrench = 0;

  for (const a of chosen) {
    const disc = (artistCache[a.id] && artistCache[a.id].albums) || [];
    if (!a.curated && mostlyFrench(disc.map((al) => al.title))) { skippedFrench += 1; continue; }
    const groups = new Map(); // canonical key -> { title, year, fans, md5, genreId }
    for (const al of disc) {
      const curatedHit = al.md5 && curatedMd5.get(al.md5);
      if (curatedHit && al.fans && al.type === 'album') {
        const prev = calibrationById.get(curatedHit.id);
        if (!prev || al.fans > prev.fans) calibrationById.set(curatedHit.id, { popularity: curatedHit.popularity, fans: al.fans, year: curatedHit.year });
      }
      if (al.type !== 'album') continue;
      const year = al.release ? Number(String(al.release).slice(0, 4)) : NaN;
      if (!Number.isInteger(year) || year < 1955 || year > nowYear + 1) continue;
      if (SKIP_GENRES.has(al.genreId)) continue;
      const isSoundtrack = al.genreId === 173 || a.seedGenres.includes('Soundtrack');
      if (REJECT_TITLE_RE.test(al.title) || (!isSoundtrack && SOUNDTRACK_RE.test(al.title))) { rejectedTitles += 1; continue; }
      const title = stripEdition(al.title);
      if (!title || /^\W*$/.test(title)) continue;
      const key = normalizeKey(title);
      if (!key) continue;
      const g = groups.get(key);
      if (!g) groups.set(key, { title, year, fans: al.fans, md5: al.md5, genreId: al.genreId, deezerAlbumId: al.id, editions: 1 });
      else {
        g.editions += 1;
        g.year = Math.min(g.year, year);
        if (al.fans > g.fans) { g.fans = al.fans; g.md5 = al.md5; g.deezerAlbumId = al.id; g.genreId = al.genreId; }
        // Prefer the plainest title spelling among editions.
        if (title.length < g.title.length) g.title = title;
      }
    }
    const list = [...groups.values()]
      .filter((g) => g.md5 && g.fans > 0)
      .filter((g) => !curatedKeys.has(normArtist(a.name) + '|' + normalizeKey(g.title)) && !curatedKeys.has(normalizeKey(a.name) + '|' + normalizeKey(g.title)))
      .filter((g) => !duplicatesCurated(a.name, g.title))
      .sort((x, y) => y.fans - x.fans)
      .slice(0, args.perArtist);
    for (const g of list) {
      const mapped = DEEZER_GENRE[g.genreId];
      const genres = [];
      const curatedG = a.curated ? topGenres(curatedArtistGenres.get(normArtist(a.name)) || new Map()) : [];
      for (const x of [...curatedG, ...(mapped ? [mapped] : []), ...a.seedGenres]) {
        if (GENRES.includes(x) && !genres.includes(x) && genres.length < 3) genres.push(x);
      }
      if (!genres.length) continue;
      candidates.push({ artist: a.name, artistId: a.id, artistFans: a.nb_fan, curatedArtist: a.curated, ...g, genres });
    }
  }
  console.log(`Candidates: ${candidates.length} albums (rejected ${rejectedTitles} live/compilation/novelty titles, skipped ${skippedFrench} French-catalog artists)`);

  // Calibration: quantile-match curated fan counts to curated popularity.
  const calibration = [...calibrationById.values()];
  const recencyBoost = (year) => (nowYear - year <= 2 ? 1.5 : nowYear - year <= 4 ? 1.25 : 1);
  const calFans = calibration.map((c) => c.fans * recencyBoost(c.year)).sort((x, y) => x - y);
  const thresholds = {};
  const FLOORS = { 4: 2_500, 5: 5_000, 6: 10_000, 7: 20_000, 8: 40_000, 9: 80_000 };
  const med = (p) => {
    const v = calibration.filter((c) => c.popularity === p).map((c) => c.fans * recencyBoost(c.year)).sort((x, y) => x - y);
    return v.length ? v[Math.floor(v.length / 2)] : 0;
  };
  if (calFans.length >= 100 && [6, 7, 8, 9, 10].every((p) => med(p) > 0)) {
    // An auto album scores p when its fans sit closer to the curated p-median than to the (p-1)-median:
    // threshold(p) = geometric midpoint of adjacent medians. Never below the sanity floors.
    const m5 = med(5) || med(6) / 2;
    const medians = { 5: m5, 6: med(6), 7: med(7), 8: med(8), 9: med(9), 10: med(10) };
    for (let p = 6; p <= 9; p += 1) thresholds[p] = Math.max(FLOORS[p], Math.sqrt(medians[p - 1] * medians[p]));
    thresholds[5] = Math.max(FLOORS[5], m5 / 1.5);
    thresholds[4] = Math.max(FLOORS[4], m5 / 3);
    console.log('  curated median fans by popularity: ' + [5, 6, 7, 8, 9, 10].map((p) => `${p}:${Math.round(medians[p]).toLocaleString()}`).join('  '));
  } else {
    Object.assign(thresholds, { 4: 5_000, 5: 10_000, 6: 20_000, 7: 40_000, 8: 80_000, 9: 160_000 });
    console.log('  (not enough calibration points; using default fan thresholds)');
  }
  // Enforce monotonic thresholds.
  for (let p = 5; p <= 9; p += 1) thresholds[p] = Math.max(thresholds[p], thresholds[p - 1] * 1.2);
  console.log('Calibration points: ' + calibration.length + '; fan thresholds: ' +
    Object.entries(thresholds).map(([p, f]) => `${p}:${Math.round(f).toLocaleString()}`).join('  '));

  const scoreOf = (fans, year) => {
    const f = fans * recencyBoost(year);
    let s = 0;
    for (let p = 4; p <= 9; p += 1) if (f >= thresholds[p]) s = p;
    return s;
  };

  const scored = candidates
    .map((c) => ({ ...c, popularity: scoreOf(c.fans, c.year) }))
    .filter((c) => c.popularity >= 4)
    .sort((x, y) => (y.popularity - x.popularity) || (y.fans - x.fans))
    .slice(0, args.maxAlbums);

  /* ---- 7. Output ---- */
  const seenIds = new Set();
  const out = [];
  for (const c of scored) {
    const id = `${slug(c.artist)}--${slug(c.title)}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      title: c.title,
      artist: c.artist,
      year: c.year,
      genres: c.genres,
      popularity: c.popularity,
      aliases: [],
      curated: false,
      cover: coverUrl(c.md5),
      coverSource: 'deezer',
      deezerAlbumId: c.deezerAlbumId,
      deezerArtistId: c.artistId,
      fans: c.fans,
    });
  }
  out.sort((x, y) => x.artist.localeCompare(y.artist, undefined, { sensitivity: 'base' }) || x.year - y.year);

  const hist = (arr, f) => arr.reduce((m, a) => { const k = f(a); m[k] = (m[k] || 0) + 1; return m; }, {});
  const fmt = (o) => Object.entries(o).sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true })).map(([k, v]) => `${k}:${v}`).join('  ');
  console.log(`\n✔ ${out.length} auto albums (${requestCount} API requests)`);
  console.log('  by popularity: ' + fmt(hist(out, (a) => a.popularity)));
  console.log('  by decade:     ' + fmt(hist(out, (a) => Math.floor(a.year / 10) * 10 + 's')));
  console.log('  by genre:      ' + Object.entries(hist(out.flatMap((a) => a.genres.map((g) => ({ g }))), (x) => x.g)).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  '));

  if (args.dry) { console.log('(dry run: nothing written)'); return; }
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1) + '\n');

  const lines = [
    '# Deezer expansion report', '',
    `Generated ${new Date().toISOString()} — ${out.length} albums from ${chosen.length} artists.`, '',
    '## Fan-count thresholds (calibrated on curated albums)', '',
    '| popularity | min fans |', '|---|---|',
    ...Object.entries(thresholds).map(([p, f]) => `| ${p} | ${Math.round(f).toLocaleString()} |`), '',
    '## Top 40 auto-scored albums', '', '| score | fans | album |', '|---|---|---|',
    ...out.slice().sort((x, y) => y.fans - x.fans).slice(0, 40).map((a) => `| ${a.popularity} | ${a.fans.toLocaleString()} | ${a.artist} – ${a.title} (${a.year}) |`), '',
    '## Random 40 (eyeball for junk)', '', '| score | fans | album |', '|---|---|---|',
    ...out.slice().sort(() => Math.random() - 0.5).slice(0, 40).map((a) => `| ${a.popularity} | ${a.fans.toLocaleString()} | ${a.artist} – ${a.title} (${a.year}) |`), '',
  ];
  fs.writeFileSync(REPORT_FILE, lines.join('\n'));
  console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} and ${path.relative(ROOT, REPORT_FILE)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
