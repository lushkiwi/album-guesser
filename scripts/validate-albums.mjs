#!/usr/bin/env node
// Validate a raw album JSON file against data/SCHEMA.md and print stats.
// Usage: node scripts/validate-albums.mjs data/raw/<file>.json [more files...]
import fs from 'node:fs';

export const GENRES = [
  'Pop', 'Hip-Hop', 'R&B', 'Soul', 'Rock', 'Indie', 'Alternative', 'Metal', 'Punk',
  'Electronic', 'Country', 'Folk', 'Jazz', 'K-Pop', 'Latin', 'Reggae', 'Soundtrack',
];

// Names for titles that are made entirely of symbols (Ed Sheeran's "÷", XXXTENTACION's "?").
const SYMBOL_NAMES = { '÷': 'divide', '×': 'multiply', '+': 'plus', '-': 'minus', '=': 'equals', '?': 'question', '!': 'exclamation', '*': 'asterisk', '¥$': 'vultures' };

export function slug(s) {
  const str = String(s);
  const out = str
    .replace(/æ/gi, 'ae').replace(/œ/gi, 'oe').replace(/ø/gi, 'o').replace(/ß/g, 'ss').replace(/ł/gi, 'l').replace(/đ/gi, 'd')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (out) return out;
  const trimmed = str.trim();
  if (SYMBOL_NAMES[trimmed]) return SYMBOL_NAMES[trimmed];
  return [...trimmed].map((c) => 'u' + c.codePointAt(0).toString(16)).join('-') || 'untitled';
}

export function normalizeKey(s) {
  return slug(s).replace(/-/g, '');
}

export function validate(albums, { fileLabel = 'input' } = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(albums)) {
    return { errors: [`${fileLabel}: top level must be an array`], warnings, stats: null };
  }
  const ids = new Map();
  const keys = new Map();
  const thisYear = new Date().getFullYear();

  albums.forEach((a, i) => {
    const where = `${fileLabel}[${i}] ${a?.artist ?? '?'} – ${a?.title ?? '?'}`;
    if (!a || typeof a !== 'object') { errors.push(`${where}: not an object`); return; }
    for (const f of ['id', 'title', 'artist', 'year', 'genres', 'popularity']) {
      if (a[f] === undefined || a[f] === null || a[f] === '') errors.push(`${where}: missing ${f}`);
    }
    if (typeof a.title !== 'string') errors.push(`${where}: title must be string`);
    if (typeof a.artist !== 'string') errors.push(`${where}: artist must be string`);
    if (!Number.isInteger(a.year) || a.year < 1940 || a.year > thisYear + 1) errors.push(`${where}: bad year ${a.year}`);
    if (!Number.isInteger(a.popularity) || a.popularity < 4 || a.popularity > 10) errors.push(`${where}: popularity must be integer 4–10 (got ${a.popularity})`);
    if (!Array.isArray(a.genres) || a.genres.length < 1 || a.genres.length > 3) errors.push(`${where}: genres must have 1–3 entries`);
    else for (const g of a.genres) if (!GENRES.includes(g)) errors.push(`${where}: unknown genre "${g}"`);
    if (a.aliases !== undefined && (!Array.isArray(a.aliases) || a.aliases.some(x => typeof x !== 'string'))) errors.push(`${where}: aliases must be string[]`);
    if (typeof a.title === 'string' && /\((deluxe|remaster|expanded|anniversary|edition)/i.test(a.title)) warnings.push(`${where}: title looks like a non-canonical edition`);

    const expectedId = `${slug(a.artist)}--${slug(a.title)}`;
    if (a.id !== expectedId) warnings.push(`${where}: id "${a.id}" should be "${expectedId}"`);
    if (ids.has(a.id)) errors.push(`${where}: duplicate id "${a.id}" (also at [${ids.get(a.id)}])`); else ids.set(a.id, i);
    const key = normalizeKey(a.artist) + '|' + normalizeKey(a.title);
    if (keys.has(key)) errors.push(`${where}: duplicate artist+title (also at [${keys.get(key)}])`); else keys.set(key, i);
  });

  const stats = { count: albums.length, byGenre: {}, byPopularity: {}, byDecade: {} };
  for (const a of albums) {
    if (!a || typeof a !== 'object') continue;
    for (const g of a.genres ?? []) stats.byGenre[g] = (stats.byGenre[g] ?? 0) + 1;
    stats.byPopularity[a.popularity] = (stats.byPopularity[a.popularity] ?? 0) + 1;
    const dec = Math.floor((a.year ?? 0) / 10) * 10;
    stats.byDecade[dec] = (stats.byDecade[dec] ?? 0) + 1;
  }
  return { errors, warnings, stats };
}

function printStats(stats) {
  const sortObj = (o) => Object.entries(o).sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
  console.log(`  albums: ${stats.count}`);
  console.log('  by popularity: ' + sortObj(stats.byPopularity).map(([k, v]) => `${k}:${v}`).join('  '));
  console.log('  by decade:     ' + sortObj(stats.byDecade).map(([k, v]) => `${k}s:${v}`).join('  '));
  console.log('  by genre:      ' + Object.entries(stats.byGenre).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  '));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  if (files.length === 0) { console.error('usage: validate-albums.mjs <file.json> [...]'); process.exit(2); }
  let failed = false;
  for (const file of files) {
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { console.error(`✖ ${file}: ${e.message}`); failed = true; continue; }
    const { errors, warnings, stats } = validate(data, { fileLabel: file });
    console.log(`${errors.length ? '✖' : '✔'} ${file}`);
    if (stats) printStats(stats);
    for (const w of warnings) console.log(`  warn: ${w}`);
    for (const e of errors) console.log(`  ERROR: ${e}`);
    if (errors.length) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
