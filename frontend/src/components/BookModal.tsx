import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Minus, Plus, ShoppingBag } from 'lucide-react';
import { ApiError, authApi, catalogApi, recommendationsApi } from '../api/client';
import { formatBookPrice, getDealTypeLabel, isExchangeOnlyDeal } from '../dealTypes';
import { isEditionCharacteristic } from '../editionCharacteristics';
import type { BookDetail, PublicUserProfile } from '../types';
import { BookCover } from './BookCover';
import { BookMetadata } from './BookMetadata';
import { UserAvatar } from './UserAvatar';

interface BookModalProps {
  bookId: number;
  onClose: () => void;
  onAddToCart: (bookId: number) => Promise<void>;
  onDecrementFromCart?: (bookId: number) => Promise<void>;
  onOpenCart?: () => void;
  inCartQty?: number;
  canAddToCart: boolean;
  onMessageSeller?: (book: BookDetail) => Promise<void> | void;
  currentUserId?: string;
  recommendationSession: AbortSignal | null;
  isRestoringSession: boolean;
  onViewRecorded: () => void;
}

const MAX_CART_QTY = 99;

function externalUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function BookModal({
  bookId,
  onClose,
  onAddToCart,
  onDecrementFromCart,
  onOpenCart,
  inCartQty = 0,
  canAddToCart,
  onMessageSeller,
  currentUserId,
  recommendationSession,
  isRestoringSession,
  onViewRecorded,
}: BookModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [book, setBook] = useState<BookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [retry, setRetry] = useState(0);
  const viewAttempted = useRef(false);
  const viewSession = useRef(isRestoringSession ? undefined : recommendationSession);
  const [adding, setAdding] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const [sellerProfile, setSellerProfile] = useState<PublicUserProfile | null>(null);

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
    const sellerId = book?.seller_id;
    if (!sellerId) {
      setSellerProfile(null);
      return;
    }
    let active = true;
    void authApi
      .getPublicProfile(sellerId)
      .then((profile) => {
        if (active) setSellerProfile(profile);
      })
      .catch(() => {
        if (active) setSellerProfile(null);
      });
    return () => {
      active = false;
    };
  }, [book?.seller_id]);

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
            {sellerProfile && (
              <div className="mb-2 inline-flex items-center gap-2 rounded-xl bg-field px-3 py-1.5 text-xs">
                <UserAvatar
                  name={sellerProfile.displayName}
                  avatarUrl={sellerProfile.avatarUrl}
                  size="sm"
                />
                <span className="font-semibold text-ink">{sellerProfile.displayName}</span>
                <span className="font-mono text-[11px] text-muted">{sellerProfile.publicId}</span>
              </div>
            )}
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
            {actionError && (
              <div className="alert alert-error mt-2" role="alert">
                {actionError}
              </div>
            )}
            <div className="inline-gap mt-2">
              {inCartQty > 0 ? (
                <div className="inline-flex items-center gap-1 rounded-xl bg-brand-soft p-1">
                  <button
                    type="button"
                    aria-label="Уменьшить количество"
                    className="flex h-10 w-10 items-center justify-center rounded-lg border-0 bg-surface text-ink shadow-2xs transition-colors hover:bg-white disabled:opacity-45 cursor-pointer"
                    disabled={adding || !onDecrementFromCart}
                    onClick={async () => {
                      if (!onDecrementFromCart) return;
                      setAdding(true);
                      setActionError('');
                      try {
                        await onDecrementFromCart(book.id);
                      } catch (failure) {
                        setActionError(
                          failure instanceof ApiError
                            ? failure.message
                            : 'Не удалось обновить корзину'
                        );
                      } finally {
                        setAdding(false);
                      }
                    }}
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="flex h-10 items-center justify-center gap-1.5 rounded-lg border-0 bg-transparent px-3 text-sm font-bold text-brand hover:bg-white/60 cursor-pointer"
                    onClick={() => {
                      dialog.current?.close();
                      onOpenCart?.();
                    }}
                    title="Перейти в корзину"
                  >
                    <ShoppingBag className="h-4 w-4 shrink-0" />
                    <span>В корзине: {inCartQty}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Увеличить количество"
                    className="flex h-10 w-10 items-center justify-center rounded-lg border-0 bg-surface text-ink shadow-2xs transition-colors hover:bg-white disabled:opacity-45 cursor-pointer"
                    disabled={
                      adding ||
                      isExchangeOnlyDeal(book.deal_type) ||
                      inCartQty >= book.stock ||
                      inCartQty >= MAX_CART_QTY
                    }
                    onClick={async () => {
                      setAdding(true);
                      setActionError('');
                      try {
                        await onAddToCart(book.id);
                      } catch (failure) {
                        setActionError(
                          failure instanceof ApiError
                            ? failure.message
                            : 'Не удалось обновить корзину'
                        );
                      } finally {
                        setAdding(false);
                      }
                    }}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={book.stock <= 0 || adding || isExchangeOnlyDeal(book.deal_type)}
                  onClick={async () => {
                    setAdding(true);
                    setActionError('');
                    try {
                      await onAddToCart(book.id);
                    } catch (failure) {
                      setActionError(
                        failure instanceof ApiError
                          ? failure.message
                          : 'Не удалось добавить книгу'
                      );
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
              )}
              {currentUserId && book.seller_id === currentUserId ? (
                <span className="inline-flex min-h-10 items-center rounded-xl bg-field px-3.5 py-2 text-xs font-medium text-muted">
                  Ваше объявление
                </span>
              ) : (
                onMessageSeller && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={messaging}
                    onClick={async () => {
                      setMessaging(true);
                      setActionError('');
                      try {
                        await onMessageSeller(book);
                      } catch (failure) {
                        setActionError(
                          failure instanceof ApiError
                            ? failure.message
                            : 'Не удалось открыть чат с продавцом'
                        );
                      } finally {
                        setMessaging(false);
                      }
                    }}
                  >
                    <MessageCircle className="h-4 w-4" />
                    {messaging ? 'Открываем чат…' : 'Написать продавцу'}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
