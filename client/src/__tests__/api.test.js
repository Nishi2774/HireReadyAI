import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, getToken, setToken, clearToken } from '../services/api';
import { SESSION_EXPIRED_EVENT } from '../services/session';

// Exercises the real API layer (no mock): network failure tagging and the
// expired-session signal after a failed token refresh.
describe('api layer resilience', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    setToken('old-token');
  });
  afterEach(() => { vi.unstubAllGlobals(); clearToken(); });

  it('tags network failures so the UI can offer a draft-safe retry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api.getDashboard()).rejects.toMatchObject({ code: 'NETWORK_ERROR', isNetworkError: true });
  });

  it('signals session expiry when 401 persists after refresh fails', async () => {
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/auth/refresh')) {
        return { ok: false, status: 401, json: async () => ({ success: false }) };
      }
      return { ok: false, status: 401, json: async () => ({ success: false, message: 'Unauthorized' }) };
    }));
    await expect(api.getDashboard()).rejects.toMatchObject({ status: 401 });
    expect(onExpired).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  });

  it('retries once after a successful refresh without signalling expiry', async () => {
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    let dashboardCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/auth/refresh')) {
        return { ok: true, status: 200, json: async () => ({ success: true, token: 'new-token' }) };
      }
      dashboardCalls += 1;
      if (dashboardCalls === 1) {
        return { ok: false, status: 401, json: async () => ({ success: false, message: 'Unauthorized' }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, dashboard: {} }) };
    }));
    await expect(api.getDashboard()).resolves.toMatchObject({ success: true });
    expect(dashboardCalls).toBe(2);
    // In-memory only: refreshed token is usable but never persisted.
    expect(getToken()).toBe('new-token');
    expect(localStorage.getItem('hireready_token')).toBeNull();
    expect(sessionStorage.getItem('hireready_token')).toBeNull();
    expect(onExpired).not.toHaveBeenCalled();
    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  });
});

describe('access token storage', () => {
  it('setToken keeps token in memory only and purges legacy storage', () => {
    localStorage.setItem('hireready_token', 'legacy');
    sessionStorage.setItem('hireready_token', 'legacy2');
    setToken('memory-only');
    expect(getToken()).toBe('memory-only');
    expect(localStorage.getItem('hireready_token')).toBeNull();
    expect(sessionStorage.getItem('hireready_token')).toBeNull();
    clearToken();
    expect(getToken()).toBeNull();
  });
});
