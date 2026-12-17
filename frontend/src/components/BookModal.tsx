import { useEffect, useRef, useState } from 'react';
import { ApiError, catalogApi, recommendationsApi } from '../api/client';
import { formatBookPrice, getDealTypeLabel, isExchangeOnlyDeal } from '../dealTypes';
import { isEditionCharacteristic } from '../editionCharacteristics';
import type { BookDetail } from '../types';
import { BookCover } from './BookCover';
import { BookMetadata } from './BookMetadata';

interface BookModalProps {
  bookId: number;
  onClose: () => void;
  onAddToCart: (bookId: number) => Promise<void>;
  canAddToCart: boolean;
  recommendationSession: AbortSignal | null;
  isRestoringSession: boolean;
  onViewRecorded: () => void;
}

function externalUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function BookModal({ bookId, onClose, onAddToCart, canAddToCart, recommendationSession, isRestoringSession, onViewRecorded }: BookModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [book, setBook] = useState<BookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const viewAttempted = useRef(false);
  const viewSession = useRef(isRestoringSession ? undefined : recommendationSession);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    catalogApi.getItem(bookId).then((detail) => {
      if (current) setBook(detail.status === 'APPROVED' ? detail : null);
    }).catch((failure) => {
      if (current && (!(failure instanceof ApiError) || failure.status !== 404)) {
        setError(failure instanceof ApiError ? failure.message : 'Не удалось загрузить книгу');
      }
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [bookId, retry]);

  useEffect(() => {
    if (viewSession.current === undefined && !isRestoringSession) viewSession.current = recommendationSession;
    if (!loading && book && !viewAttempted.current && !isRestoringSession && dialog.current?.open) {
      viewAttempted.current = true;
      const session = viewSession.current;
      if (session && !session.aborted) {
        void recommendationsApi.recordView(book.id, session)
          .then(() => { if (!session.aborted) onViewRecorded(); })
          .catch(() => undefined);
      }
    }
  }, [book, isRestoringSession, loading, onViewRecorded, recommendationSession]);

  const freeCharacteristics = book?.characteristics.filter((entry) => !isEditionCharacteristic(entry.name)) ?? [];

  const dismiss = () => {
    dialog.current?.close();
    onClose();
  };

  return (
    <dialog ref={dialog} className="modal-card book-dialog" aria-label="Карточка книги" onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }} onClick={(event) => {
      if (event.target === event.currentTarget) {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
      }
    }}>
      <button className="modal-close" type="button" onClick={dismiss} aria-label="Закрыть" autoFocus>×</button>
      {loading && <p role="status">Загрузка карточки книги…</p>}
      {error && <div role="alert">{error} <button type="button" onClick={() => setRetry(retry + 1)}>Повторить</button></div>}
      {!loading && !error && !book && <p>Объявление недоступно</p>}
      {book && !loading && (
        <div className="book-detail">
          <div className="book-detail-cover">
            <BookCover src={book.image_url} />
          </div>
          <div className="book-detail-info">
            <div className="mb-2 flex flex-wrap gap-2">
              <span className="badge">{book.category?.name ?? `Категория #${book.category_id}`}</span>
              {book.deal_type && book.deal_type !== 'SELL_ONLY' && (
                <span className="badge">{getDealTypeLabel(book.deal_type)}</span>
              )}
            </div>
            <h2>{book.title}</h2>
            <p className="book-author">{book.author}</p>
            <strong className="book-price-lg">{formatBookPrice(book.price, book.deal_type)}</strong>
            <p className="muted">Остаток: {book.stock}</p>
            <BookMetadata book={book} />
            <p className="book-description">{book.description}</p>
            {book.description_attribution && (
              <p className="muted">
                Источник: <a href={externalUrl(book.description_attribution.source_url)}>{book.description_attribution.source}</a>
                {' · '}<a href={externalUrl(book.description_attribution.license_url)}>{book.description_attribution.license}</a>
                {book.description_attribution.modified && ' · адаптировано'}
              </p>
            )}
            {freeCharacteristics.length > 0 && (
              <dl className="characteristics">
                {freeCharacteristics.map((characteristic, index) => (
                  <div key={characteristic.id ?? index} className="char-row">
                    <dt>{characteristic.name}</dt><dd>{characteristic.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={book.stock <= 0 || adding || isExchangeOnlyDeal(book.deal_type)}
              onClick={async () => {
                setAdding(true);
                try {
                  await onAddToCart(book.id);
                } finally {
                  setAdding(false);
                }
              }}
            >
              {book.stock <= 0
                ? 'Нет в наличии'
                : isExchangeOnlyDeal(book.deal_type)
                  ? 'Только обмен'
                  : adding
                    ? 'Добавление…'
                    : canAddToCart
                      ? 'В корзину'
                      : 'Войдите, чтобы добавить'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
