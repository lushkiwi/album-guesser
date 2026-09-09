/** Spotify settings-style switch: hand-picked albums only vs. the full (auto-expanded) catalog. */
export default function CuratedToggle({ value, onChange, curatedCount, totalCount }) {
  const on = Boolean(value);
  return (
    <div className="filter-group">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="switch"
        onClick={() => onChange(!on)}
      >
        <span className="switch__text">
          <span className="switch__label">Curated only</span>
          <span className="switch__hint">
            {on
              ? `Hand-picked albums only (${curatedCount})`
              : `Hand-picked plus albums added from Deezer (${totalCount})`}
          </span>
        </span>
        <span className={`switch__track${on ? ' switch__track--on' : ''}`} aria-hidden="true">
          <span className="switch__knob" />
        </span>
      </button>
    </div>
  );
}
