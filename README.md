# Album Guesser

**Play it: [album-guesser.vercel.app](https://album-guesser.vercel.app)**

A music-trivia game in the style of a streaming app: you see a blurred album cover and guess the
album. A quarter of the cover starts sharp, and each wrong guess reveals another quarter. Rounds
never run out. The catalog holds about 3,650 studio albums by 650+ artists, from 1955 to today.
You can filter it by 17 genres, by year range, and by three difficulty levels. The picker favors
the albums people actually recognize.

## How it works

- **Data:** about 750 albums are hand-curated with a popularity score out of 10. Another
  ~2,900 come from Deezer's public API: the script follows related artists and scores each album
  by its Deezer fan count, matched to the curated scores. Release years are checked against
  iTunes (and optionally MusicBrainz), because Deezer often lists the date of a digital reissue.
- **Covers:** art is looked up offline (Deezer first, iTunes as fallback) and loaded straight
  from their CDNs at runtime. The repo stores only the URLs, never the images.
- **Game logic:** the next album is picked with weight `popularity ^ exponent`, and no album
  repeats until the pool runs out. A guess counts if it matches the title or one of its
  aliases, ignoring case, accents, punctuation and `&` versus `and`. Hints unlock after 3 tries.
- **Stack:** a static site built with Vite and React 18 and plain CSS. It has no backend, and
  nothing calls an API or needs a key at runtime.

Architecture, game rules and the UI theme are specified in [PLAN.md](./PLAN.md).

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # -> dist/ (base is './', so it works from any static path)
npm run preview    # serve the production build
npm run check      # sanity checks for match.js / pool.js / hints.js (plain node, no test framework)
```

Node 22. Dependencies are only `react`, `react-dom`, `vite`, `@vitejs/plugin-react`.

## How the data gets here

The app imports one file: `src/data/albums.json`. It is **generated**, not hand-edited — see
PLAN.md §2 and `data/SCHEMA.md`:

```
data/raw/*.json           hand-curated albums (id, title, artist, year, genres, popularity, aliases)
  -> scripts/merge-albums.mjs   -> data/albums.merged.json      (merged + deduped)
  -> scripts/resolve-art.mjs    -> src/data/albums.json         (adds cover + coverSource)
```

Cover art is resolved offline (Deezer first, iTunes as fallback) and hot-linked from those CDNs at
runtime. Every album in `src/data/albums.json` has the shape
`{ id, title, artist, year, genres[], popularity, aliases[], cover, coverSource }`;
albums whose `cover` is `null` are dropped from the playable pool.

To add albums: append entries to a file in `data/raw/` (or add a new file), then

```bash
npm run data:validate   # schema check + stats for every raw file
npm run data            # merge -> resolve covers -> src/data/albums.json
npm run data:art -- --retry-low     # re-check albums whose cover match was low-confidence or missing
npm run data:art -- --only <id>,<id> --force   # redo specific albums
```

### Growing the catalog automatically

`scripts/expand-deezer.mjs` pulls extra albums from Deezer's public API (no key) and writes them to
`data/auto/deezer-albums.json`, which the merge step reads after the curated files:

```bash
npm run data:expand     # ~5 min: curated artists + related artists -> discographies -> scored albums
npm run data:years      # ~35 min: fix reissue years (one iTunes request per artist; --mb adds MusicBrainz)
npm run data            # merge (curated always wins on collision) -> covers -> src/data/albums.json
```

Deezer's release dates are often the date of a digital reissue (it lists Fleetwood Mac's *Tusk*
as 2015), so `scripts/fix-years.mjs` replaces them with the earliest release date found in the
artist's iTunes discography, or MusicBrainz's first-release date when available. Both are cached in
`data/auto/`.

How an auto album gets its score: Deezer reports a fan count per album. The script looks up the
fan counts of the curated albums it encounters, matches quantiles between those and the curated
popularity scores, and uses the resulting thresholds to score new albums 4–9 (a 10 is always a
human call). Recent releases get a small boost because fans accumulate over time. Studio albums
only: live, remix, karaoke, compilation and holiday titles are rejected and editions are collapsed
to the original release (earliest year, plainest title). Auto albums carry `curated: false`; the
sidebar's **Curated only** switch hides them. Tune with `--max-artists`, `--min-artist-fans`,
`--per-artist`, `--max-albums`; `data/auto/deezer-report.md` shows the thresholds and samples.

The resolver caches lookups in `data/art-cache.json`, so reruns only hit the APIs for new albums.
`data/art-report.md` lists unresolved and low-confidence matches to eyeball; put manual fixes in
`data/art-overrides.json` (`{ "<id>": { "cover": "https://..." } }`, or a `query` / `deezerAlbumId` /
`itunesCollectionId` override) and rerun. No frontend change is needed when the data changes.

## Where the game logic lives

| File | What it owns |
|------|--------------|
| `src/lib/pool.js` | `GENRES` (the 17-genre taxonomy), `DECADES`, `YEAR_MIN/MAX`, **`DIFFICULTY`** (popularity floors + weight exponents), `buildPool()` (genre / year / difficulty / has-cover filtering), `weightedPick()` (weight = `popularity ^ exponent`, never repeats an id until the pool is exhausted) |
| `src/lib/match.js` | `normalize()` (lowercase, strip diacritics, `&` → `and`, `÷` → `divide`, drop punctuation), `isCorrect()` (title or alias; artist optional, `artist - title` / `title by artist` tolerated), `searchAlbums()` (autocomplete ranking, normalized fields cached per dataset) |
| `src/lib/hints.js` | Hint order: year → genres → artist → `titleBlanks()` |
| `src/lib/storage.js` | `try/catch`-wrapped localStorage (filters + session stats) |
| `src/App.jsx` | Round state machine `{ status, album, tries, hintsRevealed, guesses }`, scoring, stats |

Tuning knobs:

- **Difficulty weights / popularity floors** — `DIFFICULTY` in `src/lib/pool.js`.
- **Genres and decade chips** — `GENRES` / `DECADES` in `src/lib/pool.js` (must match `data/SCHEMA.md`).
- **Scoring** — `max(10, 100 − 20 × (tries − 1) − 15 × hints)` in `handleGuess()` in `src/App.jsx`.
- **Theme** — CSS variables in `src/styles/tokens.css`.

## Hosting

The build in `dist/` is a plain static site, so any static host works for free: Cloudflare Pages,
Vercel, Netlify or GitHub Pages (build command `npm run build`, output `dist`, `base` is already
`'./'`). Cover images are hot-linked from Deezer's and Apple's CDNs, which is what their public
APIs are for; the app drops any cover that fails to load at runtime and never stores the images
itself. There is no reason to copy covers into object storage (Supabase, S3): it adds a download
pipeline, egress cost and a licensing question for artwork you don't own, and gains nothing over
the CDN. Supabase becomes useful only for features that need a backend, such as leaderboards, a
daily challenge, or synced stats.

## Playing

- A round starts with one random quarter of the cover sharp and the rest blurred. Every wrong
  guess reveals another quarter, so the full cover is visible after 3 misses (`src/lib/reveal.js`).
- Type a guess; the autocomplete searches the **whole** dataset (searching only the pool would leak
  the filters). Its thumbnails are blurred so results can't spoil the answer. ↑/↓ to move, Enter
  to submit, Esc to close.
- The Hint button unlocks after 3 tries and reveals 4 hints in order (−15 points each).
- Give up reveals the answer, scores 0 and resets the streak.
- When the answer is showing, Enter / Space / → loads the next album.
- Filters, difficulty and session stats persist in localStorage; "Reset stats" clears the stats.
