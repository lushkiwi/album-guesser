import { HINT_COUNT, HINT_UNLOCK_TRIES, revealedHints } from '../lib/hints.js';
import { BulbIcon } from './Icons.jsx';

/** Hint button + the hints revealed so far. */
export default function HintPanel({ album, tries, hintsRevealed, onReveal, locked, children }) {
  const unlocked = tries >= HINT_UNLOCK_TRIES;
  const exhausted = hintsRevealed >= HINT_COUNT;
  const disabled = locked || !unlocked || exhausted;

  let tooltip = `Reveal hint ${hintsRevealed + 1} of ${HINT_COUNT} (−15 points)`;
  if (!unlocked) tooltip = `Unlocks after ${HINT_UNLOCK_TRIES} tries`;
  else if (exhausted) tooltip = 'No more hints';

  const hints = album ? revealedHints(album, hintsRevealed) : [];

  return (
    <div className="hints">
      <div className="game__actions">
        <span className="tooltip-wrap" title={tooltip}>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={disabled}
            onClick={onReveal}
          >
            <BulbIcon />
            {exhausted ? 'No more hints' : 'Hint'}
            {!exhausted && unlocked && (
              <span style={{ color: 'var(--text-subdued)', fontWeight: 500 }}>
                {hintsRevealed}/{HINT_COUNT}
              </span>
            )}
          </button>
        </span>
        {children}
      </div>

      {hints.length > 0 && (
        <ul className="hints__list">
          {hints.map((hint) => (
            <li className="hint" key={hint.index}>
              <span className="hint__label">{hint.label}</span>
              <span
                className={`hint__text${hint.index === 3 ? ' hint__text--blanks' : ''}`}
              >
                {hint.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
