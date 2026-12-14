'use client';

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return <main className="page error-page"><h1>Сторінку не вдалося завантажити</h1><button className="button primary" onClick={reset}>Спробувати ще раз</button></main>;
}
