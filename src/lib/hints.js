/**
 * Hint sequence: year -> genres -> artist -> title blanks.
 * Pure JS: no React / DOM imports so this file can run under plain `node`.
 */

export const HINT_COUNT = 4;
export const HINT_LABELS = ['Year', 'Genre', 'Artist', 'Title'];
export const HINT_UNLOCK_TRIES = 3;

// Letters or digits in any script count as part of a word.
const isWordChar = (ch) => /[\p{L}\p{N}]/u.test(ch);

/**
 * "The Dark Side of the Moon" -> "T__ D___ S___ o_ t__ M___".
 * First letter of each word kept, remaining letters underscored, punctuation preserved.
 */
export function titleBlanks(title) {
  const text = String(title || '');
  let out = '';
  let startOfWord = true;
  for (const ch of text) {
    if (/\s/.test(ch)) {
      out += ch;
      startOfWord = true;
      continue;
    }
    if (!isWordChar(ch)) {
      out += ch; // punctuation stays visible, doesn't start a new word
      continue;
    }
    if (startOfWord) {
      out += ch;
      startOfWord = false;
    } else {
      out += '_';
    }
  }
  return out;
}

/** Returns the hint text for `index` (0-based), or null when out of range. */
export function hintFor(album, index) {
  if (!album) return null;
  switch (index) {
    case 0:
      return `Released in ${album.year}`;
    case 1:
      return `Genre: ${(album.genres || []).join(', ')}`;
    case 2:
      return `Artist: ${album.artist}`;
    case 3:
      return titleBlanks(album.title);
    default:
      return null;
  }
}

/** All hints revealed so far, as [{ label, text }]. */
export function revealedHints(album, count) {
  const out = [];
  for (let i = 0; i < Math.min(count, HINT_COUNT); i += 1) {
    const text = hintFor(album, i);
    if (text) out.push({ label: HINT_LABELS[i], text, index: i });
  }
  return out;
}
