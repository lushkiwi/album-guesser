import { DECADES, YEAR_MAX, YEAR_MIN } from '../lib/pool.js';

const pct = (year) => ((year - YEAR_MIN) / (YEAR_MAX - YEAR_MIN)) * 100;

/**
 * Dual-handle year slider: two overlapping <input type=range> styled like
 * Spotify's progress bar (4px #4d4d4d track, white fill, 12px white knob).
 */
export default function YearRange({ from, to, onChange }) {
  const isDefault = from === YEAR_MIN && to === YEAR_MAX;

  const setFrom = (value) => onChange(Math.min(value, to), to);
  const setTo = (value) => onChange(from, Math.max(value, from));

  const activeDecade = DECADES.find((d) => d.from === from && d.to === to);

  return (
    <div className="filter-group">
      <div className="filter-group__head">
        <span className="filter-group__label" id="year-label">
          Years
        </span>
        {!isDefault && (
          <button
            type="button"
            className="btn-text"
            onClick={() => onChange(YEAR_MIN, YEAR_MAX)}
          >
            All years
          </button>
        )}
      </div>

      <div className="year-range">
        <div className="year-range__values">
          <span>{from}</span>
          <span>{to}</span>
        </div>

        <div className="range">
          <div className="range__track" />
          <div
            className="range__fill"
            style={{ left: `${pct(from)}%`, width: `${Math.max(0, pct(to) - pct(from))}%` }}
          />
          <input
            className="range__input"
            type="range"
            min={YEAR_MIN}
            max={YEAR_MAX}
            value={from}
            aria-label="Earliest year"
            // Keep the lower knob reachable when both sit at the right edge.
            style={{ zIndex: from > YEAR_MAX - 6 ? 4 : 3 }}
            onChange={(e) => setFrom(Number(e.target.value))}
          />
          <input
            className="range__input"
            type="range"
            min={YEAR_MIN}
            max={YEAR_MAX}
            value={to}
            aria-label="Latest year"
            style={{ zIndex: 3 }}
            onChange={(e) => setTo(Number(e.target.value))}
          />
        </div>

        <div className="chips" role="group" aria-labelledby="year-label">
          {DECADES.map((decade) => {
            const isOn = activeDecade === decade;
            return (
              <button
                key={decade.label}
                type="button"
                className={`chip chip--sm${isOn ? ' chip--selected' : ''}`}
                aria-pressed={isOn}
                onClick={() =>
                  isOn ? onChange(YEAR_MIN, YEAR_MAX) : onChange(decade.from, decade.to)
                }
              >
                {decade.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
