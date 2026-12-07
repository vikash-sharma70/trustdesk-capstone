import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { session } from '../api/client';
import { api } from '../api/endpoints';
import type { User } from '../api/types';

interface AuthState {
  user: User | null;
  /** True while a stored token is being validated on load. */
  restoring: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [restoring, setRestoring] = useState(() => session.token !== null);

  const logout = useCallback(() => {
    session.set(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    session.onUnauthorized(logout);
    return () => session.onUnauthorized(null);
  }, [logout]);

  // A token from an earlier page load is re-validated (the user may be deactivated).
  useEffect(() => {
    if (!session.token) return;
    let cancelled = false;
    api
      .me()
      .then(({ user: me }) => !cancelled && setUser(me))
      .catch(() => !cancelled && session.set(null))
      .finally(() => !cancelled && setRestoring(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api.login(email, password);
    session.set(result.access_token);
    setUser(result.user);
  }, []);

  const value = useMemo(
    () => ({ user, restoring, login, logout }),
    [user, restoring, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** The signed-in user (only call below the authenticated layout). */
export function useUser(): User {
  const { user } = useAuth();
  if (!user) throw new Error('No signed-in user');
  return user;
}
