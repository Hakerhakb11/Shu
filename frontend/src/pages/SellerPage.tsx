import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  CreditCard,
  Lock,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, catalogApi, paymentApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DEAL_TYPE_OPTIONS, isZeroPriceDeal, POPULAR_REGIONS } from '../dealTypes';
import {
  belongsToField,
  editionFields,
  isEditionCharacteristic,
  trimEditionText,
} from '../editionCharacteristics';
import type {
  BookDetail,
  BookListItem,
  Category,
  DealType,
  ScanAccessStatus,
  ScanPlanCode,
} from '../types';

interface CharDraft {
  name: string;
  value: string;
}

const blankEdition = { condition: '', publisher: '', year: '' };
const CONDITION_PRESETS = ['Новое', 'Отличное', 'Хорошее', 'Б/у'] as const;

interface SellerPageProps {
  returnedScanOrderId?: string | null;
  onReturnedScanOrderHandled?: () => void;
}

export function SellerPage({
  returnedScanOrderId = null,
  onReturnedScanOrderHandled,
}: SellerPageProps) {
  const { user, becomeSeller } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [publishedBooks, setPublishedBooks] = useState<BookListItem[]>([]);
  const [authors, setAuthors] = useState<string[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [titles, setTitles] = useState<string[]>([]);
  const [titleMenuOpen, setTitleMenuOpen] = useState(false);
  const [authorMenuOpen, setAuthorMenuOpen] = useState(false);
  const [genreMenuOpen, setGenreMenuOpen] = useState(false);
  const [recentCreated, setRecentCreated] = useState<BookDetail[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [dealType, setDealType] = useState<DealType>('SELL_ONLY');
  const [region, setRegion] = useState('');
  const [regionMenuOpen, setRegionMenuOpen] = useState(false);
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
  const [scanAccess, setScanAccess] = useState<ScanAccessStatus | null>(null);
  const [purchasingPlan, setPurchasingPlan] = useState<ScanPlanCode | null>(null);
  const [scanBanner, setScanBanner] = useState<{
    kind: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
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
        catalogApi.getBookAuthors().catch(() => [] as string[]),
        catalogApi.getBookGenres().catch(() => [] as string[]),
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

  const loadScanAccess = useCallback(async () => {
    try {
      const status = await paymentApi.getScanAccess();
      setScanAccess(status);
    } catch {
      // Сервис оплаты может быть отключён в изолированных тестах
    }
  }, []);

  useEffect(() => {
    void loadScanAccess();
  }, [loadScanAccess]);

  useEffect(() => {
    if (!returnedScanOrderId) return;
    let active = true;
    void paymentApi
      .syncOrder(returnedScanOrderId)
      .then(async (order) => {
        if (!active) return;
        await loadScanAccess();
        if (!active) return;
        if (order.status === 'PAID') {
          setScanBanner({
            kind: 'success',
            text: 'Оплата прошла успешно! Вам доступна генерация по фото.',
          });
        } else if (order.status === 'CANCELED') {
          setScanBanner({
            kind: 'error',
            text: 'Платёж отменён. Генерация по фото пока не активирована.',
          });
        } else {
          setScanBanner({
            kind: 'warning',
            text: 'Платёж ещё обрабатывается ЮKassa. Проверьте статус в разделе «Заказы».',
          });
        }
      })
      .catch((failure) => {
        if (!active) return;
        setScanBanner({
          kind: 'error',
          text:
            failure instanceof ApiError
              ? failure.message
              : 'Не удалось подтвердить оплату генерации',
        });
      })
      .finally(() => {
        onReturnedScanOrderHandled?.();
      });
    return () => {
      active = false;
    };
  }, [returnedScanOrderId, loadScanAccess, onReturnedScanOrderHandled]);

  const handleBuyScanPlan = async (planCode: ScanPlanCode) => {
    setPurchasingPlan(planCode);
    setScanBanner(null);
    setScanMessage('');
    try {
      const order = await paymentApi.checkoutScanPlan(planCode, window.location.origin);
      if (order.confirmation_url) {
        window.location.assign(order.confirmation_url);
        return;
      }
      await loadScanAccess();
    } catch (failure) {
      setScanBanner({
        kind: 'error',
        text:
          failure instanceof ApiError
            ? failure.message
            : 'Не удалось создать платёж в тестовой ЮKassa',
      });
      setPurchasingPlan(null);
    }
  };

  useEffect(() => () => scanRequest.current?.abort(), []);

  useEffect(() => {
    setTitles([]);
    if (!titleMenuOpen || scanning || title.trim().length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      catalogApi.getBookTitles(title).then((options) => {
        if (active) setTitles(options);
      }).catch(() => {});
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [title, titleMenuOpen, scanning]);

  const clearScan = () => {
    setPhotos([]);
    setScanMessage('');
    setDescriptionSourceId(undefined);
    scanKey.current = '';
    if (photoInput.current) photoInput.current.value = '';
  };

  const recognizePhotos = async () => {
    if (!photos.length || scanRequest.current) return;
    if (
      photos.length > 3 ||
      photos.reduce((total, file) => total + file.size, 0) > 8 * 1024 * 1024
    ) {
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
      if (user?.role === 'CLIENT') {
        await becomeSeller();
      }
      const response = await catalogApi.suggestFromPhotos(
        photos,
        scanKey.current,
        controller.signal
      );
      if (response.result) {
        const {
          book,
          description: recognized,
          description_id: sourceId,
          cover_image_url: coverUrl,
        } = response.result;
        if (book.title) setTitle(book.title);
        if (book.author) setAuthor(book.author);
        if (coverUrl) setImageUrl(coverUrl);
        setEdition((current) => ({
          condition: current.condition,
          publisher: book.publisher ?? current.publisher,
          year: book.year == null ? current.year : String(book.year),
        }));
        setChars((current) => {
          const replaced = new Set(['ISBN', 'Страниц']);
          if (book.binding) replaced.add('Переплёт');
          if (book.genres?.length) replaced.add('Жанр');
          const next = current.filter((entry) => !replaced.has(entry.name));
          if (book.isbn) next.push({ name: 'ISBN', value: book.isbn });
          if (book.pages) next.push({ name: 'Страниц', value: String(book.pages) });
          if (book.binding) next.push({ name: 'Переплёт', value: book.binding });
          if (book.genres?.length) next.push({ name: 'Жанр', value: book.genres[0] });
          return next;
        });
        if (editingId === null && book.genres?.length && categories.length > 0) {
          const normalizedGenres = book.genres.map((g) => g.toLocaleLowerCase('ru'));
          const matchedCategory = categories.find((cat) => {
            const catName = cat.name.toLocaleLowerCase('ru');
            return normalizedGenres.some(
              (g) => catName.includes(g) || g.includes(catName)
            );
          });
          if (matchedCategory) {
            setCategoryId(String(matchedCategory.id));
          }
        }
        if (recognized) {
          setDescription(recognized);
          setDescriptionSourceId(sourceId ?? undefined);
        }
      }
      setScanMessage(response.hint ?? 'Проверьте заполненные поля перед сохранением.');
      void loadScanAccess();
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
    setDealType('SELL_ONLY');
    setRegion('');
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
      description_source_id: descriptionSourceId,
      price: isZeroPriceDeal(dealType) ? 0 : Number(price),
      deal_type: dealType,
      region: region.trim() || null,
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
      setDealType(detail.deal_type ?? 'SELL_ONLY');
      setRegion(detail.region ?? '');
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
  const zeroPriceDeal = isZeroPriceDeal(dealType);
  const genreValue = chars.find((item) => item.name === 'Жанр')?.value ?? '';
  const filteredRegions = POPULAR_REGIONS.filter((item) =>
    item.toLocaleLowerCase('ru').includes(region.trim().toLocaleLowerCase('ru'))
  );
  const filteredAuthors = authors
    .filter((item) => item.toLocaleLowerCase('ru').includes(author.toLocaleLowerCase('ru')))
    .slice(0, 30);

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
            <div className="rounded-2xl border border-line bg-field/60 p-4 sm:p-5 space-y-3">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="m-0 text-base font-bold text-ink">Быстрое заполнение по фото</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    Загрузите 1–3 фото обложки или титульного листа (JPEG, PNG, WebP до 8 МиБ),
                    чтобы автоматически заполнить поля и аннотацию.
                  </p>
                </div>
              </div>

              {scanBanner && (
                <div
                  role="status"
                  className={`alert ${
                    scanBanner.kind === 'success'
                      ? 'alert-success'
                      : scanBanner.kind === 'error'
                        ? 'alert-error'
                        : 'alert-warning'
                  }`}
                >
                  {scanBanner.text}
                </div>
              )}

              {scanAccess?.has_access ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand/25 bg-brand-soft px-3.5 py-2.5 text-xs text-brand">
                  <span className="inline-flex items-center gap-2 font-bold">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    Вам доступна генерация
                  </span>
                  <span className="font-medium">
                    {scanAccess.has_monthly_subscription && scanAccess.subscription_expires_at
                      ? `Подписка до ${new Date(scanAccess.subscription_expires_at).toLocaleDateString('ru-RU')} · осталось: ${scanAccess.total_remaining}`
                      : `Доступно генераций: ${scanAccess.total_remaining}`}
                  </span>
                </div>
              ) : (
                scanAccess && (
                  <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                      <Lock className="h-4 w-4 shrink-0 text-muted" />
                      <span>
                        Распознавание по фото — платная функция. Оплатите пакет из 20 генераций или
                        подписку на месяц через ЮKassa:
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {scanAccess.plans.map((plan) => (
                        <button
                          key={plan.code}
                          type="button"
                          className={`btn btn-sm ${
                            plan.code === 'SCAN_MONTH' ? 'btn-primary' : 'btn-secondary'
                          }`}
                          disabled={purchasingPlan !== null || scanning}
                          onClick={() => void handleBuyScanPlan(plan.code)}
                        >
                          <CreditCard className="h-4 w-4" />
                          {purchasingPlan === plan.code
                            ? 'Переход в ЮKassa…'
                            : plan.code === 'SCAN_SINGLE'
                              ? `Купить ${plan.uses} генераций — ${plan.price.toFixed(0)} ₽`
                              : `Купить месяц генераций — ${plan.price.toFixed(0)} ₽`}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <label htmlFor="seller-photos" className="block text-sm font-semibold text-ink">
                    Фото книги
                  </label>
                  <input
                    id="seller-photos"
                    ref={photoInput}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={scanning || submitting}
                    className="cursor-pointer bg-surface file:mr-3 file:rounded-lg file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand"
                    onChange={(e) => {
                      setPhotos(Array.from(e.target.files ?? []));
                      scanKey.current = '';
                      setScanMessage('');
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-secondary shrink-0 min-h-11"
                  onClick={recognizePhotos}
                  disabled={
                    !photos.length ||
                    scanning ||
                    submitting ||
                    (scanAccess !== null && !scanAccess.has_access)
                  }
                >
                  <Sparkles className="h-4 w-4" />
                  {scanning ? 'Распознаём книгу…' : 'Распознать по фото'}
                </button>
              </div>

              {scanMessage && (
                <div
                  role="status"
                  className="rounded-xl bg-surface px-3.5 py-2.5 text-sm text-ink border border-line"
                >
                  {scanMessage}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="seller-title" className="block text-sm font-semibold text-ink">
                  Название
                </label>
                <div className="suggestion-field" onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setTitleMenuOpen(false);
                }}>
                  <div className="relative">
                    <input
                      id="seller-title"
                      required
                      readOnly={scanning}
                      value={title}
                      onFocus={() => setTitleMenuOpen(true)}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Например, Мастер и Маргарита"
                      className={title ? 'pr-10' : ''}
                    />
                    {title && !scanning && (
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
                  {titleMenuOpen && titles.length > 0 && !scanning && (
                    <div className="suggestion-menu">
                      {titles.map((item) => (
                        <button type="button" key={item} onClick={() => {
                          setTitle(item);
                          setTitleMenuOpen(false);
                        }}>{item}</button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seller-author" className="block text-sm font-semibold text-ink">
                  Автор
                </label>
                <div className="suggestion-field">
                  <div className="relative">
                    <input
                      id="seller-author"
                      required
                      readOnly={scanning}
                      value={author}
                      onFocus={() => setAuthorMenuOpen(true)}
                      onBlur={() => window.setTimeout(() => setAuthorMenuOpen(false), 120)}
                      onChange={(e) => setAuthor(e.target.value)}
                      placeholder="Имя и фамилия автора"
                      className={author ? 'pr-10' : ''}
                    />
                    {author && !scanning && (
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
                  {authorMenuOpen && filteredAuthors.length > 0 && (
                    <div className="suggestion-menu">
                      {filteredAuthors.map((item) => (
                        <button
                          type="button"
                          key={item}
                          onMouseDown={() => {
                            setAuthor(item);
                            setAuthorMenuOpen(false);
                          }}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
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
                      disabled={scanning}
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
                    readOnly={scanning}
                    value={edition.condition}
                    maxLength={255}
                    onChange={(event) =>
                      setEdition({ ...edition, condition: event.target.value })
                    }
                    placeholder="Новое, отличное, следы чтения..."
                    className={edition.condition ? 'pr-10' : ''}
                  />
                  {edition.condition && !scanning && (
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
                <label htmlFor="seller-genre" className="block text-sm font-semibold text-ink">
                  Жанр
                </label>
                <div className="suggestion-field">
                  <div className="relative">
                    <input
                      id="seller-genre"
                      readOnly={scanning}
                      value={genreValue}
                      onFocus={() => setGenreMenuOpen(true)}
                      onBlur={() => window.setTimeout(() => setGenreMenuOpen(false), 120)}
                      onChange={(e) =>
                        setChars((current) => [
                          ...current.filter((item) => item.name !== 'Жанр'),
                          { name: 'Жанр', value: e.target.value },
                        ])
                      }
                      placeholder="Выберите или введите жанр"
                      className={genreValue ? 'pr-10' : ''}
                    />
                    {genreValue && !scanning && (
                      <button
                        type="button"
                        aria-label="Очистить жанр"
                        onClick={() =>
                          setChars((current) => current.filter((item) => item.name !== 'Жанр'))
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  {genreMenuOpen && genres.length > 0 && (
                    <div className="suggestion-menu">
                      {genres.slice(0, 50).map((item) => (
                        <button
                          type="button"
                          key={item}
                          onMouseDown={() => {
                            setChars((current) => [
                              ...current.filter((entry) => entry.name !== 'Жанр'),
                              { name: 'Жанр', value: item },
                            ]);
                            setGenreMenuOpen(false);
                          }}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {categories.length > 1 && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="seller-cat-search"
                    className="block text-sm font-semibold text-ink"
                  >
                    Поиск категории
                  </label>
                  <input
                    id="seller-cat-search"
                    type="search"
                    value={categorySearch}
                    onChange={(e) => setCategorySearch(e.target.value)}
                    placeholder="Название категории"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="seller-category" className="block text-sm font-semibold text-ink">
                  Категория
                </label>
                <select
                  id="seller-category"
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
                      {group.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </optgroup>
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
                      readOnly={scanning}
                      value={edition.publisher}
                      maxLength={255}
                      onChange={(event) =>
                        setEdition({ ...edition, publisher: event.target.value })
                      }
                      placeholder="Например, Эксмо"
                      className={edition.publisher ? 'pr-10' : ''}
                    />
                    {edition.publisher && !scanning && (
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
                      readOnly={scanning}
                      value={edition.year}
                      maxLength={4}
                      inputMode="numeric"
                      onChange={(event) => setEdition({ ...edition, year: event.target.value })}
                      placeholder="Например, 2021"
                      className={edition.year ? 'pr-10' : ''}
                    />
                    {edition.year && !scanning && (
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

              <div className="space-y-1.5">
                <label htmlFor="seller-region" className="block text-sm font-semibold text-ink">
                  Регион (необязательно)
                </label>
                <div className="suggestion-field">
                  <div className="relative">
                    <input
                      id="seller-region"
                      readOnly={scanning}
                      value={region}
                      maxLength={120}
                      onFocus={() => setRegionMenuOpen(true)}
                      onBlur={() => window.setTimeout(() => setRegionMenuOpen(false), 120)}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="Например, Москва"
                      className={region ? 'pr-10' : ''}
                    />
                    {region && !scanning && (
                      <button
                        type="button"
                        aria-label="Очистить регион"
                        onClick={() => setRegion('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-black/5 hover:text-ink cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  {regionMenuOpen && filteredRegions.length > 0 && (
                    <div className="suggestion-menu">
                      {filteredRegions.map((item) => (
                        <button
                          type="button"
                          key={item}
                          onMouseDown={() => {
                            setRegion(item);
                            setRegionMenuOpen(false);
                          }}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  )}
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
                      type="text"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://example.com/cover.jpg"
                    />
                    <p className="text-xs text-muted">
                      Заполняется автоматически при распознавании по фото, либо вставьте прямую
                      ссылку на изображение.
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
                  readOnly={scanning}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Расскажите о состоянии книги, заметках, особенностях издания..."
                />
                <p className="text-xs text-muted">
                  Не указывайте в описании телефон и e-mail — покупатели смогут написать вам в
                  личном чате.
                </p>
              </div>

              <div className="space-y-2">
                <span className="block text-sm font-semibold text-ink">Тип сделки</span>
                <div className="flex flex-wrap gap-2">
                  {DEAL_TYPE_OPTIONS.map((option) => {
                    const selected = dealType === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        disabled={scanning}
                        onClick={() => setDealType(option.value)}
                        className={`min-h-10 rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                          selected
                            ? 'bg-ink text-white shadow-xs'
                            : 'bg-field text-ink hover:bg-field-hover'
                        }`}
                      >
                        {option.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {zeroPriceDeal ? (
                  <div className="flex items-center rounded-xl border border-line bg-field/60 px-4 py-3 text-sm text-muted">
                    Для этого типа сделки цена не требуется (0 ₽).
                  </div>
                ) : (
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
                )}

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
                disabled={submitting || scanning || categories.length === 0}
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
                  disabled={scanning}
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
                        disabled={scanning}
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
