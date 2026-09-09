import GenreChips from './GenreChips.jsx';
import YearRange from './YearRange.jsx';
import DifficultyToggle from './DifficultyToggle.jsx';
import CuratedToggle from './CuratedToggle.jsx';
import { ChevronIcon, FilterIcon } from './Icons.jsx';
import { DEFAULT_FILTERS } from '../lib/pool.js';

/** Spotify "Your Library"-style filter panel. Collapses to a drawer below 900px. */
export default function Sidebar({
  filters, onChange, poolSize, curatedCount, totalCount, collapsed, onToggleCollapsed,
}) {
  const patch = (partial) => onChange({ ...filters, ...partial });
  const isDefault =
    filters.genres.length === 0 &&
    filters.yearFrom === DEFAULT_FILTERS.yearFrom &&
    filters.yearTo === DEFAULT_FILTERS.yearTo &&
    filters.difficulty === DEFAULT_FILTERS.difficulty &&
    !filters.curatedOnly;

  return (
    <>
      <button
        type="button"
        className="filters-toggle"
        aria-expanded={!collapsed}
        onClick={onToggleCollapsed}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <FilterIcon />
          Filters
          <span style={{ color: 'var(--text-subdued)', fontWeight: 500 }}>
            {poolSize} albums
          </span>
        </span>
        <ChevronIcon up={!collapsed} />
      </button>

      <aside
        className={`panel sidebar${collapsed ? ' sidebar--collapsed' : ''}`}
        aria-label="Filters"
      >
        <div className="sidebar__inner">
          <div className="sidebar__head">
            <h2 className="sidebar__title">
              <FilterIcon size={18} />
              Filters
            </h2>
            {!isDefault && (
              <button
                type="button"
                className="btn-text"
                onClick={() => onChange({ ...DEFAULT_FILTERS })}
              >
                Reset
              </button>
            )}
          </div>

          <DifficultyToggle
            value={filters.difficulty}
            onChange={(difficulty) => patch({ difficulty })}
          />

          {totalCount > curatedCount && (
            <CuratedToggle
              value={filters.curatedOnly}
              onChange={(curatedOnly) => patch({ curatedOnly })}
              curatedCount={curatedCount}
              totalCount={totalCount}
            />
          )}

          <GenreChips selected={filters.genres} onChange={(genres) => patch({ genres })} />

          <YearRange
            from={filters.yearFrom}
            to={filters.yearTo}
            onChange={(yearFrom, yearTo) => patch({ yearFrom, yearTo })}
          />

          <div className="pool-count">
            <span
              className={`pool-count__value${poolSize === 0 ? ' pool-count__value--empty' : ''}`}
            >
              {poolSize} {poolSize === 1 ? 'album' : 'albums'} in pool
            </span>
            <span className="pool-count__note">
              {poolSize === 0
                ? 'Nothing matches these filters — loosen them to keep playing.'
                : 'Albums that match your filters and have cover art.'}
            </span>
          </div>
        </div>
      </aside>
    </>
  );
}
