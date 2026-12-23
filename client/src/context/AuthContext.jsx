import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, USER_KEY, setToken as setMemoryToken, clearToken, refreshSession, broadcastAuth, onAuthMessage } from '../services/api';
import { SESSION_EXPIRED_EVENT, SESSION_EXPIRED_MESSAGE } from '../services/session';

const AuthContext = createContext(null);

function readCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

// Access token: memory only (services/api.js module variable + this
// state). Only the non-sensitive user profile is cached in localStorage
// for instant paint; a reload re-authenticates via the HttpOnly refresh
// cookie. Cross-tab login/logout is signalled without sharing tokens.
export function AuthProvider({ children }) {
  const [token, setTokenState] = useState(null);
  const [user, setUser] = useState(readCachedUser);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const tokenRef = useRef(null);

  const persist = useCallback((nextToken, nextUser) => {
    if (nextToken) setMemoryToken(nextToken); else clearToken();
    tokenRef.current = nextToken || null;
    try {
      if (nextUser) localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
      else localStorage.removeItem(USER_KEY);
    } catch { /* storage unavailable */ }
    setTokenState(nextToken || null);
    setUser(nextUser || null);
  }, []);

  const logout = useCallback(() => {
    api.logout().catch(() => {}); // server revokes family + clears HttpOnly cookie
    setSessionExpired(false);
    persist(null, null);
    broadcastAuth('logout');
  }, [persist]);

  useEffect(() => {
    const onExpired = () => {
      setSessionExpired(true);
      persist(null, null);
      setLoading(false);
      broadcastAuth('expired');
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [persist]);

  // Other tabs: logout/expired signs this tab out too; login makes this
  // tab fetch its OWN token via the refresh cookie (never shared).
  useEffect(() => onAuthMessage(async (type) => {
    if (type === 'logout' || type === 'expired') { persist(null, null); setLoading(false); }
    if (type === 'login' && !tokenRef.current) {
      const fresh = await refreshSession().catch(() => null);
      if (fresh) {
        try { const data = await api.me(); if (data.user) persist(fresh, data.user); } catch { /* stay signed out */ }
      }
      setLoading(false);
    }
  }), [persist]);

  // On load: recover session from HttpOnly refresh cookie, then validate.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const fresh = await refreshSession().catch(() => null);
      if (cancelled) return;
      if (!fresh) { persist(null, null); setLoading(false); return; }
      try {
        const data = await api.me();
        if (!cancelled && data.user) persist(fresh, data.user);
      } catch (err) {
        if (!cancelled && err.status === 401) persist(null, null);
        else if (!cancelled) persist(fresh, readCachedUser());
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [persist]);

  const login = useCallback(async (email, password) => {
    const data = await api.login({ email, password });
    setSessionExpired(false);
    persist(data.token, data.user);
    broadcastAuth('login');
    return data.user;
  }, [persist]);

  const register = useCallback(async (payload) => {
    const data = await api.register(payload);
    setSessionExpired(false);
    persist(data.token, data.user);
    broadcastAuth('login');
    return data.user;
  }, [persist]);

  const updateUser = useCallback((nextUser) => {
    persist(tokenRef.current, nextUser);
  }, [persist]);

  const value = useMemo(
    () => ({ user, token, loading, login, register, logout, updateUser, sessionExpired, sessionExpiredMessage: SESSION_EXPIRED_MESSAGE, isAuthenticated: Boolean(token && user) }),
    [user, token, loading, login, register, logout, updateUser, sessionExpired]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export default AuthContext;
