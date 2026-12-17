import type { BookListItem } from '../types';

export function BookMetadata({ book }: { book: BookListItem }) {
  return (
    <dl className="edition-metadata">
      {book.genre && (
        <div>
          <dt>Жанр</dt>
          <dd>{book.genre}</dd>
        </div>
      )}
      {book.region && (
        <div>
          <dt>Регион</dt>
          <dd>{book.region}</dd>
        </div>
      )}
      <div>
        <dt>Состояние</dt>
        <dd>{book.condition ?? 'Не указано'}</dd>
      </div>
      <div>
        <dt>Издательство</dt>
        <dd>{book.publisher ?? 'Не указано'}</dd>
      </div>
      <div>
        <dt>Год издания</dt>
        <dd>{book.year ?? 'Не указано'}</dd>
      </div>
    </dl>
  );
}
