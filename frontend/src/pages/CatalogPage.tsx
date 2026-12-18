import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, cartApi, catalogApi, getRecommendationSession } from '../api/client';
import { BookModal } from '../components/BookModal';
import { Recommendations } from '../components/Recommendations';
import { StorefrontCard } from '../components/StorefrontCard';
import { useAuth } from '../context/AuthContext';
import { DEAL_TYPE_OPTIONS } from '../dealTypes';
import { trimEditionText } from '../editionCharacteristics';
import type { BookListItem, Category, DealType, PaginatedBooks } from '../types';

const filterFields = [
  ['search', 'Название или автор', 'search'],
  ['condition', 'Состояние', 'condition'],
  ['publisher', 'Издательство', 'text'],
  ['min_price', 'Цена от', 'number'],
  ['max_price', 'Цена до', 'number'],
  ['year_from', 'Год от', 'year'],
  ['year_to', 'Год до', 'year'],
  ['sort', 'Сортировка', 'sort'],
] as const;

const currentYear = new Date().getFullYear();
const years = Array.from({ length: currentYear - 1899 }, (_, index) => String(currentYear - index));
const selectOptions = {
  condition: [['', 'Любое'], ['Новое', 'Новое'], ['Б/у', 'Б/у']],
  year: [['', 'Любой год'], ...years.map((year) => [year, year])],
  sort: [['', 'По умолчанию'], ['price_asc', 'Сначала дешевле'], ['price_desc', 'Сначала дороже'], ['condition', 'По состоянию']],
};

