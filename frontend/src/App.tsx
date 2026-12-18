import { useCallback, useEffect, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  LogIn,
  LogOut,
  MessageCircle,
  Package,
  PlusCircle,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import { cartApi, chatApi } from './api/client';
import { UserAvatar } from './components/UserAvatar';
import { useAuth } from './context/AuthContext';
import { AuthPage } from './pages/AuthPage';
import { CartPage } from './pages/CartPage';
import { CatalogPage } from './pages/CatalogPage';
import { ChatPage } from './pages/ChatPage';
import { ModerationPage } from './pages/ModerationPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProfilePage } from './pages/ProfilePage';
import { SellerPage } from './pages/SellerPage';
import type { BookDetail, BookListItem } from './types';

type View =
  | 'catalog'
  | 'cart'
  | 'orders'
  | 'chat'
  | 'seller'
  | 'moderation'
  | 'profile'
  | 'auth';

function clearBookParamFromUrl() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('book')) return;
  params.delete('book');
  const nextSearch = params.toString();
  window.history.replaceState(
    null,
    '',
    window.location.pathname + (nextSearch ? `?${nextSearch}` : '')
  );
}

export function App() {
  const { user, isRestoring, logout } = useAuth();
  const [view, setView] = useState<View>('catalog');
  const [cartCount, setCartCount] = useState(0);
  const [cartQuantities, setCartQuantities] = useState<Record<number, number>>({});
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [returnedOrderId, setReturnedOrderId] = useState<string | null>(null);
  const [returnedScanOrderId, setReturnedScanOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const urlParams = new URLSearchParams(window.location.search);
    const orderParam = urlParams.get('order');
    const scanOrderParam = urlParams.get('scan_order');
    if (!orderParam && !scanOrderParam) return;
    if (orderParam) urlParams.delete('order');
    if (scanOrderParam) urlParams.delete('scan_order');
    const nextSearch = urlParams.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (nextSearch ? `?${nextSearch}` : '')
    );
    if (scanOrderParam) {
      setReturnedScanOrderId(scanOrderParam);
      setView('seller');
    } else if (orderParam) {
      setReturnedOrderId(orderParam);
      setView('orders');
    }
  }, [user]);

  const refreshCartCount = useCallback(async () => {
    if (!user) {
      setCartCount(0);
      setCartQuantities({});
      return;
    }
    try {
      const cart = await cartApi.getCart();
      const totalQty = cart.items.reduce((acc, item) => acc + item.quantity, 0);
      const nextQuantities: Record<number, number> = {};
      for (const item of cart.items) {
        if (item.quantity > 0) {
          nextQuantities[item.item_id] = item.quantity;
        }
      }
      setCartCount(totalQty);
      setCartQuantities(nextQuantities);
    } catch {
      // Корзина может быть временно недоступна
    }
  }, [user]);

  useEffect(() => {
    refreshCartCount();
  }, [refreshCartCount]);

  const refreshUnreadChatCount = useCallback(async () => {
    if (!user) {
      setUnreadChatCount(0);
      return;
    }
    try {
      const res = await chatApi.getUnreadCount();
      setUnreadChatCount(res.unread_count);
    } catch {
      // Сервис чата может быть временно недоступен
    }
  }, [user]);

  useEffect(() => {
    void refreshUnreadChatCount();
    if (!user) return;
    const timer = window.setInterval(() => {
      void refreshUnreadChatCount();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [user, refreshUnreadChatCount]);

  const handleMessageSeller = useCallback(
    async (book: BookListItem | BookDetail) => {
      if (!user) {
        setView('auth');
        return;
      }
      const conversation = await chatApi.createConversation(book.id);
      clearBookParamFromUrl();
      setActiveConversationId(conversation.id);
      setView('chat');
    },
    [user]
  );

  const handleReturnedOrderHandled = useCallback(() => {
    setReturnedOrderId(null);
  }, []);

  const handleReturnedScanOrderHandled = useCallback(() => {
    setReturnedScanOrderId(null);
  }, []);

  const handleOpenCart = useCallback(() => {
    clearBookParamFromUrl();
    setView('cart');
  }, []);

  const handleCartChanged = useCallback(
    (nextCount?: number, nextQuantities?: Record<number, number>) => {
      if (nextQuantities) {
        setCartQuantities(nextQuantities);
        setCartCount(
          typeof nextCount === 'number'
            ? nextCount
            : Object.values(nextQuantities).reduce((acc, qty) => acc + qty, 0)
        );
        return;
      }
      if (typeof nextCount === 'number') {
        setCartCount(nextCount);
        return;
      }
      void refreshCartCount();
    },
    [refreshCartCount]
  );

  const canSell = user?.role === 'CLIENT' || user?.role === 'SELLER';
  const canModerate = user?.role === 'MODERATOR' || user?.role === 'ADMIN';

  const handleLogout = () => {
    setCartCount(0);
    setCartQuantities({});
    setUnreadChatCount(0);
    setActiveConversationId(null);
    setReturnedOrderId(null);
    setReturnedScanOrderId(null);
    setView('catalog');
    void logout();
  };

  const finishAuth = (mode: 'login' | 'register', destination: View) => {
    if (mode === 'register') {
      window.history.replaceState(null, '', window.location.pathname);
      setView('catalog');
    } else {
      setView(destination);
    }
  };

  const navBtnClass = (active: boolean) =>
    `inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer ${
      active
        ? 'bg-brand-soft text-brand font-semibold'
        : 'text-ink hover:bg-field'
    }`;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="container flex min-h-16 flex-wrap items-center justify-between gap-3 py-2">
          <button
            type="button"
            className="inline-flex items-center gap-2.5 border-0 bg-transparent p-0 text-left cursor-pointer"
            onClick={() => setView('catalog')}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-white shadow-xs">
              <BookOpen className="h-5 w-5" />
            </span>
            <span className="text-xl font-extrabold tracking-tight text-brand">
              Shu <span className="text-sm font-normal text-muted">Книги</span>
            </span>
          </button>

          <nav className="flex flex-wrap items-center gap-1.5" aria-label="Основная навигация">
            <button
              type="button"
              className={navBtnClass(view === 'catalog')}
              onClick={() => setView('catalog')}
            >
              <BookOpen className="h-4 w-4" />
              Каталог
            </button>

            {user && (
              <button
                type="button"
                className={navBtnClass(view === 'cart')}
                onClick={() => setView('cart')}
              >
                <ShoppingBag className="h-4 w-4" />
                Корзина
                {cartCount > 0 && (
                  <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 py-0.5 text-xs font-semibold text-white">
                    {cartCount}
                  </span>
                )}
              </button>
            )}

            {user && (
              <button
                type="button"
                className={navBtnClass(view === 'orders')}
                onClick={() => setView('orders')}
              >
                <Package className="h-4 w-4" />
                Заказы
              </button>
            )}

            {user && (
              <button
                type="button"
                className={navBtnClass(view === 'chat')}
                onClick={() => setView('chat')}
              >
                <MessageCircle className="h-4 w-4" />
                Сообщения
                {unreadChatCount > 0 && (
                  <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 py-0.5 text-xs font-semibold text-white">
                    {unreadChatCount}
                  </span>
                )}
              </button>
            )}

            {canSell && (
              <button
                type="button"
                className={navBtnClass(view === 'seller')}
                onClick={() => setView('seller')}
              >
                {user?.role === 'SELLER' ? (
                  <>
                    <BookMarked className="h-4 w-4" />
                    Мои товары
                  </>
                ) : (
                  <>
                    <PlusCircle className="h-4 w-4" />
                    Продать книгу
                  </>
                )}
              </button>
            )}

            {canModerate && (
              <button
                type="button"
                className={navBtnClass(view === 'moderation')}
                onClick={() => setView('moderation')}
              >
                <ShieldCheck className="h-4 w-4" />
                Модерация
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2.5">
            {isRestoring ? (
              <span className="text-sm text-muted">Проверка сессии...</span>
            ) : user ? (
              <>
                {canModerate && (
                  <span className="inline-flex items-center rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand">
                    {user.role}
                  </span>
                )}
                <button
                  type="button"
                  className={navBtnClass(view === 'profile')}
                  onClick={() => setView('profile')}
                >
                  <UserAvatar
                    name={user.displayName || user.email}
                    avatarUrl={user.avatarUrl}
                    size="sm"
                  />
                  <span className="max-w-32 truncate">{user.displayName || 'Профиль'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleLogout}
                >
                  <LogOut className="h-4 w-4" />
                  Выйти
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setView('auth')}
              >
                <LogIn className="h-4 w-4" />
                Войти
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="container main-content">
        {view === 'catalog' && (
          <CatalogPage
            cartQuantities={cartQuantities}
            onCartChanged={handleCartChanged}
            onOpenCart={handleOpenCart}
            onRequireAuth={() => setView('auth')}
            onMessageSeller={handleMessageSeller}
          />
        )}
        {view === 'cart' &&
          (user ? (
            <CartPage
              onCartChanged={handleCartChanged}
              onGoToCatalog={() => setView('catalog')}
            />
          ) : (
            <AuthPage onSuccess={(mode) => finishAuth(mode, 'cart')} />
          ))}
        {view === 'orders' &&
          (user ? (
            <OrdersPage
              returnedOrderId={returnedOrderId}
              onReturnedOrderHandled={handleReturnedOrderHandled}
              onCartChanged={() => handleCartChanged()}
              onGoToCatalog={() => setView('catalog')}
            />
          ) : (
            <AuthPage onSuccess={(mode) => finishAuth(mode, 'orders')} />
          ))}
        {view === 'chat' &&
          (user ? (
            <ChatPage
              initialConversationId={activeConversationId}
              onSelectConversation={setActiveConversationId}
              onUnreadChanged={setUnreadChatCount}
              onGoToCatalog={() => setView('catalog')}
            />
          ) : (
            <AuthPage onSuccess={(mode) => finishAuth(mode, 'chat')} />
          ))}
        {view === 'seller' &&
          (canSell ? (
            <SellerPage
              returnedScanOrderId={returnedScanOrderId}
              onReturnedScanOrderHandled={handleReturnedScanOrderHandled}
            />
          ) : (
            <div className="alert alert-error">
              Раздел доступен покупателям и продавцам (CLIENT / SELLER).
            </div>
          ))}
        {view === 'moderation' &&
          (canModerate ? (
            <ModerationPage />
          ) : (
            <div className="alert alert-error">
              Раздел доступен только модераторам (MODERATOR / ADMIN).
            </div>
          ))}
        {view === 'profile' &&
          (user ? (
            <ProfilePage />
          ) : (
            <AuthPage onSuccess={(mode) => finishAuth(mode, 'profile')} />
          ))}
        {view === 'auth' && <AuthPage onSuccess={(mode) => finishAuth(mode, 'catalog')} />}
      </main>
    </div>
  );
}
