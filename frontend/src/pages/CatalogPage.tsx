import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, cartApi, catalogApi, getRecommendationSession } from '../api/client';
import { BookModal } from '../components/BookModal';
import { Recommendations } from '../components/Recommendations';
import { StorefrontCard } from '../components/StorefrontCard';
import { useAuth } from '../context/AuthContext';
import { trimEditionText } from '../editionCharacteristics';
import type { Category, PaginatedBooks } from '../types';

const filterFields = [
  ['search', 'Название или автор', 'search'],
  ['condition', 'Состояние', 'select'],
  ['publisher', 'Издательство', 'text'],
  ['min_price', 'Цена от', 'number'],
  ['max_price', 'Цена до', 'number'],
] as const;

const years = Array.from({ length: new Date().getFullYear() - 1899 }, (_, index) => new Date().getFullYear() - index);

export function CatalogPage({ onCartChanged, onRequireAuth }: {
  onCartChanged: () => void;
  onRequireAuth: () => void;
}) {
  const { user, isRestoring } = useAuth();
  const recommendationSession = !isRestoring && user ? getRecommendationSession() : null;
  const [recommendationRevision, setRecommendationRevision] = useState(0);
  const refreshRecommendations = useCallback(() => setRecommendationRevision((revision) => revision + 1), []);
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
  const sort = params.get('sort') ?? '';
  const hasOpenBook = Number.isSafeInteger(bookId) && bookId > 0;
  const isHome = (!params.has('page') || params.get('page') === '1')
    && ![...filterFields.map(([name]) => name), 'year_from', 'year_to', 'sort', 'category_id'].some((name) => params.get(name));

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
      if (current) {
        const items = [...result.items];
        if (sort === 'price_asc') items.sort((a, b) => a.price - b.price);
        if (sort === 'price_desc') items.sort((a, b) => b.price - a.price);
        if (sort === 'condition') items.sort((a, b) => (a.condition ?? '').localeCompare(b.condition ?? '', 'ru'));
        setData({ ...result, items });
      }
    }).catch((failure) => {
      if (current) {
        setData(null);
        setError(failure instanceof ApiError ? failure.message : 'Не удалось загрузить каталог');
      }
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [query, retry, sort]);

  const change = (name: string, value: string) => {
    const next = new URLSearchParams(draft);
    if (value) next.set(name, value);
    else next.delete(name);
    setDraft(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = new URLSearchParams();
    for (const [name] of [...filterFields, ['year_from'] as const, ['year_to'] as const, ['category_id'] as const, ['sort'] as const]) {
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
      {isHome && recommendationSession && (
        <Recommendations session={recommendationSession} revision={recommendationRevision}
          paused={hasOpenBook} onOpen={openBook} onAdd={add} />
      )}
      <div className="storefront-layout">
        <button type="button" className="btn btn-secondary mobile-filters" aria-expanded={filtersOpen}
          aria-controls="catalog-filters" onClick={() => setFiltersOpen(!filtersOpen)}>Фильтры</button>
        <form id="catalog-filters" className={filtersOpen ? 'catalog-filters is-open' : 'catalog-filters'} onSubmit={submit}>
          {filterFields.map(([name, label, type]) => (
            <label key={name}>{label}
              {type === 'select' ? <select value={draft.get(name) ?? ''} onChange={(event) => change(name, event.target.value)}>
                <option value="">Любое</option><option value="Новое">Новое</option><option value="Б/у">Б/у</option>
              </select> : <input type={type} value={draft.get(name) ?? ''} onChange={(event) => change(name, event.target.value)}
                min={type === 'number' && name.includes('price') ? 0 : undefined} step={name.includes('price') ? '0.01' : undefined} />}
            </label>
          ))}
          <label>Сортировка
            <select value={draft.get('sort') ?? ''} onChange={(event) => change('sort', event.target.value)}>
              <option value="">По релевантности</option><option value="price_asc">Цена: по возрастанию</option>
              <option value="price_desc">Цена: по убыванию</option><option value="condition">Состояние</option>
            </select>
          </label>
          {(['year_from', 'year_to'] as const).map((name) => <label key={name}>{name === 'year_from' ? 'Год от' : 'Год до'}
            <select value={draft.get(name) ?? ''} onChange={(event) => change(name, event.target.value)}>
              <option value="">Любой год</option>{years.map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>)}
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
                  <StorefrontCard key={book.id} book={book} onOpen={openBook} onAdd={add} />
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
      {hasOpenBook && (
        <BookModal key={bookId} bookId={bookId} onClose={closeBook} onAddToCart={add} canAddToCart={Boolean(user)}
          recommendationSession={recommendationSession} isRestoringSession={isRestoring} onViewRecorded={refreshRecommendations} />
      )}
    </section>
  );
}
