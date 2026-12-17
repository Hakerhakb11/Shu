import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, catalogApi } from '../api/client';
import { belongsToField, editionFields, isEditionCharacteristic, trimEditionText } from '../editionCharacteristics';
import { useAuth } from '../context/AuthContext';
import type { BookDetail, BookListItem, Category } from '../types';

interface CharDraft {
  name: string;
  value: string;
}

const blankEdition = { condition: '', publisher: '', year: '' };

export function SellerPage() {
  const { user, becomeSeller } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [publishedBooks, setPublishedBooks] = useState<BookListItem[]>([]);
  const [authors, setAuthors] = useState<string[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [authorMenuOpen, setAuthorMenuOpen] = useState(false);
  const [genreMenuOpen, setGenreMenuOpen] = useState(false);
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
  const [photos, setPhotos] = useState<File[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState('');
  const [descriptionSourceId, setDescriptionSourceId] = useState<number>();
  const scanRequest = useRef<AbortController | null>(null);
  const scanKey = useRef('');
  const photoInput = useRef<HTMLInputElement>(null);
  const [categorySearch, setCategorySearch] = useState('');
  const categoryGroups = new Map<string, Category[]>();
  const categoryQuery = categorySearch.trim().toLocaleLowerCase('ru');
  for (const cat of [...categories].sort((a, b) => a.name.localeCompare(b.name, 'ru'))) {
    if (String(cat.id) !== categoryId && !cat.name.toLocaleLowerCase('ru').includes(categoryQuery)) {
      continue;
    }
    const initial = Array.from(cat.name.trim())[0]?.toLocaleUpperCase('ru') ?? '…';
    const letter = /\p{L}/u.test(initial) ? initial : '#';
    const group = categoryGroups.get(letter) ?? [];
    group.push(cat);
    categoryGroups.set(letter, group);
  }

  const loadData = useCallback(async () => {
    try {
      const cats = await catalogApi.listCategories();
      const [authorOptions, genreOptions] = await Promise.all([
        catalogApi.getBookAuthors(),
        catalogApi.getBookGenres(),
      ]);
      setCategories(cats);
      setAuthors(authorOptions);
      setGenres(genreOptions);
      const page = await catalogApi.listItems({ page: 1, size: 100 });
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

  useEffect(() => () => scanRequest.current?.abort(), []);

  const clearScan = () => {
    setPhotos([]);
    setScanMessage('');
    setDescriptionSourceId(undefined);
    scanKey.current = '';
    if (photoInput.current) photoInput.current.value = '';
  };

  const recognizePhotos = async () => {
    if (!photos.length || scanRequest.current) return;
    if (photos.length > 3 || photos.reduce((total, file) => total + file.size, 0) > 8 * 1024 * 1024) {
      setScanMessage('Выберите до трёх фото общим размером не более 8 МиБ.');
      return;
    }
    if (photos.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
      setScanMessage('Поддерживаются только JPEG, PNG и WebP.');
      return;
    }
    const controller = new AbortController();
    scanRequest.current = controller;
    scanKey.current ||= Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    setScanning(true);
    setScanMessage('');
    try {
      const response = await catalogApi.suggestFromPhotos(photos, scanKey.current, controller.signal);
      if (response.result) {
        const { book, description: recognized, description_id: sourceId } = response.result;
        if (book.title) setTitle(book.title);
        if (book.author) setAuthor(book.author);
        setEdition((current) => ({
          condition: current.condition,
          publisher: book.publisher ?? current.publisher,
          year: book.year == null ? current.year : String(book.year),
        }));
        setChars((current) => {
          const next = current.filter((entry) => !['ISBN', 'Страниц'].includes(entry.name));
          if (book.isbn) next.push({ name: 'ISBN', value: book.isbn });
          if (book.pages) next.push({ name: 'Страниц', value: String(book.pages) });
          if (book.binding && !next.some((entry) => entry.name === 'Переплёт')) {
            next.push({ name: 'Переплёт', value: book.binding });
          }
          return next;
        });
        if (recognized) {
          setDescription(recognized);
          setDescriptionSourceId(sourceId ?? undefined);
        }
      }
      setScanMessage(response.hint ?? 'Проверьте заполненные поля перед сохранением.');
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status !== 409) scanKey.current = '';
      setScanMessage(err instanceof ApiError ? err.message : 'Не удалось распознать книгу.');
    } finally {
      scanRequest.current = null;
      if (!controller.signal.aborted) setScanning(false);
    }
  };

  const resetForm = () => {
    clearScan();
    setCategorySearch('');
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
    if (scanRequest.current) return;
    setError(null);
    setSuccess(null);
    const yearText = trimEditionText(edition.year);
    if (edition.year !== originalEdition.year && yearText && !/^[1-9][0-9]{0,3}$/.test(yearText)) {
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
      description_source_id: descriptionSourceId,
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
      if (scanRequest.current) return;
      clearScan();
      setCategorySearch('');
      setEditingId(detail.id);
      setTitle(detail.title);
      setAuthor(detail.author);
      setDescription(detail.description);
      setPrice(String(detail.price));
      setStock(String(detail.stock));
      setCategoryId(String(detail.category_id));
      setImageUrl(detail.image_url ?? '');
      const ordered = [...detail.characteristics].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
      const rawYear = ordered.slice().reverse().find((entry) =>
        belongsToField(entry.name, 'year', 'Год издания') && trimEditionText(entry.value),
      );
      const activeEdition = {
        condition: detail.condition ?? '',
        publisher: detail.publisher ?? '',
        year: detail.year == null ? trimEditionText(rawYear?.value ?? '') : String(detail.year),
      };
      setEdition(activeEdition);
      setOriginalEdition(activeEdition);
      setOriginalEditionChars(ordered.filter((entry) => isEditionCharacteristic(entry.name)).map(({ name, value }) => ({ name, value })));
      const otherChars = ordered.filter((entry) => !isEditionCharacteristic(entry.name)).map(({ name, value }) => ({ name, value }));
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

  return (
    <section className="stack-lg">
      <h1>Кабинет продавца</h1>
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

      <div className="two-col">
        <div className="card">
          <h2>{editingId ? `Редактирование книги #${editingId}` : 'Добавить новую книгу'}</h2>
          <form onSubmit={handleSubmitBook} className="form">
            <label>
              Фото книги
              <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" multiple
                disabled={scanning || submitting}
                onChange={(e) => {
                  setPhotos(Array.from(e.target.files ?? []));
                  scanKey.current = '';
                  setScanMessage('');
                }} />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={recognizePhotos}
                disabled={!photos.length || scanning || submitting}>
                {scanning ? 'Распознаём книгу…' : 'Распознать по фото'}
              </button>
            </div>
            {scanMessage && <div role="status">{scanMessage}</div>}
            <label>
              Название
              <input required readOnly={scanning} value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Автор
              <div className="suggestion-field">
                <input required readOnly={scanning} value={author}
                  onFocus={() => setAuthorMenuOpen(true)}
                  onBlur={() => window.setTimeout(() => setAuthorMenuOpen(false), 120)}
                  onChange={(e) => setAuthor(e.target.value)} />
                {authorMenuOpen && <div className="suggestion-menu">
                  {authors.filter((item) => item.toLocaleLowerCase('ru').includes(author.toLocaleLowerCase('ru'))).slice(0, 30).map((item) => (
                    <button type="button" key={item} onMouseDown={() => { setAuthor(item); setAuthorMenuOpen(false); }}>{item}</button>
                  ))}
                </div>}
              </div>
            </label>
            <label>
              Жанр
              <div className="suggestion-field">
                <input readOnly={scanning} value={chars.find((item) => item.name === 'Жанр')?.value ?? ''}
                  onFocus={() => setGenreMenuOpen(true)}
                  onBlur={() => window.setTimeout(() => setGenreMenuOpen(false), 120)}
                  onChange={(e) => setChars((current) => [...current.filter((item) => item.name !== 'Жанр'), { name: 'Жанр', value: e.target.value }])} />
                {genreMenuOpen && <div className="suggestion-menu">
                  {genres.slice(0, 50).map((item) => (
                    <button type="button" key={item} onMouseDown={() => { setChars((current) => [...current.filter((entry) => entry.name !== 'Жанр'), { name: 'Жанр', value: item }]); setGenreMenuOpen(false); }}>{item}</button>
                  ))}
                </div>}
              </div>
            </label>
            {categories.length > 1 && <label>
              Поиск категории
              <input type="search" value={categorySearch}
                onChange={(e) => setCategorySearch(e.target.value)} placeholder="Название категории" />
            </label>}
            <label>
              Категория
              <select
                aria-label="Категория"
                required
                value={categoryId}
                disabled={categories.length === 0}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="" disabled>
                  Выберите категорию
                </option>
                {[...categoryGroups].map(([letter, group]) => (
                  <optgroup key={letter} label={letter}>
                    {group.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <div className="form-row">
              <label>
                Цена (₽)
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </label>
              <label>
                Остаток (шт.)
                <input
                  type="number"
                  min="0"
                  required
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                />
              </label>
            </div>
            <label>
              URL обложки (необязательно)
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://example.com/cover.jpg"
              />
            </label>
            <label>
              Описание
              <textarea
                rows={3}
                required
                readOnly={scanning}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <div className="seller-edition">
              {editionFields.map(([key, label]) => (
                <label key={key}>{label}
                  <input value={edition[key]} maxLength={key === 'year' ? 4 : 255}
                    inputMode={key === 'year' ? 'numeric' : undefined}
                    onChange={(event) => setEdition({ ...edition, [key]: event.target.value })} />
                </label>
              ))}
            </div>

            <div>
              <div className="inline-between">
                <span className="label-text">Характеристики</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setChars((prev) => [...prev, { name: '', value: '' }])}
                >
                  + Добавить
                </button>
              </div>
              {chars.map((ch, idx) => (
                <div key={idx} className="char-edit-row">
                  <input
                    placeholder="Название (ISBN)"
                    value={ch.name}
                    onChange={(e) =>
                      setChars((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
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
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => setChars((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || scanning || categories.length === 0}
              >
                {submitting
                  ? 'Сохранение...'
                  : editingId
                    ? 'Сохранить изменения'
                    : 'Отправить на модерацию'}
              </button>
              {editingId && (
                <button type="button" className="btn btn-secondary" onClick={resetForm} disabled={scanning}>
                  Отмена
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="stack">
          {recentCreated.length > 0 && (
            <div className="card">
              <h3>Отправлено на модерацию в этой сессии</h3>
              <ul className="simple-list">
                {recentCreated.map((book) => (
                  <li key={book.id} className="inline-between">
                    <span>
                      <strong>{book.title}</strong> — {book.price.toFixed(2)} ₽{' '}
                      <span className="badge">{book.status}</span>
                    </span>
                    <button
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => handleDelete(book.id)}
                    >
                      Удалить
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card">
            <h3>Мои опубликованные книги ({publishedBooks.length})</h3>
            {publishedBooks.length === 0 ? (
              <p className="muted">Одобренных книг пока нет.</p>
            ) : (
              <ul className="simple-list">
                {publishedBooks.map((book) => (
                  <li key={book.id} className="inline-between">
                    <div>
                      <strong>{book.title}</strong>
                      <div className="muted">
                        {book.author} · {book.price.toFixed(2)} ₽ · Остаток: {book.stock}
                      </div>
                    </div>
                    <div className="inline-gap">
                      <button
                        className="btn btn-secondary btn-sm"
                        disabled={scanning}
                        onClick={() => handleStartEdit(book.id)}
                      >
                        Править
                      </button>
                      <button
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => handleDelete(book.id)}
                      >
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
