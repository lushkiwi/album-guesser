import { useEffect, useRef } from 'react';
import { NextIcon } from './Icons.jsx';

/** Answer + "Next album" pill. Shown once the round is won or given up on. */
export default function RevealCard({ album, status, tries, points, onNext }) {
  const nextRef = useRef(null);

  useEffect(() => {
    if (nextRef.current) nextRef.current.focus();
  }, [album && album.id, status]);

  if (!album) return null;
  const won = status === 'won';

  return (
    <div className="reveal">
      <p className={`reveal__status reveal__status--${won ? 'won' : 'lost'}`}>
        {won ? `Correct in ${tries} ${tries === 1 ? 'try' : 'tries'}` : 'The answer was'}
      </p>
      <h2 className="reveal__title">{album.title}</h2>
      <p className="reveal__artist">{album.artist}</p>
      <p className="reveal__meta">
        {album.year} · {(album.genres || []).join(' · ')}
      </p>
      <p className="reveal__points">
        {won ? (
          <>
            <strong>+{points}</strong> points
          </>
        ) : (
          <>No points this round · streak reset</>
        )}
      </p>
      <button type="button" className="btn btn--primary btn--big" onClick={onNext} ref={nextRef}>
        <NextIcon />
        Next album
      </button>
      <p className="reveal__meta" aria-hidden="true">
        Press Enter, Space or → for the next one
      </p>
    </div>
  );
}
