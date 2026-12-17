import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Package,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { ApiError, paymentApi } from '../api/client';
import type { OrderResponse, OrderStatus } from '../types';

interface OrdersPageProps {
  returnedOrderId: string | null;
  onReturnedOrderHandled: () => void;
  onCartChanged: () => void;
  onGoToCatalog: () => void;
}

const STATUS_BADGE: Record<
  OrderStatus,
  { label: string; className: string }
> = {
  PAID: {
    label: 'Оплачен',
    className: 'bg-brand-soft text-brand',
  },
  PENDING_PAYMENT: {
    label: 'Ожидает оплаты',
    className: 'bg-amber-100 text-amber-900',
  },
  CANCELED: {
    label: 'Отменён',
    className: 'bg-red-100 text-danger',
  },
};

function formatOrderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OrdersPage({
  returnedOrderId,
  onReturnedOrderHandled,
  onCartChanged,
  onGoToCatalog,
}: OrdersPageProps) {
  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    kind: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const loadOrders = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const list = await paymentApi.listOrders();
      setOrders(list);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Не удалось загрузить заказы');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  const syncSingleOrder = useCallback(
    async (orderId: string, showResultBanner = true) => {
      setSyncingId(orderId);
      setError(null);
      try {
        const updated = await paymentApi.syncOrder(orderId);
        setOrders((prev) => {
          const exists = prev.some((item) => item.id === updated.id);
          return exists
            ? prev.map((item) => (item.id === updated.id ? updated : item))
            : [updated, ...prev];
        });
        if (updated.status === 'PAID') {
          onCartChanged();
          if (showResultBanner) {
            setBanner({
              kind: 'success',
              text: `Заказ #${updated.id.slice(0, 8)} успешно оплачен через тестовую ЮKassa! Корзина очищена.`,
            });
          }
        } else if (updated.status === 'CANCELED') {
          if (showResultBanner) {
            setBanner({
              kind: 'error',
              text: `Платёж по заказу #${updated.id.slice(0, 8)} отменён${
                updated.cancellation_reason ? ` (${updated.cancellation_reason})` : ''
              }. Товары остались в корзине.`,
            });
          }
        } else if (showResultBanner) {
          setBanner({
            kind: 'warning',
            text: `Оплата по заказу #${updated.id.slice(0, 8)} ещё не завершена. Нажмите «Перейти к оплате» или проверьте статус позже.`,
          });
        }
      } catch (failure) {
        setError(
          failure instanceof ApiError ? failure.message : 'Не удалось проверить статус платежа'
        );
      } finally {
        setSyncingId(null);
      }
    },
    [onCartChanged]
  );

  useEffect(() => {
    void loadOrders(true);
  }, [loadOrders]);

  useEffect(() => {
    if (!returnedOrderId) return;
    void syncSingleOrder(returnedOrderId, true).finally(() => {
      onReturnedOrderHandled();
    });
  }, [returnedOrderId, syncSingleOrder, onReturnedOrderHandled]);

  return (
    <section className="space-y-5">
      <div className="page-header">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <Package className="h-5 w-5" />
          </span>
          <h1>Мои заказы</h1>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={loading}
          onClick={() => void loadOrders(true)}
        >
          <RefreshCw className="h-4 w-4" />
          Обновить
        </button>
      </div>

      {banner && (
        <div
          className={`alert flex items-center gap-2.5 ${
            banner.kind === 'success'
              ? 'alert-success'
              : banner.kind === 'error'
                ? 'alert-error'
                : 'alert-warning'
          }`}
          role="status"
        >
          {banner.kind === 'success' ? (
            <CheckCircle2 className="h-5 w-5 shrink-0" />
          ) : banner.kind === 'error' ? (
            <XCircle className="h-5 w-5 shrink-0" />
          ) : (
            <Clock className="h-5 w-5 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {loading && (
        <p role="status" className="text-sm text-muted">
          Загрузка заказов…
        </p>
      )}

      {!loading && orders.length === 0 && (
        <div className="card flex flex-col items-center justify-center gap-4 py-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-field text-muted">
            <Package className="h-7 w-7" />
          </span>
          <div>
            <p className="m-0 text-base font-semibold text-ink">У вас пока нет заказов</p>
            <p className="mt-1 text-sm text-muted">
              Добавьте книги в корзину и оплатите через тестовую ЮKassa.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onGoToCatalog}>
            Перейти в каталог
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {!loading && orders.length > 0 && (
        <div className="space-y-4">
          {orders.map((order) => {
            const badge = STATUS_BADGE[order.status] ?? STATUS_BADGE.PENDING_PAYMENT;
            const busy = syncingId === order.id;
            return (
              <article key={order.id} className="card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="m-0 text-base font-bold text-ink">
                        Заказ #{order.id.slice(0, 8)}
                      </h2>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="m-0 text-xs text-muted">
                      Создан: {formatOrderDate(order.created_at)}
                      {order.paid_at ? ` · Оплачен: ${formatOrderDate(order.paid_at)}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold text-brand">
                      {order.total_amount.toFixed(2)} ₽
                    </div>
                    <div className="text-[11px] text-muted">ЮKassa (тест)</div>
                  </div>
                </div>

                <div className="space-y-2">
                  {order.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-xl bg-field/60 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-ink">{item.title}</div>
                        {item.author && (
                          <div className="truncate text-xs text-muted">{item.author}</div>
                        )}
                      </div>
                      <div className="shrink-0 text-right text-xs text-muted">
                        <div>
                          {item.quantity} × {item.unit_price.toFixed(2)} ₽
                        </div>
                        <div className="font-bold text-ink">{item.line_total.toFixed(2)} ₽</div>
                      </div>
                    </div>
                  ))}
                </div>

                {order.status === 'PENDING_PAYMENT' && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => void syncSingleOrder(order.id, true)}
                    >
                      <RefreshCw className="h-4 w-4" />
                      {busy ? 'Проверка…' : 'Проверить статус'}
                    </button>
                    {order.confirmation_url && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          if (order.confirmation_url) {
                            window.location.assign(order.confirmation_url);
                          }
                        }}
                      >
                        <CreditCard className="h-4 w-4" />
                        Перейти к оплате
                      </button>
                    )}
                  </div>
                )}

                {order.status === 'CANCELED' && order.cancellation_reason && (
                  <p className="m-0 text-xs text-danger">
                    Причина отмены: {order.cancellation_reason}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
