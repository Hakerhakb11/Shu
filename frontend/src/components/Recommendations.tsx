import { useEffect, useState } from 'react';
import { recommendationsApi } from '../api/client';
import type { BookListItem } from '../types';
import { StorefrontCard, type StorefrontActions } from './StorefrontCard';

interface RecommendationsProps extends StorefrontActions {
  session: AbortSignal;
  revision: number;
  paused: boolean;
}

export function Recommendations({
  session,
  revision,
  paused,
  onOpen,
  onAdd,
  onDecrement,
  onOpenCart,
  onMessageSeller,
  cartQuantities,
  currentUserId,
}: RecommendationsProps) {
  const [result, setResult] = useState<{ session: AbortSignal; items: BookListItem[] } | null>(null);

  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    session.addEventListener('abort', cancel, { once: true });
    void recommendationsApi.list(session, controller.signal)
      .then(({ items }) => { if (!controller.signal.aborted) setResult({ session, items }); })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ session, items: [] });
      });
    return () => {
      controller.abort();
      session.removeEventListener('abort', cancel);
    };
  }, [session, revision, paused]);

  if (result?.session !== session || !result.items.length) return null;
  return (
    <section className="recommendations" aria-labelledby="recommendations-title">
      <h2 id="recommendations-title">Рекомендуем</h2>
      <div className="book-grid">
        {result.items.map((book) => (
          <StorefrontCard
            key={book.id}
            book={book}
            onOpen={onOpen}
            onAdd={onAdd}
            onDecrement={onDecrement}
            onOpenCart={onOpenCart}
            onMessageSeller={onMessageSeller}
            cartQuantities={cartQuantities}
            currentUserId={currentUserId}
          />
        ))}
      </div>
    </section>
  );
}
