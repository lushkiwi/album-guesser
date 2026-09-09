import { thumbUrl } from '../lib/images.js';

/** Spotify "now playing" bar: round info, session stats, pool size. */
export default function BottomBar({
  album,
  revealed,
  roundNumber,
  filtersSummary,
  stats,
  poolSize,
  onResetStats,
}) {
  const showCover = album && revealed;

  return (
    <footer className="bottom-bar">
      <div className="bottom-bar__now">
        {showCover ? (
          <img
            className="bottom-bar__thumb"
            src={thumbUrl(album.cover, 120)}
            alt=""
            width={52}
            height={52}
          />
        ) : (
          <span className="bottom-bar__thumb bottom-bar__thumb--empty" aria-hidden="true" />
        )}
        <span style={{ minWidth: 0 }}>
          <span className="bottom-bar__round">
            Round {roundNumber}
            {showCover ? ` · ${album.title}` : ''}
          </span>
          <span className="bottom-bar__filters">{filtersSummary}</span>
        </span>
      </div>

      <div className="bottom-bar__stats">
        <div className="stat">
          <span className="stat__value stat__value--accent">{stats.streak}</span>
          <span className="stat__label">Streak</span>
        </div>
        <div className="stat">
          <span className="stat__value">{stats.points.toLocaleString()}</span>
          <span className="stat__label">Score</span>
        </div>
        <div className="stat">
          <span className="stat__value">
            {stats.solved}/{stats.played}
          </span>
          <span className="stat__label">Solved</span>
        </div>
        <div className="stat">
          <span className="stat__value">{stats.best}</span>
          <span className="stat__label">Best streak</span>
        </div>
      </div>

      <div className="bottom-bar__right">
        <span className="bottom-bar__pool">{poolSize.toLocaleString()} albums in pool</span>
        <button type="button" className="btn-text" onClick={onResetStats}>
          Reset stats
        </button>
      </div>
    </footer>
  );
}
