import { useState } from 'react';

export function BookCover({ src, lazy = false }: { src: string | null; lazy?: boolean }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  if (!src || src === failedSource) return <div className="cover-placeholder">Нет обложки</div>;
  return <img src={src} alt="" loading={lazy ? 'lazy' : undefined} onError={() => setFailedSource(src)} />;
}
