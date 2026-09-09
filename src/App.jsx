import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import albums from './data/albums.json';

import Sidebar from './components/Sidebar.jsx';
import Header from './components/Header.jsx';
import CoverCard from './components/CoverCard.jsx';
import GuessBox from './components/GuessBox.jsx';
import GuessHistory from './components/GuessHistory.jsx';
import HintPanel from './components/HintPanel.jsx';
import RevealCard from './components/RevealCard.jsx';
import BottomBar from './components/BottomBar.jsx';
import Toast, { Confetti } from './components/Toast.jsx';
import { FlagIcon } from './components/Icons.jsx';

import { isCorrect } from './lib/match.js';
import {
  DEFAULT_FILTERS,
  DIFFICULTY,
  GENRES,
  YEAR_MAX,
  YEAR_MIN,
  buildPool,
  describeFilters,
  difficultyOf,
  weightedPick,
} from './lib/pool.js';
import { HINT_COUNT } from './lib/hints.js';
import { QUADRANT_COUNT, shuffledQuadrants, visibleQuadrants } from './lib/reveal.js';
import { KEYS, loadJSON, saveJSON } from './lib/storage.js';

const EMPTY_STATS = { solved: 0, played: 0, streak: 0, best: 0, points: 0 };
const NEW_ROUND = {
  status: 'playing', album: null, tries: 0, hintsRevealed: 0, guesses: [], points: 0, quadrantOrder: [0, 1, 2, 3],
};

const clampYear = (value, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(YEAR_MAX, Math.max(YEAR_MIN, Math.round(n)));
};

function loadFilters() {
  const saved = loadJSON(KEYS.filters, null);
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_FILTERS };
  const yearFrom = clampYear(saved.yearFrom, YEAR_MIN);
  const yearTo = clampYear(saved.yearTo, YEAR_MAX);
  return {
    genres: Array.isArray(saved.genres) ? saved.genres.filter((g) => GENRES.includes(g)) : [],
    yearFrom: Math.min(yearFrom, yearTo),
    yearTo: Math.max(yearFrom, yearTo),
    difficulty: DIFFICULTY[saved.difficulty] ? saved.difficulty : DEFAULT_FILTERS.difficulty,
    curatedOnly: Boolean(saved.curatedOnly),
  };
}

const CURATED_COUNT = albums.filter((a) => a.cover && a.curated !== false).length;
const TOTAL_COUNT = albums.filter((a) => a.cover).length;

function loadStats() {
  const saved = loadJSON(KEYS.stats, null);
  if (!saved || typeof saved !== 'object') return { ...EMPTY_STATS };
  const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
  return {
    solved: num(saved.solved),
    played: num(saved.played),
    streak: num(saved.streak),
    best: num(saved.best),
    points: num(saved.points),
  };
}

