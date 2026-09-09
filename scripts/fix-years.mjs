#!/usr/bin/env node
// Correct release years of auto-expanded albums. Deezer's release_date is frequently the date of a
// digital reissue (Fleetwood Mac "Tusk" -> 2015), which breaks the year filter.
//
// Sources, in order of trust:
//   1. MusicBrainz release-group first-release-date (per-album search; accurate but the search
//      backend slows to ~10 requests/min under sustained use, so it is opt-in via --mb).
//   2. iTunes Search: ONE request per artist returns their whole discography with releaseDate;
//      the earliest date among entries whose title matches ours is the original release.
// Both are cached under data/auto/, so reruns only fetch what is missing.
//
// Usage: node scripts/fix-years.mjs [--input data/auto/deezer-albums.json] [--mb] [--limit N] [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeKey } from './validate-albums.mjs';
import { stripEdition } from './expand-deezer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const YEARS_CACHE = path.join(ROOT, 'data', 'auto', 'years-cache.json');
const ITUNES_CACHE = path.join(ROOT, 'data', 'auto', 'itunes-artist-cache.json');
const UA = 'AlbumGuesser/1.0 (album cover guessing game; local data pipeline)';

function parseArgs(argv) {
  const a = { input: 'data/auto/deezer-albums.json', limit: null, dry: false, mb: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input') { a.input = argv[i + 1]; i += 1; }
    else if (argv[i] === '--limit') { a.limit = Number(argv[i + 1]); i += 1; }
    else if (argv[i] === '--dry') a.dry = true;
    else if (argv[i] === '--mb') a.mb = true;
  }
  return a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const normArtist = (s) => normalizeKey(String(s).replace(/\$/g, 's').replace(/¥/g, 'y'));
const artistEq = (x, y) => { const a = normArtist(x); const b = normArtist(y); return a === b || a === 'the' + b || b === 'the' + a; };
const lucene = (s) => String(s).replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();

/* ------------------------------------------------------------- iTunes */

async function itunesArtistAlbums(artist) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(artist)}&entity=album&attribute=artistTerm&limit=200&country=US`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (res.status === 403 || res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      return (json.results || [])
        .filter((r) => r.wrapperType === 'collection' && r.collectionType === 'Album' && r.releaseDate)
        .map((r) => ({ artist: r.artistName, title: r.collectionName, year: Number(String(r.releaseDate).slice(0, 4)) }));
    } catch (e) {
      const wait = /403|429/.test(e.message) ? 60000 : 5000 * (attempt + 1);
      console.log(`  ! iTunes ${e.message} for "${artist}", waiting ${wait / 1000}s`);
      await sleep(wait);
    }
  }
  return null;
}

function itunesYearFor(album, discography) {
  const nt = normalizeKey(stripEdition(album.title));
  const years = discography
    .filter((d) => artistEq(d.artist, album.artist) && normalizeKey(stripEdition(d.title)) === nt)
    .map((d) => d.year)
    .filter((y) => y >= 1940);
  return years.length ? Math.min(...years) : null;
}

/* -------------------------------------------------------- MusicBrainz */

async function mbSearch(artist, title) {
  const q = `releasegroup:"${lucene(title)}" AND artist:"${lucene(artist)}"`;
  const url = `https://musicbrainz.org/ws/2/release-group/?query=${encodeURIComponent(q)}&fmt=json&limit=8`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(45000) });
      if (res.status === 503 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) return { failed: true };
      return { json: await res.json() };
    } catch {
      await sleep(3000 * (attempt + 1));
    }
  }
  return { failed: true };
}

function mbPickYear(json, artist, title) {
  const groups = (json && json['release-groups']) || [];
  const nt = normalizeKey(title);
  const cands = groups
    .filter((g) => g['first-release-date'] && /^\d{4}/.test(g['first-release-date']))
    .filter((g) => (g['primary-type'] || '').toLowerCase() === 'album')
    .filter((g) => !(g['secondary-types'] || []).some((t) => /live|compilation|remix|soundtrack|demo|dj-mix|mixtape/i.test(t)))
    .filter((g) => normalizeKey(g.title) === nt && (g['artist-credit'] || []).some((c) => artistEq(c.name || (c.artist && c.artist.name) || '', artist)));
  const years = cands.map((g) => Number(g['first-release-date'].slice(0, 4))).filter((y) => y >= 1940);
  return years.length ? Math.min(...years) : null;
}

