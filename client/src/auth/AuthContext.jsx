// Holds the signed-in user. On load, an existing token is checked with
// /api/auth/me: the server, not the browser, decides who the user is and
// which console they get.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearToken, getToken, setToken, setUnauthorizedHandler } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(getToken() ? 'checking' : 'ready');

  const signOutLocally = useCallback(() => {
    clearToken();
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOutLocally);
    if (!getToken()) return;
    const ctrl = new AbortController();
    api('/api/auth/me', { signal: ctrl.signal })
      .then(({ user }) => setUser(user))
      .catch((err) => {
        if (err.name !== 'AbortError') signOutLocally();
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setStatus('ready');
      });
    return () => ctrl.abort();
  }, [signOutLocally]);

  const login = useCallback(async (username, password) => {
    const { token, user } = await api('/api/auth/login', { method: 'POST', body: { username, password } });
    setToken(token);
    setUser(user);
    return user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Signing out locally is what matters; the server call only records it.
    }
    signOutLocally();
  }, [signOutLocally]);

  const value = useMemo(() => ({ user, status, login, logout }), [user, status, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
