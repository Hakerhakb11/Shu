import { useCallback, useEffect, useState } from 'react';
import { cartApi } from './api/client';
import { useAuth } from './context/AuthContext';
import { AuthPage } from './pages/AuthPage';
import { CartPage } from './pages/CartPage';
import { CatalogPage } from './pages/CatalogPage';
import { ModerationPage } from './pages/ModerationPage';
import { SellerPage } from './pages/SellerPage';

type View = 'catalog' | 'cart' | 'seller' | 'moderation' | 'auth';

export function App() {
  const { user, isRestoring, logout } = useAuth();
  const [view, setView] = useState<View>('catalog');
  const [cartCount, setCartCount] = useState(0);

  const refreshCartCount = useCallback(async () => {
    if (!user) {
      setCartCount(0);
      return;
    }
    try {
      const cart = await cartApi.getCart();
      const totalQty = cart.items.reduce((acc, item) => acc + item.quantity, 0);
      setCartCount(totalQty);
    } catch {
      // Корзина может быть временно недоступна
    }
  }, [user]);

  useEffect(() => {
    refreshCartCount();
  }, [refreshCartCount]);

  const handleCartChanged = useCallback(
    (nextCount?: number) => {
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

  return (
    <div className="app-shell">
      <header className="navbar">
        <div className="container navbar-inner">
          <button className="brand" onClick={() => setView('catalog')}>
            Shu <span>Книги</span>
          </button>

          <nav className="nav-links">
            <button
              className={`nav-btn ${view === 'catalog' ? 'active' : ''}`}
              onClick={() => setView('catalog')}
            >
              Каталог
            </button>

            {user && (
              <button
                className={`nav-btn ${view === 'cart' ? 'active' : ''}`}
                onClick={() => setView('cart')}
              >
                Корзина {cartCount > 0 && <span className="pill">{cartCount}</span>}
              </button>
            )}

            {canSell && (
              <button
                className={`nav-btn ${view === 'seller' ? 'active' : ''}`}
                onClick={() => setView('seller')}
              >
                {user?.role === 'SELLER' ? 'Мои товары' : 'Продать книгу'}
              </button>
            )}

            {canModerate && (
              <button
                className={`nav-btn ${view === 'moderation' ? 'active' : ''}`}
                onClick={() => setView('moderation')}
              >
                Модерация
              </button>
            )}
          </nav>

          <div className="nav-user">
            {isRestoring ? (
              <span className="muted">Проверка сессии...</span>
            ) : user ? (
              <>
                <span className="role-chip">{user.role}</span>
                <button className="btn btn-secondary btn-sm" onClick={handleLogout}>
                  Выйти
                </button>
              </>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => setView('auth')}>
                Войти
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="container main-content">
        {view === 'catalog' && (
          <CatalogPage
            onCartChanged={handleCartChanged}
            onRequireAuth={() => setView('auth')}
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
        {view === 'seller' &&
          (canSell ? (
            <SellerPage />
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
        {view === 'auth' && <AuthPage onSuccess={(mode) => finishAuth(mode, 'catalog')} />}
      </main>
    </div>
  );
}