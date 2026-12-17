import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CreditCard,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { ApiError, cartApi, paymentApi } from '../api/client';
import type { CartResponse } from '../types';

interface CartPageProps {
  onCartChanged: (nextCount?: number, nextQuantities?: Record<number, number>) => void;
  onGoToCatalog: () => void;
}

const MAX_CART_QTY = 99;

export function CartPage({ onCartChanged, onGoToCatalog }: CartPageProps) {
  const [cart, setCart] = useState<CartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyItemId, setBusyItemId] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadCart = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await cartApi.getCart();
        setCart(data);
        const totalQty = data.items.reduce((acc, item) => acc + item.quantity, 0);
        const nextQuantities: Record<number, number> = {};
        for (const item of data.items) {
          if (item.quantity > 0) {
            nextQuantities[item.item_id] = item.quantity;
          }
        }
        onCartChanged(totalQty, nextQuantities);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Не удалось загрузить корзину');
      } finally {
        if (showSpinner) {
          setLoading(false);
        }
      }
    },
    [onCartChanged]
  );

  useEffect(() => {
    void loadCart(true);
  }, [loadCart]);

  const handleIncrement = async (itemId: number) => {
    setBusyItemId(itemId);
    setError(null);
    setSuccess(null);
    try {
      await cartApi.addItem(itemId, 1);
      await loadCart(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось увеличить количество');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDecrement = async (itemId: number) => {
    setBusyItemId(itemId);
    setError(null);
    setSuccess(null);
    try {
      await cartApi.removeItem(itemId, 1);
      await loadCart(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось уменьшить количество');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleRemove = async (itemId: number) => {
    setBusyItemId(itemId);
    setError(null);
    setSuccess(null);
    try {
      await cartApi.removeItem(itemId);
      await loadCart(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось удалить позицию');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleClearCart = async (successMessage: string) => {
    setClearing(true);
    setError(null);
    setSuccess(null);
    try {
      await cartApi.clearCart();
      await loadCart(false);
      setSuccess(successMessage);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось очистить корзину');
    } finally {
      setClearing(false);
    }
  };

  const handleCheckout = async () => {
    setPaying(true);
    setError(null);
    setSuccess(null);
    try {
      const order = await paymentApi.checkout(window.location.origin);
      if (order.confirmation_url) {
        window.location.assign(order.confirmation_url);
        return;
      }
      await loadCart(false);
      setSuccess('Заказ создан.');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Не удалось создать платёж в тестовой ЮKassa'
      );
      setPaying(false);
    }
  };

  return (
    <section className="space-y-5">
      <div className="page-header">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <ShoppingBag className="h-5 w-5" />
          </span>
          <h1>Корзина</h1>
        </div>

        {cart && cart.items.length > 0 && (
          <button
            type="button"
            className="btn btn-danger-outline btn-sm"
            disabled={clearing || busyItemId !== null}
            onClick={() => handleClearCart('Корзина очищена.')}
          >
            <Trash2 className="h-4 w-4" />
            {clearing ? 'Очистка...' : 'Очистить корзину'}
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {success && <div className="alert alert-success">{success}</div>}
      {loading && <p className="text-sm text-muted">Загрузка корзины...</p>}

      {!loading && cart && cart.items.length === 0 && (
        <div className="card flex flex-col items-center justify-center gap-4 py-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-field text-muted">
            <ShoppingBag className="h-7 w-7" />
          </span>
          <div>
            <p className="m-0 text-base font-semibold text-ink">Ваша корзина пуста</p>
            <p className="mt-1 text-sm text-muted">
              Откройте каталог, чтобы выбрать интересные издания.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onGoToCatalog}>
            Перейти в каталог
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {!loading && cart && cart.items.length > 0 && (
        <div className="space-y-4">
          {cart.has_unavailable_items && (
            <div className="alert alert-warning flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>
                В корзине есть недоступные позиции — они не входят в итоговую сумму. Удалите их
                или уменьшите количество.
              </span>
            </div>
          )}

          <div className="space-y-3">
            {cart.items.map((item) => {
              const busy = busyItemId === item.item_id;
              const reachedStockLimit = item.stock !== null && item.quantity >= item.stock;
              const reachedMaxLimit = item.quantity >= MAX_CART_QTY;
              return (
                <div
                  key={item.item_id}
                  className={`card grid grid-cols-1 items-center gap-4 p-4 sm:grid-cols-[76px_1fr_auto] sm:p-5 ${
                    !item.available ? 'border-red-200 bg-red-50/40 opacity-85' : ''
                  }`}
                >
                  <div className="h-24 w-20 overflow-hidden rounded-xl bg-field">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={item.title ?? `Товар #${item.item_id}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="cover-placeholder">#{item.item_id}</div>
                    )}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <h3 className="m-0 text-base font-bold text-ink">
                      {item.title ?? `Книга #${item.item_id}`}
                    </h3>
                    {item.author && <p className="m-0 text-sm text-muted">{item.author}</p>}
                    {item.price !== null && (
                      <p className="m-0 text-xs text-muted">
                        Цена: {item.price.toFixed(2)} ₽
                        {item.stock !== null ? ` · В наличии: ${item.stock} шт.` : ''}
                      </p>
                    )}
                    {!item.available && (
                      <p className="m-0 pt-1 text-xs font-semibold text-danger">
                        {item.message || 'Товар недоступен'}
                        {item.unavailable_reason ? ` (${item.unavailable_reason})` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 sm:justify-end">
                    <div className="inline-flex items-center gap-1 rounded-xl bg-field p-1">
                      <button
                        type="button"
                        aria-label="Уменьшить количество"
                        className="flex h-9 w-9 items-center justify-center rounded-lg border-0 bg-surface text-ink shadow-2xs transition-colors hover:bg-white disabled:opacity-45 cursor-pointer"
                        disabled={busy || clearing}
                        onClick={() => handleDecrement(item.item_id)}
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-8 text-center text-sm font-bold text-ink">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label="Увеличить количество"
                        className="flex h-9 w-9 items-center justify-center rounded-lg border-0 bg-surface text-ink shadow-2xs transition-colors hover:bg-white disabled:opacity-45 cursor-pointer"
                        disabled={
                          busy ||
                          clearing ||
                          !item.available ||
                          reachedStockLimit ||
                          reachedMaxLimit
                        }
                        title={
                          reachedStockLimit
                            ? 'Достигнут доступный остаток на складе'
                            : reachedMaxLimit
                              ? 'Максимум 99 шт. одного товара'
                              : undefined
                        }
                        onClick={() => handleIncrement(item.item_id)}
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="min-w-24 text-right text-base font-bold text-ink">
                      {item.line_total.toFixed(2)} ₽
                    </div>

                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      disabled={busy || clearing}
                      onClick={() => handleRemove(item.item_id)}
                    >
                      <Trash2 className="h-4 w-4" />
                      Удалить
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="card flex flex-wrap items-center justify-between gap-4 p-6">
            <div>
              <span className="block text-sm text-muted">
                Итого к оплате (только доступные товары)
              </span>
              <div className="mt-0.5 text-2xl font-extrabold text-brand">
                {cart.total_price.toFixed(2)} ₽
              </div>
              {!cart.has_unavailable_items && cart.total_price <= 0 && (
                <p className="m-0 mt-1 text-xs text-muted">
                  Оплата через ЮKassa доступна от 0.01 ₽. Бесплатные книги можно обсудить в чате с
                  продавцом.
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn btn-primary min-h-12 px-6"
              disabled={
                clearing ||
                paying ||
                busyItemId !== null ||
                cart.has_unavailable_items ||
                cart.total_price <= 0 ||
                !cart.items.some((item) => item.available)
              }
              onClick={() => void handleCheckout()}
              title="Тестовая оплата заказа через ЮKassa"
            >
              <CreditCard className="h-4 w-4" />
              {paying ? 'Переход в ЮKassa…' : 'Оплатить через ЮKassa'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
