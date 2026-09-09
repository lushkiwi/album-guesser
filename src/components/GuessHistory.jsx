import { XIcon } from './Icons.jsx';

/** Wrong guesses for the current round, newest last. */
export default function GuessHistory({ guesses }) {
  if (!guesses.length) return null;

  return (
    <div className="history">
      <span className="history__label">Previous guesses</span>
      <ul>
        {guesses.map((guess) => (
          <li className="history__row" key={guess.key}>
            <span className="history__text">
              <span className="history__title">
                {guess.album ? guess.album.title : guess.text}
              </span>
              {guess.album && (
                <span className="history__meta">
                  {guess.album.artist} · {guess.album.year}
                </span>
              )}
              {!guess.album && <span className="history__meta">Not an album we know</span>}
            </span>
            <span className="history__x" aria-label="Wrong">
              <XIcon size={14} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
