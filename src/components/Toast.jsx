import { useEffect } from 'react';
import { CheckIcon } from './Icons.jsx';

/** Spotify-style bottom-center pill toast. */
export default function Toast({ toast, onDismiss, duration = 3600 }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onDismiss, duration);
    return () => clearTimeout(t);
  }, [toast, onDismiss, duration]);

  if (!toast) return null;

  return (
    <div className={`toast toast--${toast.type || 'info'}`} role="status" aria-live="polite">
      {toast.type === 'success' && <CheckIcon />}
      <span>{toast.message}</span>
    </div>
  );
}

const COLORS = ['#1ed760', '#fff', '#2e77d0', '#f15e6c', '#ffd93d'];

/** Confetti-lite: a handful of CSS particles, no library. */
export function Confetti({ token }) {
  if (!token) return null;
  const pieces = Array.from({ length: 18 }, (_, i) => {
    const angle = (i / 18) * Math.PI * 2 + (token % 7) * 0.11;
    const distance = 140 + ((i * 37) % 160);
    return {
      dx: `${Math.cos(angle) * distance}px`,
      dy: `${Math.sin(angle) * distance - 60}px`,
      rot: `${((i * 97) % 720) - 360}deg`,
      color: COLORS[i % COLORS.length],
      delay: `${(i % 5) * 40}ms`,
    };
  });

  return (
    <div className="confetti" key={token} aria-hidden="true">
      {pieces.map((piece, i) => (
        <span
          key={i}
          className="confetti__piece"
          style={{
            '--dx': piece.dx,
            '--dy': piece.dy,
            '--rot': piece.rot,
            background: piece.color,
            animationDelay: piece.delay,
          }}
        />
      ))}
    </div>
  );
}
