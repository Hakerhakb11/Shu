import { formatBookPrice, getDealTypeLabel, isExchangeOnlyDeal } from '../dealTypes';
import type { BookListItem } from '../types';
import { BookCover } from './BookCover';
import { BookMetadata } from './BookMetadata';

export interface StorefrontActions {
  onOpen: (id: number, trigger: HTMLElement) => void;
  onAdd: (id: number) => Promise<void>;
}

export function StorefrontCard({ book, onOpen, onAdd }: StorefrontActions & { book: BookListItem }) {
  const exchangeOnly = isExchangeOnlyDeal(book.deal_type);
  const showDealBadge = book.deal_type !== undefined && book.deal_type !== 'SELL_ONLY';

  return (
    <article className="card book-card">
      <div className="book-cover">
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
        <button
          type="button"
          className="btn btn-primary"
          disabled={book.stock <= 0 || exchangeOnly}
          onClick={() => void onAdd(book.id)}
        >
          {book.stock <= 0 ? 'Нет в наличии' : exchangeOnly ? 'Только обмен' : 'В корзину'}
        </button>
      </div>
    </article>
  );
}
