import { useEffect, useState } from 'react';

/** Big centered album cover with a shimmer skeleton and a fade-in on load. */
export default function CoverCard({ album, onError }) {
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

  return (
    <div className="cover">
      {status === 'loading' && <div className="cover__skeleton" />}
      {status === 'error' && <div className="cover__error">Cover art didn’t load</div>}
      <img
        key={album.id}
        className={`cover__img${status === 'loaded' ? ' cover__img--loaded' : ''}`}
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
    </div>
  );
}
