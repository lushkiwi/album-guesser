import { useEffect, useState } from 'react';
import { quadrantClip } from '../lib/reveal.js';

const QUADRANTS = [0, 1, 2, 3];

/**
 * Big centered album cover. A blurred copy of the cover sits underneath; sharp copies clipped to
 * each revealed quadrant fade in on top. Shimmer skeleton while loading.
 */
export default function CoverCard({ album, visible = QUADRANTS, onError }) {
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    setStatus('loading');
  }, [album && album.id]);

  if (!album) {
    return (
      <div className="cover">
        <div className="cover__skeleton" />
      </div>
    );
  }

  const loaded = status === 'loaded';
  const shown = new Set(visible);

  return (
    <div className="cover" aria-label={`Album cover, ${shown.size} of 4 quadrants revealed`}>
      {status === 'loading' && <div className="cover__skeleton" />}
      {status === 'error' && <div className="cover__error">Cover art didn’t load</div>}
      <img
        key={album.id}
        className={`cover__img cover__img--blur${loaded ? ' cover__img--loaded' : ''}`}
        src={album.cover}
        alt="Album cover to guess"
        draggable="false"
        decoding="async"
        onLoad={() => setStatus('loaded')}
        onError={() => {
          setStatus('error');
          if (onError) onError(album);
        }}
      />
      {loaded &&
        QUADRANTS.map((q) => (
          <img
            key={`${album.id}-${q}`}
            className={`cover__quad${shown.has(q) ? ' cover__quad--on' : ''}`}
            src={album.cover}
            alt=""
            aria-hidden="true"
            draggable="false"
            style={{ clipPath: quadrantClip(q) }}
          />
        ))}
    </div>
  );
}
