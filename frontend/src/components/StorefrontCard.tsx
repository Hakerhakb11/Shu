import type { BookListItem } from '../types';
import { BookCover } from './BookCover';
import { BookMetadata } from './BookMetadata';

export interface StorefrontActions {
  onOpen: (id: number, trigger: HTMLElement) => void;
  onAdd: (id: number) => Promise<void>;
}

export function StorefrontCard({ book, onOpen, onAdd }: StorefrontActions & { book: BookListItem }) {
  return (
    <article className="card book-card">
      <div className="book-cover">
        <BookCover src={book.image_url} lazy />
      </div>
      <div className="book-body">
        <h2 className="book-title"><button type="button" onClick={(event) => onOpen(book.id, event.currentTarget)}>{book.title}</button></h2>
        <p className="book-author">{book.author}</p>
        <BookMetadata book={book} />
        <div className="book-meta"><strong className="book-price">{book.price.toFixed(2)} ₽</strong></div>
      </div>
      <div className="book-actions">
        <button type="button" className="btn btn-primary" disabled={book.stock <= 0} onClick={() => void onAdd(book.id)}>
          {book.stock > 0 ? 'В корзину' : 'Нет в наличии'}
        </button>
      </div>
    </article>
  );
}
