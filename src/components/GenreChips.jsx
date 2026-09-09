import { GENRES } from '../lib/pool.js';

/** Multi-select genre chips. No selection = every genre is in play. */
export default function GenreChips({ selected, onChange }) {
  const toggle = (genre) => {
    onChange(
      selected.includes(genre) ? selected.filter((g) => g !== genre) : [...selected, genre],
    );
  };

  return (
    <div className="filter-group">
      <div className="filter-group__head">
        <span className="filter-group__label" id="genre-label">
          Genres
        </span>
        {selected.length > 0 && (
          <button type="button" className="btn-text" onClick={() => onChange([])}>
            Clear
          </button>
        )}
      </div>
      <div className="chips" role="group" aria-labelledby="genre-label">
        {GENRES.map((genre) => {
          const isOn = selected.includes(genre);
          return (
            <button
              key={genre}
              type="button"
              className={`chip${isOn ? ' chip--selected' : ''}`}
              aria-pressed={isOn}
              onClick={() => toggle(genre)}
            >
              {genre}
            </button>
          );
        })}
      </div>
    </div>
  );
}