/* ---------------------------------------------------------------- main */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(ROOT, args.input);
  const albums = readJson(inputPath, null);
  if (!Array.isArray(albums)) { console.error(`✖ cannot read ${args.input}`); process.exit(1); }
  const years = readJson(YEARS_CACHE, {});
  const itunes = readJson(ITUNES_CACHE, {});

  /* ---- iTunes: one request per artist ---- */
  const artists = [...new Set(albums.map((a) => a.artist))];
  const missing = artists.filter((n) => !Array.isArray(itunes[n])).slice(0, args.limit ?? Infinity);
  console.log(`${albums.length} albums by ${artists.length} artists; ${missing.length} artist discographies to fetch from iTunes (~${Math.ceil(missing.length * 3.3 / 60)} min)`);
  let n = 0;
  for (const name of missing) {
    const t0 = Date.now();
    const disc = await itunesArtistAlbums(name);
    if (disc) itunes[name] = disc;
    n += 1;
    if (n % 25 === 0) { fs.writeFileSync(ITUNES_CACHE, JSON.stringify(itunes)); console.log(`  …${n}/${missing.length} artists`); }
    const rest = 3300 - (Date.now() - t0);
    if (rest > 0) await sleep(rest);
  }
  fs.writeFileSync(ITUNES_CACHE, JSON.stringify(itunes));

  for (const a of albums) {
    const disc = itunes[a.artist];
    const entry = years[a.id] || { deezerYear: a.year };
    if (Array.isArray(disc)) entry.itunesYear = itunesYearFor(a, disc);
    years[a.id] = entry;
  }

  /* ---- MusicBrainz (opt-in): per-album search for what iTunes could not place ---- */
  if (args.mb) {
    const todo = albums.filter((a) => { const e = years[a.id]; return e && e.mbYear === undefined || (e && e.mbYear === null && e.mbFailed); });
    console.log(`MusicBrainz: ${todo.length} albums to search (slow: ~10/min)`);
    let m = 0;
    for (const a of todo) {
      const t0 = Date.now();
      const { json, failed } = await mbSearch(a.artist, a.title);
      const e = years[a.id];
      if (failed) e.mbFailed = true; // retried next run, never treated as a definitive miss
      else { e.mbYear = mbPickYear(json, a.artist, a.title); delete e.mbFailed; }
      m += 1;
      if (m % 25 === 0) { fs.writeFileSync(YEARS_CACHE, JSON.stringify(years)); console.log(`  …${m}/${todo.length}`); }
      const rest = 1100 - (Date.now() - t0);
      if (rest > 0) await sleep(rest);
    }
  }
  fs.writeFileSync(YEARS_CACHE, JSON.stringify(years));

  /* ---- Apply ---- */
  const nowYear = new Date().getFullYear();
  let changed = 0;
  let placed = 0;
  const bySource = { musicbrainz: 0, itunes: 0 };
  for (const a of albums) {
    const e = years[a.id];
    if (!e) continue;
    const deezer = e.deezerYear ?? a.year;
    let best = null;
    let src = null;
    if (e.mbYear) { best = e.mbYear; src = 'musicbrainz'; }
    if (e.itunesYear && (!best || e.itunesYear < best)) { best = e.itunesYear; src = 'itunes'; }
    if (!best) continue;
    placed += 1;
    bySource[src] += 1;
    // Only move the year when the source is earlier than Deezer's (reissue) or clearly different.
    if (best !== a.year && best >= 1955 && best <= nowYear + 1) {
      a.year = Math.min(best, deezer);
      changed += 1;
    }
  }
  console.log(`\nYears placed for ${placed}/${albums.length} albums (musicbrainz ${bySource.musicbrainz}, itunes ${bySource.itunes}); corrected ${changed}.`);
  if (args.dry) { console.log('(dry run: input not rewritten)'); return; }
  fs.writeFileSync(inputPath, JSON.stringify(albums, null, 1) + '\n');
  console.log(`Rewrote ${args.input}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
