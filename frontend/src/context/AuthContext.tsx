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
  ApiError,
  authApi,
  decodeUserFromJwt,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
  subscribeTokenChanges,
} from '../api/client';
import type {
  AuthUser,
  LoginResponse,
  RegisterRole,
  UpdateProfilePayload,
  UserProfile,
} from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  isRestoring: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    role: RegisterRole,
    displayName?: string
  ) => Promise<void>;
  logout: () => Promise<void>;
  becomeSeller: () => Promise<void>;
  updateProfile: (payload: UpdateProfilePayload) => Promise<UserProfile>;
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
          if (!next) return null;
          if (next.id === previous?.id) {
            return {
              ...next,
              email: previous.email,
              displayName: previous.displayName,
              publicId: previous.publicId,
              avatarUrl: previous.avatarUrl,
            };
          }
          return next;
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

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void authApi
      .getProfile()
      .then((profile) => {
        if (!active) return;
        setUser((previous) => {
          if (!previous || previous.id !== profile.id) return previous;
          return {
            ...previous,
            email: profile.email,
            displayName: profile.displayName,
            publicId: profile.publicId,
            avatarUrl: profile.avatarUrl,
            role: profile.role,
          };
        });
      })
      .catch(() => {
        // Если профиль временно недоступен, оставляем базовые данные из JWT
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const login = useCallback(async (email: string, password: string) => {
    await logoutFlight.current;
    const data = await authApi.login(email, password);
    setAccessToken(data.accessToken);
    setUser(decodeUserFromJwt(data.accessToken, email));
  }, []);

  const register = useCallback(
    async (email: string, password: string, role: RegisterRole, displayName?: string) => {
      await logoutFlight.current;
      await authApi.register(email, password, role, displayName);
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

  const becomeSeller = useCallback(async () => {
    await logoutFlight.current;
    let data: LoginResponse;
    try {
      data = await authApi.becomeSeller();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const refreshed = await refreshAccessToken();
        if (!refreshed) {
          throw err;
        }
        data = await authApi.becomeSeller();
      } else {
        throw err;
      }
    }
    setAccessToken(data.accessToken);
  }, []);

  const updateProfile = useCallback(async (payload: UpdateProfilePayload) => {
    const updated = await authApi.updateProfile(payload);
    setUser((previous) =>
      previous && previous.id === updated.id
        ? {
            ...previous,
            email: updated.email,
            displayName: updated.displayName,
            publicId: updated.publicId,
            avatarUrl: updated.avatarUrl,
            role: updated.role,
          }
        : previous
    );
    return updated;
  }, []);

  const value = useMemo(
    () => ({ user, isRestoring, login, register, logout, becomeSeller, updateProfile }),
    [user, isRestoring, login, register, logout, becomeSeller, updateProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth должен использоваться внутри AuthProvider');
  return ctx;
}
