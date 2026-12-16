import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, cartApi, catalogApi } from '../api/client';
import { BookCover } from '../components/BookCover';
import { BookModal } from '../components/BookModal';
import { BookMetadata } from '../components/BookMetadata';
import { useAuth } from '../context/AuthContext';
import { trimEditionText } from '../editionCharacteristics';
import type { Category, PaginatedBooks } from '../types';

const filterFields = [
  ['search', 'Название или автор', 'search'],
  ['condition', 'Состояние', 'text'],
  ['publisher', 'Издательство', 'text'],
  ['min_price', 'Цена от', 'number'],
  ['max_price', 'Цена до', 'number'],
  ['year_from', 'Год от', 'number'],
  ['year_to', 'Год до', 'number'],
] as const;

export function CatalogPage({ onCartChanged, onRequireAuth }: {
  onCartChanged: () => void;
  onRequireAuth: () => void;
}) {
  const { user } = useAuth();
  const [location, setLocation] = useState(window.location.search);
  const [draft, setDraft] = useState(() => new URLSearchParams(location));
  const [categories, setCategories] = useState<Category[]>([]);
  const [data, setData] = useState<PaginatedBooks | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const params = new URLSearchParams(location);
  const bookId = Number(params.get('book'));
  params.delete('book');
  const query = params.toString();

  const navigate = (next: URLSearchParams) => {
    const search = next.size ? '?' + next.toString() : '';
    if (search !== window.location.search) {
      window.history.pushState(null, '', window.location.pathname + search);
      setLocation(search);
    }
  };

  useEffect(() => {
    const onPop = () => {
      setLocation(window.location.search);
      setDraft(new URLSearchParams(window.location.search));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    catalogApi.listCategories().then(setCategories).catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    let current = true;
    const applied = new URLSearchParams(query);
    const number = (key: string) => applied.has(key) ? Number(applied.get(key)) : undefined;
    setLoading(true);
    setError('');
    catalogApi.listItems({
      page: number('page') || 1,
      size: 12,
      search: applied.get('search') ?? undefined,
      category_id: number('category_id'),
      min_price: number('min_price'),
      max_price: number('max_price'),
      condition: applied.get('condition') ?? undefined,
      publisher: applied.get('publisher') ?? undefined,
      year_from: number('year_from'),
      year_to: number('year_to'),
    }).then((result) => {
      if (current) setData(result);
    }).catch((failure) => {
      if (current) {
        setData(null);
        setError(failure instanceof ApiError ? failure.message : 'Не удалось загрузить каталог');
      }
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [query, retry]);

  const change = (name: string, value: string) => {
    const next = new URLSearchParams(draft);
    if (value) next.set(name, value);
    else next.delete(name);
    setDraft(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = new URLSearchParams();
    for (const [name] of [...filterFields, ['category_id'] as const]) {
      const input = draft.get(name) ?? '';
      const value = name === 'condition' || name === 'publisher' ? trimEditionText(input) : input.trim();
      if (value) next.set(name, value);
    }
    navigate(next);
    setFiltersOpen(false);
  };
  const paginate = (page: number) => {
    const next = new URLSearchParams(query);
    next.set('page', String(page));
    navigate(next);
  };
  const openBook = (id: number, trigger: HTMLElement) => {
    lastTrigger.current = trigger;
    const next = new URLSearchParams(query);
    next.set('book', String(id));
    navigate(next);
  };
  const closeBook = () => {
    navigate(new URLSearchParams(query));
    lastTrigger.current?.focus();
  };
  const add = async (id: number) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    try {
      await cartApi.addItem(id, 1);
      onCartChanged();
      setNotice('Книга добавлена в корзину');
    } catch (failure) {
      setNotice(failure instanceof ApiError ? failure.message : 'Не удалось добавить книгу');
    }
  };

  return (
    <section className="storefront">
      <div className="storefront-heading">
        <h1>Каталог книг</h1>
        {data && !loading && <span className="muted" role="status">Найдено: {data.total}</span>}
      </div>
      <div className="storefront-layout">
        <button type="button" className="btn btn-secondary mobile-filters" aria-expanded={filtersOpen}
          aria-controls="catalog-filters" onClick={() => setFiltersOpen(!filtersOpen)}>Фильтры</button>
        <form id="catalog-filters" className={filtersOpen ? 'catalog-filters is-open' : 'catalog-filters'} onSubmit={submit}>
          {filterFields.map(([name, label, type]) => (
            <label key={name}>{label}
              <input type={type} value={draft.get(name) ?? ''} onChange={(event) => change(name, event.target.value)}
                min={type === 'number' ? (name.startsWith('year') ? 1 : 0) : undefined}
                max={name.startsWith('year') ? 9999 : undefined}
                step={name.includes('price') ? 'any' : undefined} />
            </label>
          ))}
          <label>Категория
            <select value={draft.get('category_id') ?? ''} onChange={(event) => change('category_id', event.target.value)}>
              <option value="">Все категории</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </label>
          <div className="catalog-filter-actions">
            <button type="submit" className="btn btn-primary">Применить</button>
            <button type="button" className="btn btn-secondary" onClick={() => {
              setDraft(new URLSearchParams());
              navigate(new URLSearchParams());
            }}>Сбросить</button>
          </div>
        </form>
        <div className="catalog-results" aria-busy={loading}>
          {notice && <p role="status">{notice}</p>}
          {loading && <p role="status">Загрузка книг…</p>}
          {error && <div role="alert">{error} <button type="button" onClick={() => setRetry(retry + 1)}>Повторить</button></div>}
          {!loading && data?.items.length === 0 && <p>Книг по заданным фильтрам пока нет.</p>}
          {!loading && !!data?.items.length && (
            <>
              <div className="book-grid">
                {data.items.map((book) => (
                  <article key={book.id} className="card book-card">
                    <div className="book-cover">
                      <BookCover src={book.image_url} lazy />
                    </div>
                    <div className="book-body">
                      <h2 className="book-title"><button type="button" onClick={(event) => openBook(book.id, event.currentTarget)}>{book.title}</button></h2>
                      <p className="book-author">{book.author}</p>
                      <BookMetadata book={book} />
                      <div className="book-meta"><strong className="book-price">{book.price.toFixed(2)} ₽</strong></div>
                    </div>
                    <div className="book-actions">
                      <button type="button" className="btn btn-primary" disabled={book.stock <= 0} onClick={() => void add(book.id)}>
                        {book.stock > 0 ? 'В корзину' : 'Нет в наличии'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              {data.pages > 1 && <nav className="pagination" aria-label="Страницы каталога">
                <button className="btn btn-secondary" disabled={data.page <= 1} onClick={() => paginate(data.page - 1)}>Назад</button>
                <span>Страница {data.page} из {data.pages}</span>
                <button className="btn btn-secondary" disabled={data.page >= data.pages} onClick={() => paginate(data.page + 1)}>Вперёд</button>
              </nav>}
            </>
          )}
        </div>
      </div>
      {Number.isSafeInteger(bookId) && bookId > 0 && (
        <BookModal key={bookId} bookId={bookId} onClose={closeBook} onAddToCart={add} canAddToCart={Boolean(user)} />
      )}
    </section>
  );
}
