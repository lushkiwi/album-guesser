/**
 * Plain-node sanity checks for the game libs (no test framework).
 *   node src/lib/__check__.mjs
 */
import assert from 'node:assert/strict';
import { normalize, isCorrect, searchAlbums } from './match.js';
import { buildPool, weightedPick, DIFFICULTY, describeFilters } from './pool.js';
import { hintFor, titleBlanks } from './hints.js';
import { shuffledQuadrants, visibleQuadrants, quadrantClip } from './reveal.js';

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err.message);
    process.exitCode = 1;
  }
}

/* ------------------------------------------------------------- normalize */

check('normalize: diacritics, case, spacing', () => {
  assert.equal(normalize('  Beyoncé   Lemonade '), 'beyonce lemonade');
  assert.equal(normalize('BLACK MIDI'), 'black midi');
  assert.equal(normalize('AC/DC'), 'ac dc');
});

check('normalize: "&" becomes "and"', () => {
  assert.equal(normalize('Rae Sremmurd & Friends'), 'rae sremmurd and friends');
  assert.equal(normalize('Beerbongs & Bentleys'), normalize('Beerbongs and Bentleys'));
});

check('normalize: "÷" (Ed Sheeran)', () => {
  assert.equal(normalize('÷'), 'divide');
  assert.equal(normalize('÷'), normalize('Divide'));
  assert.equal(normalize('×'), 'multiply');
});

check('normalize: "Norman F***ing Rockwell!"', () => {
  assert.equal(normalize('Norman F***ing Rockwell!'), 'norman fing rockwell');
  assert.equal(normalize('Norman F***ing Rockwell!'), normalize('norman f***ing rockwell'));
});

check("normalize: \"Sgt. Pepper's\"", () => {
  assert.equal(normalize("Sgt. Pepper's Lonely Hearts Club Band"), 'sgt peppers lonely hearts club band');
  assert.equal(normalize("Sgt. Pepper's"), normalize('sgt peppers'));
});

check('normalize: symbol-only titles fall back instead of emptying', () => {
  assert.equal(normalize('-'), '-');
  assert.equal(normalize(''), '');
  assert.equal(normalize(null), '');
});

check('normalize is idempotent', () => {
  for (const s of ['÷', "Sgt. Pepper's", 'Norman F***ing Rockwell!', 'Beyoncé']) {
    assert.equal(normalize(normalize(s)), normalize(s), s);
  }
});

/* ------------------------------------------------------------- isCorrect */

const whiteAlbum = {
  id: 'the-beatles--the-beatles',
  title: 'The Beatles',
  artist: 'The Beatles',
  year: 1968,
  genres: ['Rock'],
  popularity: 9,
  aliases: ['The White Album'],
  cover: 'x',
};
const dsotm = {
  id: 'pink-floyd--the-dark-side-of-the-moon',
  title: 'The Dark Side of the Moon',
  artist: 'Pink Floyd',
  year: 1973,
  genres: ['Rock'],
  popularity: 10,
  aliases: ['Dark Side of the Moon'],
  cover: 'x',
};

check('isCorrect: alias "The White Album" matches title "The Beatles"', () => {
  assert.equal(isCorrect('The White Album', whiteAlbum), true);
  assert.equal(isCorrect('the white album', whiteAlbum), true);
  assert.equal(isCorrect('The Beatles', whiteAlbum), true);
  assert.equal(isCorrect('Abbey Road', whiteAlbum), false);
});

check('isCorrect: artist is not required, but is tolerated', () => {
  assert.equal(isCorrect('The Dark Side of the Moon', dsotm), true);
  assert.equal(isCorrect('Pink Floyd - The Dark Side of the Moon', dsotm), true);
  assert.equal(isCorrect('The Dark Side of the Moon by Pink Floyd', dsotm), true);
  assert.equal(isCorrect('dark side of the moon', dsotm), true);
});

check('isCorrect: autocomplete picks compare album to album', () => {
  assert.equal(isCorrect(whiteAlbum, whiteAlbum), true);
  assert.equal(isCorrect({ ...whiteAlbum, id: 'other' }, whiteAlbum), true); // same names
  assert.equal(isCorrect(dsotm, whiteAlbum), false);
  assert.equal(isCorrect(null, whiteAlbum), false);
});

/* ---------------------------------------------------------------- hints */

check('titleBlanks: The Dark Side of the Moon', () => {
  assert.equal(titleBlanks('The Dark Side of the Moon'), 'T__ D___ S___ o_ t__ M___');
});

check('titleBlanks: punctuation preserved', () => {
  assert.equal(titleBlanks('DAMN.'), 'D___.');
  assert.equal(titleBlanks("Sgt. Pepper's"), "S__. P_____'_");
  assert.equal(titleBlanks('1989'), '1___');
});

