import { DIFFICULTY, difficultyOf } from '../lib/pool.js';

const ORDER = ['mainstream', 'mixed', 'deep'];

/** Segmented pill control: Mainstream / Mixed / Deep cuts. */
export default function DifficultyToggle({ value, onChange }) {
  const current = difficultyOf(value);

  return (
    <div className="filter-group">
      <div className="filter-group__head">
        <span className="filter-group__label" id="difficulty-label">
          Difficulty
        </span>
      </div>
      <div className="segmented" role="radiogroup" aria-labelledby="difficulty-label">
        {ORDER.map((id) => {
          const diff = DIFFICULTY[id];
          const isOn = current.id === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={isOn}
              className={`segmented__option${isOn ? ' segmented__option--active' : ''}`}
              onClick={() => onChange(id)}
            >
              {diff.label}
            </button>
          );
        })}
      </div>
      <p className="segmented__hint">{current.hint}</p>
    </div>
  );
}
