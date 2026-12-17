import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Camera, Pencil, Plus, Trash2, X } from 'lucide-react';
import { ApiError, catalogApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  belongsToField,
  editionFields,
  isEditionCharacteristic,
  trimEditionText,
} from '../editionCharacteristics';
import type { BookDetail, BookListItem, Category } from '../types';

interface CharDraft {
  name: string;
  value: string;
}

const blankEdition = { condition: '', publisher: '', year: '' };
const CONDITION_PRESETS = ['Новое', 'Отличное', 'Хорошее', 'Б/у'] as const;

export function SellerPage() {
  const { user, becomeSeller } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [publishedBooks, setPublishedBooks] = useState<BookListItem[]>([]);
  const [recentCreated, setRecentCreated] = useState<BookDetail[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('1');
  const [categoryId, setCategoryId] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [chars, setChars] = useState<CharDraft[]>([{ name: 'Переплёт', value: 'Твёрдый' }]);

  const [edition, setEdition] = useState(blankEdition);
  const [originalEdition, setOriginalEdition] = useState(blankEdition);
  const [originalChars, setOriginalChars] = useState<CharDraft[]>([]);
  const [originalEditionChars, setOriginalEditionChars] = useState<CharDraft[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [cats, page] = await Promise.all([
        catalogApi.listCategories(),
        catalogApi.listItems({ page: 1, size: 100 }),
      ]);
      setCategories(cats);
      if (cats.length > 0) {
        setCategoryId((prev) => prev || String(cats[0].id));
      }
      setPublishedBooks(page.items.filter((item) => item.seller_id === user?.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось загрузить данные продавца');
    }
  }, [user?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setAuthor('');
    setDescription('');
    setPrice('');
    setStock('1');
    setImageUrl('');
    setEdition(blankEdition);
    setOriginalEdition(blankEdition);
    setOriginalEditionChars([]);
    setOriginalChars([]);
    setChars([{ name: 'Переплёт', value: 'Твёрдый' }]);
  };

  const handleSubmitBook = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const yearText = trimEditionText(edition.year);
    if (
      edition.year !== originalEdition.year &&
      yearText &&
      !/^[1-9][0-9]{0,3}$/.test(yearText)
    ) {
      setError('Укажите год от 1 до 9999 без ведущих нулей.');
      return;
    }
    setSubmitting(true);

    const cleanChars = chars.flatMap((entry) => {
      if (originalChars.includes(entry)) return [entry];
      const name = entry.name.trim();
      const value = entry.value.trim();
      return name && value ? [{ name, value }] : [];
    });

    const editionChars = editionFields.flatMap(([key, label]) => {
      if (edition[key] === originalEdition[key]) {
        return originalEditionChars.filter((entry) => belongsToField(entry.name, key, label));
      }
      const value = trimEditionText(edition[key]);
      return value ? [{ name: label, value }] : [];
    });

    const payload = {
      title: title.trim(),
      author: author.trim(),
      description: description.trim(),
      price: Number(price),
      category_id: Number(categoryId),
      stock: Number(stock),
      image_url: imageUrl.trim() || null,
      characteristics: [...cleanChars, ...editionChars],
    };

    try {
      if (editingId !== null) {
        const updated = await catalogApi.updateItem(editingId, payload);
        setSuccess(`Книга «${updated.title}» обновлена`);
        setRecentCreated((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      } else {
        if (user?.role === 'CLIENT') {
          await becomeSeller();
        }
        const created = await catalogApi.createItem(payload);
        setSuccess(`Книга «${created.title}» создана и отправлена на модерацию (PENDING)`);
        setRecentCreated((prev) => [created, ...prev]);
      }
      resetForm();
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось сохранить книгу');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEdit = async (bookId: number) => {
    setError(null);
    try {
      const detail = await catalogApi.getItem(bookId);
      setEditingId(detail.id);
      setTitle(detail.title);
      setAuthor(detail.author);
      setDescription(detail.description);
      setPrice(String(detail.price));
      setStock(String(detail.stock));
      setCategoryId(String(detail.category_id));
      setImageUrl(detail.image_url ?? '');
      const ordered = [...detail.characteristics].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
      const rawYear = ordered
        .slice()
        .reverse()
        .find(
          (entry) =>
            belongsToField(entry.name, 'year', 'Год издания') && trimEditionText(entry.value)
        );
      const activeEdition = {
        condition: detail.condition ?? '',
        publisher: detail.publisher ?? '',
        year: detail.year == null ? trimEditionText(rawYear?.value ?? '') : String(detail.year),
      };
      setEdition(activeEdition);
      setOriginalEdition(activeEdition);
      setOriginalEditionChars(
        ordered
          .filter((entry) => isEditionCharacteristic(entry.name))
          .map(({ name, value }) => ({ name, value }))
      );
      const otherChars = ordered
        .filter((entry) => !isEditionCharacteristic(entry.name))
        .map(({ name, value }) => ({ name, value }));
      setOriginalChars(otherChars);
      setChars(otherChars);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось открыть книгу на редактирование');
    }
  };

  const handleDelete = async (bookId: number) => {
    setError(null);
    try {
      await catalogApi.deleteItem(bookId);
      setRecentCreated((prev) => prev.filter((b) => b.id !== bookId));
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось удалить книгу');
    }
  };

  const trimmedPreviewUrl = imageUrl.trim();

  return (
    <section className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Кабинет продавца</h1>
          <p className="mt-1 text-sm text-muted">
            Размещайте книги на витрине и управляйте остатками в одном месте.
          </p>
        </div>
      </div>

      {user?.role === 'CLIENT' && (
        <div className="alert alert-warning">
          Вы сейчас в роли покупателя (CLIENT). При публикации первого объявления аккаунту
          автоматически будет выдана роль продавца (SELLER), а покупки останутся доступны.
        </div>
      )}
      {error && <div className="alert alert-error">{error}</div>}
      {success && <div className="alert alert-success">{success}</div>}
      {categories.length === 0 && (
        <div className="alert alert-warning">
          В каталоге пока нет категорий. Добавлять книги можно будет после того, как модератор
          создаст хотя бы одну категорию.
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.25fr_0.95fr]">
        <div className="card p-6 sm:p-7">
          <h2 className="m-0 mb-6 text-2xl font-bold tracking-tight text-ink">
            {editingId ? `Редактирование книги #${editingId}` : 'Добавить новую книгу'}
          </h2>

          <form onSubmit={handleSubmitBook} className="space-y-8">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="seller-title" className="block text-sm font-semibold text-ink">
                  Название
                </label>
                <div className="relative">
                  <input
                    id="seller-title"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Например, Мастер и Маргарита"
                    className={title ? 'pr-10' : ''}
                  />
                  {title && (
                    <button
                      type="button"
                      aria-label="Очистить название"
                      onClick={() => setTitle('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seller-author" className="block text-sm font-semibold text-ink">
                  Автор
                </label>
                <div className="relative">
                  <input
                    id="seller-author"
                    required
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="Имя и фамилия автора"
                    className={author ? 'pr-10' : ''}
                  />
                  {author && (
                    <button
                      type="button"
                      aria-label="Очистить автора"
                      onClick={() => setAuthor('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-muted">
                  Если автор неизвестен или это сборник, укажите «Другой».
                </p>
              </div>
            </div>

            <div className="border-t border-line pt-6 space-y-4">
              <div>
                <h3 className="m-0 text-lg font-bold text-ink">Состояние</h3>
                <p className="mt-1 text-xs text-muted">
                  Выберите быстрый вариант или уточните состояние текстом.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {CONDITION_PRESETS.map((preset) => {
                  const selected = trimEditionText(edition.condition) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setEdition({ ...edition, condition: preset })}
                      className={`min-h-10 rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-ink text-white shadow-xs'
                          : 'bg-field text-ink hover:bg-field-hover'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seller-condition" className="block text-sm font-semibold text-ink">
                  Состояние
                </label>
                <div className="relative">
                  <input
                    id="seller-condition"
                    value={edition.condition}
                    maxLength={255}
                    onChange={(event) =>
                      setEdition({ ...edition, condition: event.target.value })
                    }
                    placeholder="Новое, отличное, следы чтения..."
                    className={edition.condition ? 'pr-10' : ''}
                  />
                  {edition.condition && (
                    <button
                      type="button"
                      aria-label="Очистить состояние"
                      onClick={() => setEdition({ ...edition, condition: '' })}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="border-t border-line pt-6 space-y-4">
              <div>
                <h3 className="m-0 text-lg font-bold text-ink">Характеристики</h3>
                <p className="mt-1 text-xs text-muted">
                  Укажите их, чтобы покупателям было проще найти объявление.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seller-category" className="block text-sm font-semibold text-ink">
                  Категория
                </label>
                <select
                  id="seller-category"
                  required
                  value={categoryId}
                  disabled={categories.length === 0}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <option value="" disabled>
                    Выберите категорию
                  </option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="seller-publisher" className="block text-sm font-semibold text-ink">
                    Издательство
                  </label>
                  <div className="relative">
                    <input
                      id="seller-publisher"
                      value={edition.publisher}
                      maxLength={255}
                      onChange={(event) =>
                        setEdition({ ...edition, publisher: event.target.value })
                      }
                      placeholder="Например, Эксмо"
                      className={edition.publisher ? 'pr-10' : ''}
                    />
                    {edition.publisher && (
                      <button
                        type="button"
                        aria-label="Очистить издательство"
                        onClick={() => setEdition({ ...edition, publisher: '' })}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="seller-year" className="block text-sm font-semibold text-ink">
                    Год издания
                  </label>
                  <div className="relative">
                    <input
                      id="seller-year"
                      value={edition.year}
                      maxLength={4}
                      inputMode="numeric"
                      onChange={(event) => setEdition({ ...edition, year: event.target.value })}
                      placeholder="Например, 2021"
                      className={edition.year ? 'pr-10' : ''}
                    />
                    {edition.year && (
                      <button
                        type="button"
                        aria-label="Очистить год издания"
                        onClick={() => setEdition({ ...edition, year: '' })}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-ink">Дополнительные поля</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setChars((prev) => [...prev, { name: '', value: '' }])}
                  >
                    <Plus className="h-4 w-4" />
                    Добавить
                  </button>
                </div>

                {chars.map((ch, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                    <input
                      placeholder="Название (ISBN)"
                      value={ch.name}
                      onChange={(e) =>
                        setChars((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, name: e.target.value } : item
                          )
                        )
                      }
                    />
                    <input
                      placeholder="Значение"
                      value={ch.value}
                      onChange={(e) =>
                        setChars((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value } : item
                          )
                        )
                      }
                    />
                    <button
                      type="button"
                      aria-label="Удалить характеристику"
                      className="btn btn-danger-outline btn-sm px-3"
                      onClick={() => setChars((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-line pt-6 space-y-5">
              <h3 className="m-0 text-lg font-bold text-ink">Подробности</h3>

              <div className="space-y-2">
                <span className="block text-sm font-semibold text-ink">Фотография обложки</span>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <div className="flex h-32 w-28 shrink-0 flex-col items-center justify-center overflow-hidden rounded-2xl bg-field text-muted">
                    {trimmedPreviewUrl ? (
                      <img
                        src={trimmedPreviewUrl}
                        alt="Предпросмотр обложки"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <>
                        <Camera className="h-6 w-6 stroke-[1.75]" />
                        <span className="mt-1.5 text-xs font-medium">Обложка</span>
                      </>
                    )}
                  </div>

                  <div className="flex-1 space-y-1.5">
                    <label htmlFor="seller-image" className="block text-sm font-semibold text-ink">
                      URL обложки (необязательно)
                    </label>
                    <input
                      id="seller-image"
                      type="url"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://example.com/cover.jpg"
                    />
                    <p className="text-xs text-muted">
                      Вставьте прямую ссылку на изображение — превью появится слева.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seller-description" className="block text-sm font-semibold text-ink">
                  Описание
                </label>
                <textarea
                  id="seller-description"
                  rows={4}
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Расскажите о состоянии книги, заметках, особенностях издания..."
                />
                <p className="text-xs text-muted">
                  Не указывайте в описании телефон и e-mail — покупатели смогут написать вам в
                  личном чате.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="seller-price" className="block text-sm font-semibold text-ink">
                    Цена (₽)
                  </label>
                  <div className="relative">
                    <input
                      id="seller-price"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      className="pr-10"
                    />
                    <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted">
                      ₽
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="seller-stock" className="block text-sm font-semibold text-ink">
                    Остаток (шт.)
                  </label>
                  <input
                    id="seller-stock"
                    type="number"
                    min="0"
                    required
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 border-t border-line pt-5">
              <button
                type="submit"
                className="btn btn-primary min-h-12 px-6"
                disabled={submitting || categories.length === 0}
              >
                {submitting
                  ? 'Сохранение...'
                  : editingId
                    ? 'Сохранить изменения'
                    : 'Отправить на модерацию'}
              </button>
              {editingId && (
                <button
                  type="button"
                  className="btn btn-secondary min-h-12 px-5"
                  onClick={resetForm}
                >
                  Отмена
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="space-y-5">
          {recentCreated.length > 0 && (
            <div className="card space-y-3">
              <h3 className="m-0 text-base font-bold text-ink">
                Отправлено на модерацию в этой сессии
              </h3>
              <ul className="m-0 list-none space-y-3 p-0">
                {recentCreated.map((book) => (
                  <li
                    key={book.id}
                    className="flex items-center justify-between gap-3 rounded-xl bg-field/60 p-3"
                  >
                    <div className="min-w-0">
                      <strong className="block truncate text-sm text-ink">{book.title}</strong>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                        <span>{book.price.toFixed(2)} ₽</span>
                        <span className="badge">{book.status}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm shrink-0"
                      onClick={() => handleDelete(book.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Удалить
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="m-0 text-base font-bold text-ink">
                Мои опубликованные книги ({publishedBooks.length})
              </h3>
            </div>

            {publishedBooks.length === 0 ? (
              <p className="m-0 text-sm text-muted">Одобренных книг пока нет.</p>
            ) : (
              <ul className="m-0 list-none space-y-3 p-0">
                {publishedBooks.map((book) => (
                  <li
                    key={book.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3.5"
                  >
                    <div className="min-w-0">
                      <strong className="block truncate text-sm font-semibold text-ink">
                        {book.title}
                      </strong>
                      <div className="mt-0.5 text-xs text-muted">
                        {book.author} · {book.price.toFixed(2)} ₽ · Остаток: {book.stock}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleStartEdit(book.id)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Править
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => handleDelete(book.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Удалить
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
