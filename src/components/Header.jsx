/** Spotify playlist-page style gradient header. */
export default function Header({ poolSize, difficultyLabel }) {
  return (
    <header className="header">
      <p className="header__eyebrow">Game</p>
      <h1 className="header__title">Album Guesser</h1>
      <p className="header__subtitle">
        Guess the album from a quarter of its cover. Each wrong guess reveals another quarter; hints
        unlock after 3 tries.{' '}
        <strong>{poolSize.toLocaleString()}</strong> albums in the current pool ·{' '}
        <strong>{difficultyLabel}</strong>
      </p>
    </header>
  );
}
