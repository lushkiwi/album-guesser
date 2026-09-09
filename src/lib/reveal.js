/**
 * Progressive cover reveal: one quadrant is sharp at the start of a round, and every wrong guess
 * unblurs one more, so the whole cover is visible after 3 misses (when hints unlock).
 * Pure JS: no React / DOM imports so this file can run under plain `node`.
 */

export const QUADRANT_COUNT = 4;

// Quadrant ids: 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right.
const ALL = [0, 1, 2, 3];

/** Random order in which quadrants get revealed this round (Fisher–Yates; `rng` injectable). */
export function shuffledQuadrants(rng = Math.random) {
  const order = ALL.slice();
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Quadrants that should be sharp given the round's reveal order and number of wrong guesses. */
export function visibleQuadrants(order, tries, revealed = false) {
  if (revealed) return ALL.slice();
  const safeOrder = Array.isArray(order) && order.length === QUADRANT_COUNT ? order : ALL;
  const count = Math.min(QUADRANT_COUNT, 1 + Math.max(0, Number(tries) || 0));
  return safeOrder.slice(0, count);
}

/** CSS clip-path that keeps only the given quadrant of a full-size image. */
export function quadrantClip(q) {
  const top = q < 2 ? '0' : '50%';
  const bottom = q < 2 ? '50%' : '0';
  const left = q % 2 === 0 ? '0' : '50%';
  const right = q % 2 === 0 ? '50%' : '0';
  return `inset(${top} ${right} ${bottom} ${left})`;
}