check('hintFor: order is year -> genre -> artist -> blanks', () => {
  assert.equal(hintFor(dsotm, 0), 'Released in 1973');
  assert.equal(hintFor(dsotm, 1), 'Genre: Rock');
  assert.equal(hintFor(dsotm, 2), 'Artist: Pink Floyd');
  assert.equal(hintFor(dsotm, 3), 'T__ D___ S___ o_ t__ M___');
  assert.equal(hintFor(dsotm, 4), null);
});

/* ----------------------------------------------------------------- pool */

const albums = [
  { id: 'a', title: 'A', artist: 'A', year: 1969, genres: ['Rock'], popularity: 10, aliases: [], cover: 'x' },
  { id: 'b', title: 'B', artist: 'B', year: 1994, genres: ['Hip-Hop'], popularity: 8, aliases: [], cover: 'x' },
  { id: 'c', title: 'C', artist: 'C', year: 2015, genres: ['Pop', 'Rock'], popularity: 6, aliases: [], cover: 'x' },
  { id: 'd', title: 'D', artist: 'D', year: 2021, genres: ['Pop'], popularity: 4, aliases: [], cover: 'x' },
  { id: 'e', title: 'E', artist: 'E', year: 2019, genres: ['Jazz'], popularity: 9, aliases: [], cover: null },
];

const ids = (list) => list.map((a) => a.id).sort().join(',');

check('buildPool: drops albums without a cover', () => {
  const pool = buildPool(albums, { difficulty: 'mixed' });
  assert.equal(ids(pool), 'a,b,c,d');
});

check('buildPool: respects the year range', () => {
  assert.equal(ids(buildPool(albums, { difficulty: 'mixed', yearFrom: 1990, yearTo: 2016 })), 'b,c');
  assert.equal(ids(buildPool(albums, { difficulty: 'mixed', yearFrom: 2022, yearTo: 2026 })), '');
});

check('buildPool: genre filter is "any of"', () => {
  assert.equal(ids(buildPool(albums, { difficulty: 'mixed', genres: ['Rock'] })), 'a,c');
  assert.equal(ids(buildPool(albums, { difficulty: 'mixed', genres: ['Rock', 'Pop'] })), 'a,c,d');
  assert.equal(ids(buildPool(albums, { difficulty: 'mixed', genres: [] })), 'a,b,c,d');
});

check('buildPool: difficulty popularity floors', () => {
  assert.equal(ids(buildPool(albums, { difficulty: 'mainstream' })), 'a,b'); // >= 7
  assert.equal(ids(buildPool(albums, { difficulty: 'deep' })), 'c,d'); // <= 6
  assert.equal(ids(buildPool(albums, { difficulty: 'mixed' })), 'a,b,c,d');
  assert.equal(DIFFICULTY.mainstream.exponent, 3);
  assert.equal(DIFFICULTY.mixed.exponent, 2);
  assert.equal(DIFFICULTY.deep.exponent, 0);
});

check('weightedPick: never returns a seen id while unseen albums remain', () => {
  const pool = buildPool(albums, { difficulty: 'mixed' });
  const seen = new Set(['a', 'b', 'c']);
  for (let i = 0; i < 200; i += 1) {
    const pick = weightedPick(pool, seen, 'mixed');
    assert.equal(pick.id, 'd');
  }
  // Exhausted pool falls back to the whole pool rather than returning null.
  const allSeen = new Set(['a', 'b', 'c', 'd']);
  assert.ok(pool.includes(weightedPick(pool, allSeen, 'mixed')));
  assert.equal(weightedPick([], new Set(), 'mixed'), null);
});

check('weightedPick: weights follow popularity^k', () => {
  const pool = buildPool(albums, { difficulty: 'mixed' });
  // Deterministic rng: roll = 0 always picks the first candidate.
  assert.equal(weightedPick(pool, new Set(), 'mixed', () => 0).id, 'a');
  // Uniform mode: a roll just under 1 lands on the last candidate.
  assert.equal(weightedPick(pool, new Set(), 'deep', () => 0.999).id, 'd');

  // Mainstream (k=3) should hit the popularity-10 album far more often than the 8.
  const mainstream = buildPool(albums, { difficulty: 'mainstream' });
  let aCount = 0;
  let seed = 42;
  const rng = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < 2000; i += 1) {
    if (weightedPick(mainstream, new Set(), 'mainstream', rng).id === 'a') aCount += 1;
  }
  // expected share = 1000 / (1000 + 512) ~= 0.66
  assert.ok(aCount / 2000 > 0.55 && aCount / 2000 < 0.77, `share was ${aCount / 2000}`);
});

