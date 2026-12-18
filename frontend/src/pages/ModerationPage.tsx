import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Ban, Check, Plus, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { ApiError, catalogApi } from '../api/client';
import type { Category, ModerationTargetStatus, PaginatedBooks } from '../types';

export function ModerationPage() {
  const [data, setData] = useState<PaginatedBooks | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catSubmitting, setCatSubmitting] = useState(false);
  const [catSuccess, setCatSuccess] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, cats] = await Promise.all([
        catalogApi.listModerationItems(page, 20),
        catalogApi.listCategories(),
      ]);
      if (res.items.length === 0 && page > 1 && res.pages < page) {
        setPage(Math.max(1, res.pages));
        return;
      }
      setData(res);
      setCategories(cats);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось загрузить данные модерации');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleSetStatus = async (itemId: number, status: ModerationTargetStatus) => {
    setBusyId(itemId);
    setError(null);
    try {
      await catalogApi.updateItemStatus(itemId, status);
      await loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось изменить статус');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (itemId: number) => {
    setBusyId(itemId);
    setError(null);
    try {
      await catalogApi.deleteItem(itemId);
      await loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось удалить товар');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCatSuccess(null);
    setCatSubmitting(true);
    try {
      const created = await catalogApi.createCategory({
        name: catName.trim(),
        slug: catSlug.trim().toLowerCase(),
      });
      setCategories((prev) => [...prev, created]);
      setCatName('');
      setCatSlug('');
      setCatSuccess(`Категория «${created.name}» создана`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось создать категорию');
    } finally {
      setCatSubmitting(false);
    }
  };

  return (
    <section className="stack-lg">
      <div className="page-header">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <h1>Панель модератора</h1>
        </div>
        {data && <span className="badge">Ожидают проверки: {data.total}</span>}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {catSuccess && <div className="alert alert-success">{catSuccess}</div>}

      <div className="card space-y-5 p-6">
        <h2 className="m-0 text-lg font-bold text-ink">Категории каталога</h2>
        <form onSubmit={handleCreateCategory} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="mod-cat-name" className="block text-sm font-semibold text-ink">
                Название
              </label>
              <input
                id="mod-cat-name"
                required
                minLength={2}
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Научная фантастика"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="mod-cat-slug" className="block text-sm font-semibold text-ink">
                Slug (латиница)
              </label>
              <input
                id="mod-cat-slug"
                required
                minLength={2}
                value={catSlug}
                onChange={(e) => setCatSlug(e.target.value)}
                placeholder="sci-fi"
              />
            </div>
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={catSubmitting}>
              <Plus className="h-4 w-4" />
              {catSubmitting ? 'Создание...' : 'Создать категорию'}
            </button>
          </div>
        </form>

        {categories.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            {categories.map((cat) => (
              <span key={cat.id} className="badge">
                {cat.name} ({cat.slug})
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-4">
        <h2 className="m-0 text-lg font-bold text-ink">Очередь модерации (PENDING)</h2>
        {loading && <p className="text-sm text-muted">Загрузка...</p>}

        {!loading && data && data.items.length === 0 && (
          <div className="card empty-state">
            <p className="m-0 text-sm text-muted">
              Все товары проверены — очередь модерации пуста.
            </p>
          </div>
        )}

        {!loading && data && data.items.length > 0 && (
          <div className="stack">
            {data.items.map((book) => {
              const busy = busyId === book.id;
              return (
                <div
                  key={book.id}
                  className="card flex flex-wrap items-center justify-between gap-4 p-5"
                >
                  <div className="space-y-1">
                    <h3 className="m-0 text-base font-bold text-ink">
                      #{book.id} {book.title}
                    </h3>
                    <p className="m-0 text-sm text-muted">{book.author}</p>
                    <p className="m-0 text-xs text-muted">
                      Цена: {book.price.toFixed(2)} ₽ · Остаток: {book.stock} · Продавец:{' '}
                      <code>{book.seller_id}</code>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => handleSetStatus(book.id, 'APPROVED')}
                    >
                      <Check className="h-4 w-4" />
                      Одобрить
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => handleSetStatus(book.id, 'REJECTED')}
                    >
                      <XCircle className="h-4 w-4" />
                      Отклонить
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busy}
                      onClick={() => handleSetStatus(book.id, 'BLOCKED')}
                    >
                      <Ban className="h-4 w-4" />
                      Заблокировать
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      disabled={busy}
                      onClick={() => handleDelete(book.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                      Удалить
                    </button>
                  </div>
                </div>
              );
            })}

            {data.pages > 1 && (
              <div className="pagination">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Назад
                </button>
                <span className="text-sm text-muted">
                  Страница {data.page} из {data.pages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= data.pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Вперёд
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
