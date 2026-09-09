#!/usr/bin/env node
// Correct release years of auto-expanded albums using MusicBrainz release-group first-release dates.
// Deezer's release_date is frequently the date of a digital reissue (Fleetwood Mac "Tusk" -> 2015),
// which breaks the year filter. MusicBrainz allows 1 request/second; results are cached so reruns are free.
//
// Usage: node scripts/fix-years.mjs [--input data/auto/deezer-albums.json] [--limit N] [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeKey } from './validate-albums.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_FILE = path.join(ROOT, 'data', 'auto', 'years-cache.json');
const UA = 'AlbumGuesser/1.0 (album cover guessing game; local data pipeline)';

function parseArgs(argv) {
  const a = { input: 'data/auto/deezer-albums.json', limit: null, dry: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input') { a.input = argv[i + 1]; i += 1; }
    else if (argv[i] === '--limit') { a.limit = Number(argv[i + 1]); i += 1; }
    else if (argv[i] === '--dry') a.dry = true;
  }
  return a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const normArtist = (s) => normalizeKey(String(s).replace(/\$/g, 's'));
const lucene = (s) => String(s).replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();

async function mbSearch(artist, title) {
  const q = `releasegroup:"${lucene(title)}" AND artist:"${lucene(artist)}"`;
  const url = `https://musicbrainz.org/ws/2/release-group/?query=${encodeURIComponent(q)}&fmt=json&limit=8`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (res.status === 503 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      await sleep(2000 * (attempt + 1));
    }
  }
  return null;
}

function pickYear(json, artist, title) {
  const groups = (json && json['release-groups']) || [];
  const nt = normalizeKey(title);
  const na = normArtist(artist);
  const artistOk = (g) => (g['artist-credit'] || []).some((c) => {
    const n = normArtist(c.name || (c.artist && c.artist.name) || '');
    return n === na || n === 'the' + na || na === 'the' + n || na.includes(n) && n.length >= 4;
  });
  const cands = groups
    .filter((g) => g['first-release-date'] && /^\d{4}/.test(g['first-release-date']))
    .filter((g) => (g['primary-type'] || '').toLowerCase() === 'album')
    .filter((g) => !(g['secondary-types'] || []).some((t) => /live|compilation|remix|soundtrack|demo|dj-mix|mixtape/i.test(t)))
    .filter((g) => normalizeKey(g.title) === nt && artistOk(g))
    .sort((x, y) => (y.score || 0) - (x.score || 0));
  if (!cands.length) return null;
  // The earliest first-release-date among exact matches is the original release.
  const years = cands.map((g) => Number(g['first-release-date'].slice(0, 4))).filter((y) => y >= 1940);
  return years.length ? Math.min(...years) : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(ROOT, args.input);
  const albums = readJson(inputPath, null);
  if (!Array.isArray(albums)) { console.error(`✖ cannot read ${args.input}`); process.exit(1); }
  const cache = readJson(CACHE_FILE, {});

  const todo = albums.filter((a) => !cache[a.id]).slice(0, args.limit ?? Infinity);
  console.log(`${albums.length} albums, ${Object.keys(cache).length} cached, ${todo.length} to look up (~${Math.round(todo.length / 60)} min at 1 req/s)`);

  let n = 0;
  for (const a of todo) {
    const t0 = Date.now();
    const json = await mbSearch(a.artist, a.title);
    const mbYear = json ? pickYear(json, a.artist, a.title) : null;
    cache[a.id] = { mbYear, deezerYear: a.year, checkedAt: new Date().toISOString() };
    n += 1;
    if (mbYear && mbYear !== a.year) console.log(`  ${a.artist} – ${a.title}: ${a.year} -> ${mbYear}`);
    if (n % 25 === 0) { fs.writeFileSync(CACHE_FILE, JSON.stringify(cache)); console.log(`  …${n}/${todo.length}`); }
    const elapsed = Date.now() - t0;
    if (elapsed < 1100) await sleep(1100 - elapsed);
  }
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));

  // Apply: use the MusicBrainz year when it is known and earlier than or different from Deezer's.
  let changed = 0;
  let matched = 0;
  const nowYear = new Date().getFullYear();
  for (const a of albums) {
    const c = cache[a.id];
    if (!c || !c.mbYear) continue;
    matched += 1;
    if (c.mbYear !== a.year && c.mbYear >= 1955 && c.mbYear <= nowYear + 1) { a.year = c.mbYear; changed += 1; }
  }
  console.log(`\nMusicBrainz matched ${matched}/${albums.length}; corrected ${changed} years.`);
  if (args.dry) { console.log('(dry run: input not rewritten)'); return; }
  fs.writeFileSync(inputPath, JSON.stringify(albums, null, 1) + '\n');
  console.log(`Rewrote ${args.input}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
