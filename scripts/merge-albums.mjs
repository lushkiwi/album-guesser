#!/usr/bin/env node
// Merge all data/raw/*.json files into data/albums.merged.json.
// - Validates every raw file with validate() from validate-albums.mjs (exits 1 on any error).
// - Dedupes across files by normalizeKey(artist)+'|'+normalizeKey(title), unioning
//   genres (max 3, order preserved) / aliases and taking max popularity on collision.
// - Warns (does not fail) about likely near-duplicates.
// - Normalizes id -> slug(artist)+'--'+slug(title) and checks final id uniqueness.
// - Writes output sorted by artist then year, with a summary printed to stdout.
//
// Usage: node scripts/merge-albums.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate, slug, normalizeKey } from './validate-albums.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const AUTO_DIR = path.join(ROOT, 'data', 'auto'); // machine-generated albums (scripts/expand-deezer.mjs); curated always wins
const OUT_FILE = path.join(ROOT, 'data', 'albums.merged.json');

function printStats(stats) {
  const sortObj = (o) =>
    Object.entries(o).sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
  console.log(`  albums: ${stats.count}`);
  console.log('  by popularity: ' + sortObj(stats.byPopularity).map(([k, v]) => `${k}:${v}`).join('  '));
  console.log('  by decade:     ' + sortObj(stats.byDecade).map(([k, v]) => `${k}s:${v}`).join('  '));
  console.log('  by genre:      ' + Object.entries(stats.byGenre).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  '));
}

function main() {
  if (!fs.existsSync(RAW_DIR)) {
    console.error(`✖ No such directory: ${RAW_DIR}`);
    process.exit(1);
  }

  const files = fs.readdirSync(RAW_DIR)
    .filter((f) => f.toLowerCase().endsWith('.json'))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    console.error(`✖ No data/raw/*.json files found in ${RAW_DIR}`);
    process.exit(1);
  }

  console.log(`Found ${files.length} raw file(s): ${files.join(', ')}\n`);

  let anyErrors = false;
  const perFile = [];

  for (const f of files) {
    const full = path.join(RAW_DIR, f);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
      console.error(`✖ ${f}: JSON parse error: ${e.message}`);
      anyErrors = true;
      continue;
    }
    const { errors, warnings, stats } = validate(data, { fileLabel: f });
    console.log(`${errors.length ? '✖' : '✔'} ${f}`);
    if (stats) printStats(stats);
    for (const w of warnings) console.log(`  warn: ${w}`);
    for (const e of errors) console.log(`  ERROR: ${e}`);
    console.log('');
    if (errors.length) anyErrors = true;
    else perFile.push({ file: f, data });
  }

  if (anyErrors) {
    console.error('✖ Validation failed for one or more raw files. Fix the errors above before merging.');
    process.exit(1);
  }

  // ---- Merge ----
  const byKey = new Map(); // normKey -> { album, sourceFile }
  const seenList = []; // for near-dup detection: { artist, title, file }
  const nearDupNotes = [];
  let collisionCount = 0;

  for (const { file, data } of perFile) {
    for (const raw of data) {
      const album = { ...raw };
      const expectedId = `${slug(album.artist)}--${slug(album.title)}`;
      if (album.id !== expectedId) {
        console.log(`  id fix: "${album.id}" -> "${expectedId}" (${album.artist} – ${album.title}, ${file})`);
        album.id = expectedId;
      }
      if (!Array.isArray(album.aliases)) album.aliases = [];

      const key = normalizeKey(album.artist) + '|' + normalizeKey(album.title);

      if (byKey.has(key)) {
        collisionCount++;
        const entry = byKey.get(key);
        const existing = entry.album;
        console.log(
          `  collision: "${album.artist} – ${album.title}" (${file}) duplicates ` +
          `"${existing.artist} – ${existing.title}" (${entry.sourceFile}); merging into first-seen entry.`
        );
        const mergedGenres = [...existing.genres];
        for (const g of album.genres ?? []) {
          if (!mergedGenres.includes(g) && mergedGenres.length < 3) mergedGenres.push(g);
        }
        existing.genres = mergedGenres;
        existing.popularity = Math.max(existing.popularity, album.popularity);
        const mergedAliases = [...existing.aliases];
        for (const al of album.aliases ?? []) {
          if (!mergedAliases.includes(al)) mergedAliases.push(al);
        }
        existing.aliases = mergedAliases;
        continue;
      }

      byKey.set(key, { album, sourceFile: file });

      // Informational near-duplicate detection against everything kept so far.
      const na = normalizeKey(album.artist);
      const nt = normalizeKey(album.title);
      for (const other of seenList) {
        if (na === other.na && nt !== other.nt && (nt.startsWith(other.nt) || other.nt.startsWith(nt))) {
          nearDupNotes.push(
            `near-dup (title prefix, same artist): "${other.artist} – ${other.title}" (${other.file}) ` +
            `vs "${album.artist} – ${album.title}" (${file})`
          );
        }
        if (nt === other.nt && na !== other.na) {
          nearDupNotes.push(
            `near-dup (same title, different artist): "${other.artist} – ${other.title}" (${other.file}) ` +
            `vs "${album.artist} – ${album.title}" (${file})`
          );
        }
      }
      seenList.push({ artist: album.artist, title: album.title, na, nt, file });
    }
  }

  if (nearDupNotes.length) {
    console.log(`\nNear-duplicate warnings (informational, not fatal):`);
    for (const n of nearDupNotes) console.log(`  warn: ${n}`);
  }

  // ---- Auto (machine-generated) albums: added only where no curated album exists ----
  let autoAdded = 0;
  let autoSkipped = 0;
  const autoFiles = fs.existsSync(AUTO_DIR)
    ? fs.readdirSync(AUTO_DIR).filter((f) => f.endsWith('-albums.json')).sort()
    : [];
  for (const f of autoFiles) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(AUTO_DIR, f), 'utf8'));
    } catch (e) {
      console.error(`✖ auto/${f}: JSON parse error: ${e.message}`);
      process.exit(1);
    }
    const { errors } = validate(data, { fileLabel: `auto/${f}` });
    if (errors.length) {
      console.error(`✖ auto/${f} failed validation:`);
      for (const e of errors.slice(0, 20)) console.error(`  ERROR: ${e}`);
      process.exit(1);
    }
    for (const raw of data) {
      const album = { ...raw, curated: false };
      album.id = `${slug(album.artist)}--${slug(album.title)}`;
      if (!Array.isArray(album.aliases)) album.aliases = [];
      const key = normalizeKey(album.artist) + '|' + normalizeKey(album.title);
      if (byKey.has(key)) { autoSkipped++; continue; }
      byKey.set(key, { album, sourceFile: `auto/${f}` });
      autoAdded++;
    }
    console.log(`auto/${f}: ${data.length} albums, ${autoAdded} added, ${autoSkipped} skipped (curated version exists)`);
  }

  const merged = [...byKey.values()].map((e) => e.album);

  // sort by artist then year (then title for stability)
  merged.sort((a, b) => {
    const artistCmp = a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base', numeric: true });
    if (artistCmp !== 0) return artistCmp;
    if (a.year !== b.year) return a.year - b.year;
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });

  // Final sanity check (also catches duplicate ids that could arise from id normalization
  // colliding two previously-distinct keys, e.g. punctuation-only differences).
  const { errors: finalErrors, warnings: finalWarnings, stats } = validate(merged, { fileLabel: 'merged' });
  for (const w of finalWarnings) console.log(`  warn (merged): ${w}`);
  if (finalErrors.length) {
    console.error('\n✖ Merged dataset failed validation:');
    for (const e of finalErrors) console.error(`  ERROR: ${e}`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(merged, null, 2) + '\n');

  console.log(`\n✔ Wrote ${merged.length} albums to ${path.relative(ROOT, OUT_FILE)}`);
  console.log(`  curated: ${merged.filter((a) => a.curated !== false).length}  auto: ${merged.filter((a) => a.curated === false).length}`);
  console.log(`  collisions merged: ${collisionCount}`);
  console.log(`  near-dup warnings: ${nearDupNotes.length}`);
  console.log('\nSummary:');
  printStats(stats);

  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