export function CatalogPage({
  cartQuantities,
  onCartChanged,
  onOpenCart,
  onRequireAuth,
  onMessageSeller,
}: {
  cartQuantities: Record<number, number>;
  onCartChanged: (nextCount?: number, nextQuantities?: Record<number, number>) => void;
  onOpenCart: () => void;
  onRequireAuth: () => void;
  onMessageSeller?: (book: BookListItem) => Promise<void> | void;
}) {
  const { user, isRestoring } = useAuth();
  const recommendationSession = !isRestoring && user ? getRecommendationSession() : null;
  const [recommendationRevision, setRecommendationRevision] = useState(0);
  const refreshRecommendations = useCallback(() => setRecommendationRevision((revision) => revision + 1), []);
  const [location, setLocation] = useState(window.location.search);
  const [draft, setDraft] = useState(() => new URLSearchParams(location));
  const [categories, setCategories] = useState<Category[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [data, setData] = useState<PaginatedBooks | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [retry, setRetry] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const params = new URLSearchParams(location);
  const bookId = Number(params.get('book'));
  params.delete('book');
  const query = params.toString();
  const hasOpenBook = Number.isSafeInteger(bookId) && bookId > 0;
  const isHome = (!params.has('page') || params.get('page') === '1')
    && ![...filterFields.map(([name]) => name), 'category_id', 'region', 'genre'].some((name) => params.get(name))
    && params.getAll('deal_type').length === 0;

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
    catalogApi.listRegions().then(setRegions).catch(() => setRegions([]));
  }, []);

  useEffect(() => {
    let current = true;
    const applied = new URLSearchParams(query);
    const number = (key: string) => applied.has(key) ? Number(applied.get(key)) : undefined;
    const selectedDeals = applied.getAll('deal_type') as DealType[];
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
      sort: applied.get('sort') ?? undefined,
      region: applied.get('region') ?? undefined,
      genre: applied.get('genre') ?? undefined,
      deal_type: selectedDeals.length > 0 ? selectedDeals : undefined,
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
  const toggleDealType = (value: DealType) => {
    const next = new URLSearchParams(draft);
    const current = next.getAll('deal_type');
    next.delete('deal_type');
    const updated = current.includes(value)
      ? current.filter((entry) => entry !== value)
      : [...current, value];
    updated.forEach((entry) => next.append('deal_type', entry));
    setDraft(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = new URLSearchParams();
    for (const [name] of [...filterFields, ['category_id'] as const, ['region'] as const, ['genre'] as const]) {
      const input = draft.get(name) ?? '';
      const value = name === 'condition' || name === 'publisher' ? trimEditionText(input) : input.trim();
      if (value) next.set(name, value);
    }
    for (const dt of draft.getAll('deal_type')) {
      next.append('deal_type', dt);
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
  const syncCartMap = (itemId: number, nextQty: number) => {
    const nextQuantities = { ...cartQuantities };
    if (nextQty > 0) {
      nextQuantities[itemId] = nextQty;
    } else {
      delete nextQuantities[itemId];
    }
    const nextTotal = Object.values(nextQuantities).reduce((acc, qty) => acc + qty, 0);
    onCartChanged(nextTotal, nextQuantities);
  };

  const add = async (id: number, rethrow = false) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setActionError('');
    try {
      const res = await cartApi.addItem(id, 1);
      const nextQty =
        typeof res?.quantity === 'number' ? res.quantity : (cartQuantities[id] ?? 0) + 1;
      syncCartMap(id, nextQty);
      setNotice('Книга добавлена в корзину');
    } catch (failure) {
      setNotice('');
      if (rethrow) {
        throw failure;
      }
      setActionError(failure instanceof ApiError ? failure.message : 'Не удалось добавить книгу');
    }
  };

  const decrement = async (id: number, rethrow = false) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setActionError('');
    try {
      const res = await cartApi.removeItem(id, 1);
      const nextQty =
        typeof res?.quantity === 'number'
          ? res.quantity
          : Math.max(0, (cartQuantities[id] ?? 1) - 1);
      syncCartMap(id, nextQty);
      setNotice(nextQty === 0 ? 'Книга удалена из корзины' : '');
    } catch (failure) {
      setNotice('');
      if (rethrow) {
        throw failure;
      }
      setActionError(failure instanceof ApiError ? failure.message : 'Не удалось обновить корзину');
    }
  };

  const handleCardMessageSeller = onMessageSeller
    ? async (book: BookListItem) => {
        setNotice('');
        setActionError('');
        try {
          await onMessageSeller(book);
        } catch (failure) {
          setActionError(
            failure instanceof ApiError ? failure.message : 'Не удалось открыть чат с продавцом'
          );
        }
      }
    : undefined;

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
          {filterFields.map(([name, label, type]) => {
            const value = draft.get(name) ?? '';
            const isSelect = type === 'condition' || type === 'year' || type === 'sort';
            const options = isSelect ? selectOptions[type] : [];
            return (
              <label key={name}>{label}
                {isSelect ? (
                  <select value={value} onChange={(event) => change(name, event.target.value)}>
                    {value && !options.some(([key]) => key === value) && <option value={value}>{value}</option>}
                    {options.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
                  </select>
                ) : (
                  <input type={type} value={value} onChange={(event) => change(name, event.target.value)}
                    min={type === 'number' ? 0 : undefined}
                    step={type === 'number' ? '0.01' : undefined}
                    placeholder={type === 'number' ? '₽' : undefined} />
                )}
              </label>
            );
          })}
          <label>Жанр
            <input
              type="text"
              value={draft.get('genre') ?? ''}
              onChange={(event) => change('genre', event.target.value)}
              placeholder="Любой жанр"
            />
            <span className="text-[11px] font-normal text-muted">
              Оставьте пустым, чтобы посмотреть все жанры
            </span>
          </label>
          <label>Категория
            <select value={draft.get('category_id') ?? ''} onChange={(event) => change('category_id', event.target.value)}>
              <option value="">Все категории</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </label>
          <label>Регион
            <select value={draft.get('region') ?? ''} onChange={(event) => change('region', event.target.value)}>
              <option value="">Любой</option>
              {regions.map((regionName) => (
                <option key={regionName} value={regionName}>{regionName}</option>
              ))}
            </select>
            <span className="text-[11px] font-normal text-muted">
              Показаны только те регионы, где есть книги
            </span>
          </label>
          <fieldset className="m-0 rounded-xl border border-line bg-field/50 p-3">
            <legend className="px-1 text-xs font-semibold text-ink">Опции</legend>
            <div className="grid gap-2 pt-1">
              {DEAL_TYPE_OPTIONS.map((option) => {
                const checked = draft.getAll('deal_type').includes(option.value);
                return (
                  <label
                    key={option.value}
                    className="!flex !items-center !gap-2 text-xs font-medium cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDealType(option.value)}
                      className="!h-4 !min-h-0 !w-4 shrink-0 cursor-pointer accent-brand"
                    />
                    <span>{option.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="catalog-filter-actions">
            <button type="submit" className="btn btn-primary">Применить</button>
            <button type="button" className="btn btn-secondary" onClick={() => {
              setDraft(new URLSearchParams());
              navigate(new URLSearchParams());
            }}>Сбросить</button>
          </div>
        </form>
        <div className="storefront-content">
          {isHome && recommendationSession && (
            <Recommendations
              session={recommendationSession}
              revision={recommendationRevision}
              paused={hasOpenBook}
              onOpen={openBook}
              onAdd={add}
              onDecrement={decrement}
              onOpenCart={onOpenCart}
              onMessageSeller={handleCardMessageSeller}
              cartQuantities={cartQuantities}
              currentUserId={user?.id}
            />
          )}
          <div className="catalog-results" aria-busy={loading}>
            {actionError && <div className="alert alert-error mb-3" role="alert">{actionError}</div>}
            {notice && <p role="status">{notice}</p>}
            {loading && <p role="status">Загрузка книг…</p>}
            {error && <div role="alert">{error} <button type="button" onClick={() => setRetry(retry + 1)}>Повторить</button></div>}
            {!loading && data?.items.length === 0 && <p>Книг по заданным фильтрам пока нет.</p>}
            {!loading && !!data?.items.length && (
              <>
                <div className="book-grid">
                  {data.items.map((book) => (
                    <StorefrontCard
                      key={book.id}
                      book={book}
                      onOpen={openBook}
                      onAdd={add}
                      onDecrement={decrement}
                      onOpenCart={onOpenCart}
                      onMessageSeller={handleCardMessageSeller}
                      cartQuantities={cartQuantities}
                      currentUserId={user?.id}
                    />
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
      </div>
      {hasOpenBook && (
        <BookModal
          key={bookId}
          bookId={bookId}
          onClose={closeBook}
          onAddToCart={(id) => add(id, true)}
          onDecrementFromCart={(id) => decrement(id, true)}
          onOpenCart={onOpenCart}
          inCartQty={cartQuantities[bookId] ?? 0}
          canAddToCart={Boolean(user)}
          onMessageSeller={onMessageSeller}
          currentUserId={user?.id}
          recommendationSession={recommendationSession}
          isRestoringSession={isRestoring}
          onViewRecorded={refreshRecommendations}
        />
      )}
    </section>
  );
}
