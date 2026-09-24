import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import { api, ApiProblem, setCsrfToken, type Me } from './api.ts';

interface SessionValue {
  readonly me: Me | null;
  readonly loading: boolean;
  readonly refresh: () => Promise<void>;
  readonly logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { readonly children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const next = await api<Me>('GET', '/v1/me');
      setCsrfToken(next.csrf_token);
      setMe(next);
    } catch (error) {
      if (!(error instanceof ApiProblem && error.status === 401)) {
        console.error(error);
      }
      setCsrfToken('');
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await api('POST', '/v1/auth/logout').catch(() => undefined);
    setCsrfToken('');
    setMe(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <SessionContext.Provider value={{ me, loading, refresh, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (value === null) {
    throw new Error('useSession must be used inside SessionProvider');
  }
  return value;
}