check('describeFilters: readable summary', () => {
  assert.equal(describeFilters({ difficulty: 'mixed' }), 'Mixed · All genres');
  assert.equal(
    describeFilters({ difficulty: 'deep', genres: ['Jazz'], yearFrom: 1970, yearTo: 1979 }),
    'Deep cuts · Jazz · 1970–1979',
  );
});

/* --------------------------------------------------------------- search */

const searchSet = [
  dsotm,
  whiteAlbum,
  { id: 'x', title: 'Dark Lane Demo Tapes', artist: 'Drake', year: 2020, genres: ['Hip-Hop'], popularity: 7, aliases: [], cover: 'x' },
  { id: 'y', title: 'In the Dark', artist: 'Grateful Dead', year: 1987, genres: ['Rock'], popularity: 5, aliases: [], cover: 'x' },
];

check('searchAlbums: prefix beats word-prefix beats substring beats artist', () => {
  // "Dark Lane..." and the alias "Dark Side of the Moon" are both title-prefix hits
  // (tie broken by popularity); "In the Dark" is only a word-prefix hit.
  const r = searchAlbums('dark', searchSet, 8).map((a) => a.id);
  assert.deepEqual(r, ['pink-floyd--the-dark-side-of-the-moon', 'x', 'y']);
  // Artist-only hits rank below any title hit, even a substring one.
  const artistVsTitle = [
    { id: 'artist-hit', title: 'Nothing Here', artist: 'Drake', year: 2020, genres: ['Pop'], popularity: 10, aliases: [], cover: 'x' },
    { id: 'title-substring', title: 'Songs About Drakes', artist: 'Nobody', year: 2020, genres: ['Pop'], popularity: 4, aliases: [], cover: 'x' },
  ];
  assert.deepEqual(searchAlbums('drake', artistVsTitle, 8).map((a) => a.id), ['title-substring', 'artist-hit']);
  assert.deepEqual(searchAlbums('beatles', searchSet, 8).map((a) => a.id), ['the-beatles--the-beatles']);
  assert.deepEqual(searchAlbums('white album', searchSet, 8).map((a) => a.id), ['the-beatles--the-beatles']);
  assert.deepEqual(searchAlbums('grateful', searchSet, 8).map((a) => a.id), ['y']);
  assert.deepEqual(searchAlbums('', searchSet, 8), []);
  assert.deepEqual(searchAlbums('zzzz', searchSet, 8), []);
});

check('searchAlbums: respects the limit and is stable across calls', () => {
  const once = searchAlbums('the', searchSet, 2).map((a) => a.id);
  const twice = searchAlbums('the', searchSet, 2).map((a) => a.id);
  assert.equal(once.length, 2);
  assert.deepEqual(once, twice);
});

check('buildPool: curatedOnly drops auto-expanded albums but keeps ones without the flag', () => {
  const mixed = [
    { id: 'c1', title: 'A', artist: 'X', year: 2010, genres: ['Pop'], popularity: 9, aliases: [], cover: 'x' },
    { id: 'c2', title: 'B', artist: 'X', year: 2011, genres: ['Pop'], popularity: 9, aliases: [], cover: 'x', curated: true },
    { id: 'a1', title: 'C', artist: 'Y', year: 2012, genres: ['Pop'], popularity: 9, aliases: [], cover: 'x', curated: false },
  ];
  assert.deepEqual(buildPool(mixed, { curatedOnly: false }).map((a) => a.id), ['c1', 'c2', 'a1']);
  assert.deepEqual(buildPool(mixed, { curatedOnly: true }).map((a) => a.id), ['c1', 'c2']);
});

check('reveal: one quadrant at start, +1 per wrong guess, all four once revealed', () => {
  const order = shuffledQuadrants(() => 0.99); // deterministic permutation
  assert.deepEqual([...order].sort(), [0, 1, 2, 3]);
  assert.equal(visibleQuadrants(order, 0).length, 1);
  assert.deepEqual(visibleQuadrants(order, 2), order.slice(0, 3));
  assert.equal(visibleQuadrants(order, 9).length, 4);
  assert.deepEqual(visibleQuadrants(order, 0, true), [0, 1, 2, 3]);
  assert.deepEqual(visibleQuadrants(null, 1), [0, 1]); // bad order falls back safely
  assert.equal(quadrantClip(0), 'inset(0 50% 50% 0)');
  assert.equal(quadrantClip(3), 'inset(50% 0 0 50%)');
});

if (process.exitCode) {
  console.error(`\n${passed} checks passed, some failed.`);
} else {
  console.log(`\nAll ${passed} checks passed.`);
}
