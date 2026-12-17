import { useState, type FormEvent } from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

interface AuthPageProps {
  onSuccess: (mode: 'login' | 'register') => void;
}

export function AuthPage({ onSuccess }: AuthPageProps) {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else {
        await register(email.trim(), password, 'CLIENT', displayName.trim() || undefined);
      }
      onSuccess(mode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ошибка авторизации');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="flex justify-center pt-6">
      <div className="card w-full max-w-md space-y-6 p-7 sm:p-8">
        <div className="space-y-1 text-center">
          <h1 className="m-0 text-2xl font-bold tracking-tight text-ink">
            {mode === 'login' ? 'С возвращением' : 'Создать аккаунт'}
          </h1>
          <p className="m-0 text-sm text-muted">
            {mode === 'login'
              ? 'Войдите, чтобы управлять корзиной и объявлениями'
              : 'Регистрация откроет доступ к покупкам и заказам'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-field p-1">
          <button
            type="button"
            className={`min-h-10 rounded-lg text-sm font-semibold transition-all cursor-pointer ${
              mode === 'login'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Вход
          </button>
          <button
            type="button"
            className={`min-h-10 rounded-lg text-sm font-semibold transition-all cursor-pointer ${
              mode === 'register'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            Регистрация
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div className="space-y-1.5">
              <label htmlFor="auth-display-name" className="block text-sm font-semibold text-ink">
                Имя на сайте
              </label>
              <input
                id="auth-display-name"
                type="text"
                maxLength={100}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Как вас называть (необязательно)"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-sm font-semibold text-ink">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="reader@example.com"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-sm font-semibold text-ink">
              Пароль
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Минимум 6 символов"
            />
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          <button
            type="submit"
            className="btn btn-primary min-h-12 w-full"
            disabled={submitting}
          >
            {mode === 'login' ? (
              <LogIn className="h-4 w-4" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            {submitting ? 'Подождите...' : mode === 'login' ? 'Войти' : 'Создать аккаунт'}
          </button>
        </form>
      </div>
    </section>
  );
}