export default function App() {
  const [filters, setFilters] = useState(loadFilters);
  const [stats, setStats] = useState(loadStats);
  const [round, setRound] = useState(NEW_ROUND);
  const [roundNumber, setRoundNumber] = useState(1);
  const [toast, setToast] = useState(null);
  const [shakeToken, setShakeToken] = useState(0);
  const [confettiToken, setConfettiToken] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 900,
  );

  const seenRef = useRef(new Set());
  // Covers that failed to load this session (hot-linked CDN images can rot); excluded from the pool.
  const [brokenIds, setBrokenIds] = useState(() => new Set());

  const pool = useMemo(
    () => buildPool(albums, filters).filter((a) => !brokenIds.has(a.id)),
    [filters, brokenIds],
  );
  const filtersSummary = useMemo(() => describeFilters(filters), [filters]);
  const difficulty = difficultyOf(filters.difficulty);

  useEffect(() => {
    saveJSON(KEYS.filters, filters);
  }, [filters]);

  useEffect(() => {
    saveJSON(KEYS.stats, stats);
  }, [stats]);

  /* ------------------------------------------------------------ rounds */

  const startRound = useCallback(() => {
    if (!pool.length) {
      setRound({ ...NEW_ROUND });
      return;
    }
    const unseen = pool.filter((a) => !seenRef.current.has(a.id));
    if (unseen.length === 0) seenRef.current = new Set(); // pool exhausted -> start over
    const album = weightedPick(pool, seenRef.current, filters.difficulty);
    if (album) seenRef.current.add(album.id);
    setRound({ ...NEW_ROUND, album, quadrantOrder: shuffledQuadrants() });
  }, [pool, filters.difficulty]);

  // Start the first round, and recover if the pool was empty when we tried before.
  useEffect(() => {
    if (!round.album && pool.length) startRound();
  }, [round.album, pool, startRound]);

  // Warm the browser cache with a plausible next cover.
  useEffect(() => {
    if (!pool.length || typeof Image === 'undefined') return;
    const candidate = weightedPick(pool, seenRef.current, filters.difficulty);
    if (candidate && candidate.cover) {
      const img = new Image();
      img.src = candidate.cover;
    }
  }, [round.album, pool, filters.difficulty]);

  const nextRound = useCallback(() => {
    setToast(null);
    setConfettiToken(0);
    setRoundNumber((n) => n + 1);
    startRound();
  }, [startRound]);

  const handleGuess = useCallback(
    ({ album: picked, text }) => {
      if (round.status !== 'playing' || !round.album) return;
      const target = round.album;

      if (isCorrect(picked || text, target)) {
        const tries = round.tries + 1;
        const points = Math.max(10, 100 - 20 * (tries - 1) - 15 * round.hintsRevealed);
        setRound((r) => ({ ...r, status: 'won', tries, points }));
        setStats((s) => ({
          solved: s.solved + 1,
          played: s.played + 1,
          streak: s.streak + 1,
          best: Math.max(s.best, s.streak + 1),
          points: s.points + points,
        }));
        setToast({ type: 'success', message: `Correct! ${target.title} — ${target.artist}` });
        setConfettiToken(Date.now());
        return;
      }

      setShakeToken((t) => t + 1);
      setRound((r) => ({
        ...r,
        tries: r.tries + 1,
        guesses: [
          ...r.guesses,
          { key: `${r.guesses.length}-${text}-${Date.now()}`, album: picked || null, text },
        ],
      }));
    },
    [round.status, round.album, round.tries, round.hintsRevealed],
  );

  const giveUp = useCallback(() => {
    if (round.status !== 'playing' || !round.album) return;
    setRound((r) => ({ ...r, status: 'lost', points: 0 }));
    setStats((s) => ({ ...s, played: s.played + 1, streak: 0 }));
    setToast({
      type: 'info',
      message: `It was ${round.album.title} — ${round.album.artist}`,
    });
  }, [round.status, round.album]);

  // A cover that 404s is unplayable: drop it from the pool and, if the round hasn't started, skip it silently.
  const handleCoverError = useCallback(
    (album) => {
      if (!album) return;
      setBrokenIds((prev) => {
        if (prev.has(album.id)) return prev;
        const next = new Set(prev);
        next.add(album.id);
        return next;
      });
      if (round.status === 'playing' && round.album && round.album.id === album.id && round.tries === 0) {
        setToast({ type: 'info', message: 'That cover is unavailable — skipping it' });
        startRound();
      }
    },
    [round.status, round.album, round.tries, startRound],
  );

  const revealHint = useCallback(() => {
    setRound((r) => ({ ...r, hintsRevealed: Math.min(r.hintsRevealed + 1, HINT_COUNT) }));
  }, []);

  const resetStats = useCallback(() => {
    setStats({ ...EMPTY_STATS });
    setToast({ type: 'info', message: 'Session stats reset' });
  }, []);

  /* --------------------------------------------------------- keyboard */

  const revealed = round.status !== 'playing';
  const visible = visibleQuadrants(round.quadrantOrder, round.tries, revealed);

  useEffect(() => {
    if (!revealed) return undefined;
    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowRight') {
        event.preventDefault();
        nextRound();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [revealed, nextRound]);

  // Let the confetti finish, then unmount it.
  useEffect(() => {
    if (!confettiToken) return undefined;
    const t = setTimeout(() => setConfettiToken(0), 2000);
    return () => clearTimeout(t);
  }, [confettiToken]);

  const dismissToast = useCallback(() => setToast(null), []);

  /* ------------------------------------------------------------ render */

  return (
    <div className="app">
      <div className="shell">
        <Sidebar
          filters={filters}
          onChange={setFilters}
          poolSize={pool.length}
          curatedCount={CURATED_COUNT}
          totalCount={TOTAL_COUNT}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() => setSidebarCollapsed((c) => !c)}
        />

        <main className="panel main">
          <Header poolSize={pool.length} difficultyLabel={difficulty.label} />

          <div className="main__body">
            {pool.length === 0 && !round.album ? (
              <div className="empty-state">
                <h2>No albums match these filters</h2>
                <p>
                  Nothing in the dataset fits this combination of genres, years and difficulty.
                  Widen the year range, add a genre or switch difficulty to start playing again.
                </p>
              </div>
            ) : (
              <div className="game">
                <CoverCard album={round.album} visible={visible} onError={handleCoverError} />

                {revealed ? (
                  <RevealCard
                    album={round.album}
                    status={round.status}
                    tries={round.tries}
                    points={round.points}
                    onNext={nextRound}
                  />
                ) : (
                  <>
                    <p className="try-counter">
                      Try {round.tries + 1} · {visible.length}/{QUADRANT_COUNT} of the cover revealed
                    </p>
                    <div className="game__controls">
                      <GuessBox
                        albums={albums}
                        onSubmit={handleGuess}
                        disabled={!round.album}
                        shakeToken={shakeToken}
                        focusToken={round.album ? round.album.id + roundNumber : roundNumber}
                      />
                      <GuessHistory guesses={round.guesses} />
                      <HintPanel
                        album={round.album}
                        tries={round.tries}
                        hintsRevealed={round.hintsRevealed}
                        onReveal={revealHint}
                        locked={!round.album}
                      >
                        <button
                          type="button"
                          className="btn btn--secondary"
                          onClick={giveUp}
                          disabled={!round.album}
                        >
                          <FlagIcon />
                          Give up
                        </button>
                      </HintPanel>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      <BottomBar
        album={round.album}
        revealed={revealed}
        roundNumber={roundNumber}
        filtersSummary={filtersSummary}
        stats={stats}
        poolSize={pool.length}
        onResetStats={resetStats}
      />

      <Toast toast={toast} onDismiss={dismissToast} />
      <Confetti token={confettiToken} />
    </div>
  );
}
