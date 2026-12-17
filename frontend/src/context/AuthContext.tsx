import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  authApi,
  decodeUserFromJwt,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
  subscribeTokenChanges,
} from '../api/client';
import type { AuthUser, RegisterRole } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  isRestoring: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, role: RegisterRole) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);
  const logoutFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeTokenChanges((token) => {
      if (!token) {
        setUser(null);
      } else {
        setUser((previous) => {
          const next = decodeUserFromJwt(token);
          return next && next.id === previous?.id ? { ...next, email: previous.email } : next;
        });
      }
    });

    if (getAccessToken() === null) {
      void refreshAccessToken().finally(() => setIsRestoring(false));
    } else {
      setIsRestoring(false);
    }

    return unsubscribe;
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await logoutFlight.current;
    const data = await authApi.login(email, password);
    setAccessToken(data.accessToken);
    setUser(decodeUserFromJwt(data.accessToken, email));
  }, []);

  const register = useCallback(
    async (email: string, password: string, role: RegisterRole) => {
      await logoutFlight.current;
      await authApi.register(email, password, role);
      await login(email, password);
    },
    [login]
  );

  const logout = useCallback(async () => {
    if (logoutFlight.current) return logoutFlight.current;
    const pending = authApi.logout().catch(() => undefined).finally(() => {
      logoutFlight.current = null;
    });
    logoutFlight.current = pending;
    setAccessToken(null);
    await pending;
  }, []);

  const value = useMemo(
    () => ({ user, isRestoring, login, register, logout }),
    [user, isRestoring, login, register, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth должен использоваться внутри AuthProvider');
  return ctx;
}