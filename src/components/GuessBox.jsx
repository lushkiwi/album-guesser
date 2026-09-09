import { useEffect, useMemo, useRef, useState } from 'react';
import { searchAlbums } from '../lib/match.js';
import { thumbUrl } from '../lib/images.js';
import { SearchIcon, XIcon } from './Icons.jsx';

const MAX_RESULTS = 8;

/**
 * Spotify-style search pill with an autocomplete dropdown over the WHOLE
 * dataset (searching only the pool would leak the active filters).
 */
export default function GuessBox({ albums, onSubmit, disabled, shakeToken, focusToken }) {
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [shaking, setShaking] = useState(false);
  const inputRef = useRef(null);

  const results = useMemo(
    () => (value.trim() ? searchAlbums(value, albums, MAX_RESULTS) : []),
    [value, albums],
  );

  // Wrong guess -> shake the pill.
  useEffect(() => {
    if (!shakeToken) return undefined;
    setShaking(true);
    const t = setTimeout(() => setShaking(false), 450);
    return () => clearTimeout(t);
  }, [shakeToken]);

  // New round -> clear + focus.
  useEffect(() => {
    setValue('');
    setOpen(false);
    setActiveIndex(-1);
    // preventScroll: focusing must not scroll the header out of view on round start.
    if (!disabled && inputRef.current) inputRef.current.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken]);

  const submit = (album) => {
    const text = value.trim();
    if (!album && !text) return;
    setValue('');
    setOpen(false);
    setActiveIndex(-1);
    onSubmit({ album: album || null, text: album ? album.title : text });
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length) {
        setOpen(true);
        setActiveIndex((i) => Math.min(i + 1, results.length - 1));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      submit(open && activeIndex >= 0 ? results[activeIndex] : null);
    } else if (event.key === 'Escape') {
      if (open) {
        setOpen(false);
        setActiveIndex(-1);
      } else {
        setValue('');
      }
    }
  };

  const showDropdown = open && !disabled && results.length > 0;

  return (
    <div className={`guessbox${shaking ? ' guessbox--shake' : ''}`}>
      <div className="guessbox__field">
        <span className="guessbox__icon">
          <SearchIcon />
        </span>
        <input
          ref={inputRef}
          className="guessbox__input"
          type="text"
          value={value}
          disabled={disabled}
          placeholder="What album is this?"
          aria-label="Guess the album"
          autoComplete="off"
          autoCorrect="off"
          spellCheck="false"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls="guess-listbox"
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `guess-option-${activeIndex}` : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
        />
        {value && (
          <button
            type="button"
            className="guessbox__clear"
            aria-label="Clear"
            // Keep focus in the input so the dropdown doesn't flicker.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setValue('');
              setActiveIndex(-1);
              if (inputRef.current) inputRef.current.focus();
            }}
          >
            <XIcon size={14} />
          </button>
        )}
      </div>

      {showDropdown && (
        <ul className="dropdown" id="guess-listbox" role="listbox">
          {results.map((album, i) => (
            <li key={album.id} role="presentation">
              <button
                type="button"
                id={`guess-option-${i}`}
                role="option"
                aria-selected={i === activeIndex}
                className={`dropdown__row${i === activeIndex ? ' dropdown__row--active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => submit(album)}
              >
                {/* Blurred on purpose: a sharp thumbnail would reveal the answer while typing. */}
                <span className="dropdown__thumb" aria-hidden="true">
                  {album.cover && (
                    <img
                      className="dropdown__thumb-img"
                      src={thumbUrl(album.cover, 56)}
                      alt=""
                      loading="lazy"
                      width={40}
                      height={40}
                    />
                  )}
                </span>
                <span className="dropdown__text">
                  <span className="dropdown__title">{album.title}</span>
                  <span className="dropdown__meta">
                    {album.artist} · {album.year}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
