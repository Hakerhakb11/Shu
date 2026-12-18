import { useState } from 'react';
import { MessageCircle, Minus, Plus, ShoppingBag } from 'lucide-react';
import { formatBookPrice, getDealTypeLabel, isExchangeOnlyDeal } from '../dealTypes';
import type { BookListItem } from '../types';
import { BookCover } from './BookCover';
import { BookMetadata } from './BookMetadata';

export interface StorefrontActions {
  onOpen: (id: number, trigger: HTMLElement) => void;
  onAdd: (id: number) => Promise<void>;
  onDecrement?: (id: number) => Promise<void>;
  onOpenCart?: () => void;
  onMessageSeller?: (book: BookListItem) => Promise<void> | void;
  cartQuantities?: Record<number, number>;
  currentUserId?: string;
}

const MAX_CART_QTY = 99;

export function StorefrontCard({
  book,
  onOpen,
  onAdd,
  onDecrement,
  onOpenCart,
  onMessageSeller,
  cartQuantities,
  currentUserId,
}: StorefrontActions & { book: BookListItem }) {
  const [busyCart, setBusyCart] = useState(false);
  const [busyChat, setBusyChat] = useState(false);

  const exchangeOnly = isExchangeOnlyDeal(book.deal_type);
  const showDealBadge = book.deal_type !== undefined && book.deal_type !== 'SELL_ONLY';
  const inCartQty = cartQuantities?.[book.id] ?? 0;
  const isOwnBook = Boolean(currentUserId && book.seller_id === currentUserId);

  return (
    <article className="card book-card">
      <div
        className="book-cover cursor-pointer"
        onClick={(event) => onOpen(book.id, event.currentTarget)}
      >
        <BookCover src={book.image_url} lazy />
      </div>
      <div className="book-body">
        {showDealBadge && (
          <div className="mb-1.5">
            <span className="badge">{getDealTypeLabel(book.deal_type)}</span>
          </div>
        )}
        <h2 className="book-title">
          <button type="button" onClick={(event) => onOpen(book.id, event.currentTarget)}>
            {book.title}
          </button>
        </h2>
        <p className="book-author">{book.author}</p>
        <BookMetadata book={book} />
        <div className="book-meta">
          <strong className="book-price">{formatBookPrice(book.price, book.deal_type)}</strong>
        </div>
      </div>
      <div className="book-actions">
        {inCartQty > 0 ? (
          <div className="grid grid-cols-[2.25rem_1fr_2.25rem] items-center gap-1 rounded-xl bg-brand-soft p-1">
            <button
              type="button"
              aria-label="Уменьшить количество"
              className="flex h-9 w-9 items-center justify-center rounded-lg border-0 bg-surface text-ink shadow-2xs transition-colors hover:bg-white disabled:opacity-45 cursor-pointer"
              disabled={busyCart || !onDecrement}
              onClick={async () => {
                if (!onDecrement) return;
                setBusyCart(true);
                try {
                  await onDecrement(book.id);
                } finally {
                  setBusyCart(false);
                }
              }}
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-xs font-bold text-brand hover:bg-white/60 cursor-pointer"
              onClick={() => onOpenCart?.()}
              title="Перейти в корзину"
            >
              <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
              <span>В корзине: {inCartQty}</span>
            </button>
            <button
              type="button"
              aria-label="Увеличить количество"
              className="flex h-9 w-9 items-center justify-center rounded-lg border-0 bg-surface text-ink shadow-2xs transition-colors hover:bg-white disabled:opacity-45 cursor-pointer"
              disabled={busyCart || exchangeOnly || inCartQty >= book.stock || inCartQty >= MAX_CART_QTY}
              title={
                inCartQty >= book.stock
                  ? 'Достигнут доступный остаток'
                  : inCartQty >= MAX_CART_QTY
                    ? 'Максимум 99 шт.'
                    : undefined
              }
              onClick={async () => {
                setBusyCart(true);
                try {
                  await onAdd(book.id);
                } finally {
                  setBusyCart(false);
                }
              }}
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={book.stock <= 0 || exchangeOnly || busyCart}
            onClick={async () => {
              setBusyCart(true);
              try {
                await onAdd(book.id);
              } finally {
                setBusyCart(false);
              }
            }}
          >
            {book.stock <= 0
              ? 'Нет в наличии'
              : exchangeOnly
                ? 'Только обмен'
                : busyCart
                  ? 'Добавление…'
                  : 'В корзину'}
          </button>
        )}

        {isOwnBook ? (
          <span className="inline-flex min-h-9 w-full items-center justify-center rounded-xl bg-field px-3 py-1.5 text-xs font-medium text-muted">
            Ваше объявление
          </span>
        ) : (
          onMessageSeller && (
            <button
              type="button"
              className="btn btn-secondary btn-sm w-full"
              disabled={busyChat}
              onClick={async () => {
                setBusyChat(true);
                try {
                  await onMessageSeller(book);
                } finally {
                  setBusyChat(false);
                }
              }}
            >
              <MessageCircle className="h-4 w-4" />
              {busyChat ? 'Открываем чат…' : 'Написать продавцу'}
            </button>
          )
        )}
      </div>
    </article>
  );
}
