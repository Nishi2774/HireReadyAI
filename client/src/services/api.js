import { notifySessionExpired } from './session';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

export const NETWORK_ERROR_MESSAGE =
  'Network problem — could not reach the server. Check your connection and try again; anything you typed is kept as a draft on this device.';

function networkError() {
  const err = new Error(NETWORK_ERROR_MESSAGE);
  err.code = 'NETWORK_ERROR';
  err.isNetworkError = true;
  return err;
}
// Legacy key only: older builds stored the access token in localStorage.
// It is purged on load and never written again.
export const TOKEN_KEY = 'hireready_token';
export const USER_KEY = 'hireready_user';

// Access token lives ONLY in memory (module variable). An XSS payload
// cannot exfiltrate it from localStorage/sessionStorage because it is
// never persisted there; page reload recovers a fresh token via the
// HttpOnly refresh cookie (POST /auth/refresh). Residual risk: XSS
// running in-page could still call the API as the user while the tab is
// open — hence strict CSP (script-src 'self', no unsafe-inline) and
// React text rendering (no dangerouslySetInnerHTML anywhere; audited).
let memoryToken = null;
function purgeLegacyToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}
purgeLegacyToken();
export function getToken() { return memoryToken; }
export function setToken(token) { memoryToken = token || null; purgeLegacyToken(); }
export function clearToken() { setToken(null); }

// Cross-tab signalling WITHOUT ever putting the token in storage or in
// the message: tabs only learn "login/logout/expired happened", then
// fetch their own access token via the refresh cookie if needed.
const TAB_ID = Math.random().toString(36).slice(2);
let authChannel = null;
function channel() {
  if (authChannel === null) {
    try { authChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('hireready-auth') : false; }
    catch { authChannel = false; }
  }
  return authChannel || null;
}
export function broadcastAuth(type) {
  try { channel()?.postMessage({ type, from: TAB_ID }); } catch { /* ignore */ }
  // Storage-event fallback for browsers without BroadcastChannel: the
  // value is only a timestamp + event type, never a credential.
  try { localStorage.setItem('hireready_auth_event', JSON.stringify({ type, from: TAB_ID, at: Date.now() })); } catch { /* ignore */ }
}
export function onAuthMessage(handler) {
  const ch = channel();
  const onMsg = (e) => { if (e.data && e.data.from !== TAB_ID) handler(e.data.type); };
  const onStorage = (e) => {
    if (e.key !== 'hireready_auth_event' || !e.newValue) return;
    try { const d = JSON.parse(e.newValue); if (d.from !== TAB_ID) handler(d.type); } catch { /* ignore */ }
  };
  ch?.addEventListener?.('message', onMsg);
  try { window.addEventListener('storage', onStorage); } catch { /* ignore */ }
  return () => {
    ch?.removeEventListener?.('message', onMsg);
    try { window.removeEventListener('storage', onStorage); } catch { /* ignore */ }
  };
}

let refreshing = null;
async function doRefresh() {
  const res = await fetch(`${BASE}/auth/refresh`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) { clearToken(); return null; }
  setToken(data.token);
  return data.token;
}
// Refresh coordination across tabs: refresh tokens ROTATE, so two tabs
// refreshing simultaneously could replay a rotated token and trip reuse
// detection. Web Locks serialise refreshes across tabs; the fallback is
// a short-lived storage lock (timestamp only, no credential). The server
// also has a short replay grace window as a second line of defence.
async function withRefreshLock(fn) {
  try {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return await navigator.locks.request('hireready-refresh', fn);
    }
  } catch { /* fall through to storage lock */ }
  const LOCK_KEY = 'hireready_refresh_lock';
  const mine = `${TAB_ID}:${Date.now()}`;
  for (let i = 0; i < 50; i++) {
    try {
      const cur = localStorage.getItem(LOCK_KEY);
      const ts = cur ? Number(cur.split(':')[1]) : 0;
      if (!cur || Date.now() - ts > 10000) { localStorage.setItem(LOCK_KEY, mine); break; }
    } catch { break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  try { return await fn(); } finally {
    try { if (localStorage.getItem(LOCK_KEY) === mine) localStorage.removeItem(LOCK_KEY); } catch { /* ignore */ }
  }
}
export function refreshSession() {
  if (!refreshing) {
    refreshing = withRefreshLock(doRefresh)
      .catch(() => { clearToken(); return null; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}
async function tryRefresh() { return Boolean(await refreshSession()); }

async function request(path, { method = 'GET', body, auth = true } = {}, retried = false) {
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw networkError();
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON response */ }
  if (res.status === 401 && auth && !retried && await tryRefresh()) {
    return request(path, { method, body, auth }, true);
  }
  if (res.status === 401 && auth) {
    // Refresh failed too: the session has genuinely expired. Signal the app
    // to sign out and redirect to login (drafts in localStorage survive).
    notifySessionExpired();
  }
  if (!res.ok || (data && data.success === false)) {
    const msg = (data && (data.message || data.error)) || `Request failed (${res.status}). Please try again.`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data || {};
}

const qs = (params = {}) => {
  const s = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== '' && v != null)
  ).toString();
  return s ? `?${s}` : '';
};

export const api = {
  register: (payload) => request('/auth/register', { method: 'POST', body: payload, auth: false }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload, auth: false }),
  me: () => request('/auth/me'),
  updateMe: (payload) => request('/auth/me', { method: 'PATCH', body: payload }),

  analyzeResume: (payload) => request('/profile/resume', { method: 'POST', body: payload }),
  uploadResume: async (file, targetRole, retried = false) => {
    const form = new FormData();
    form.append('resume', file);
    if (targetRole) form.append('targetRole', targetRole);
    const token = getToken();
    let res;
    try {
      res = await fetch(`${BASE}/profile/resume/upload`, {
        method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form,
      });
    } catch {
      throw networkError();
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !retried && await tryRefresh()) return api.uploadResume(file, targetRole, true);
    if (res.status === 401) notifySessionExpired();
    if (!res.ok || data.success === false) {
      const err = new Error(data.message || `Upload failed (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  },
  jdMatch: (jobDescription) => request('/profile/jd-match', { method: 'POST', body: { jobDescription } }),
  deleteMyData: () => request('/profile/data', { method: 'DELETE' }),
  getCompanies: () => request('/companies', { auth: false }),
  getProfile: () => request('/profile'),

  getQuestions: (params) => request(`/questions${qs(params)}`),

  createInterview: (payload) => request('/interviews', { method: 'POST', body: payload }),
  getInterviews: () => request('/interviews'),
  getInterview: (id) => request(`/interviews/${encodeURIComponent(id)}`),
  answerInterview: (id, payload) => request(`/interviews/${encodeURIComponent(id)}/answer`, { method: 'POST', body: payload }),
  skipInterview: (id) => request(`/interviews/${encodeURIComponent(id)}/skip`, { method: 'POST', body: {} }),
  endInterview: (id) => request(`/interviews/${encodeURIComponent(id)}/end`, { method: 'POST', body: {} }),

  getProblems: () => request('/coding/problems'),
  getProblem: (id) => request(`/coding/problems/${encodeURIComponent(id)}`),
  runCode: (payload) => request('/coding/run', { method: 'POST', body: payload }),
  submitCode: (payload) => request('/coding/submit', { method: 'POST', body: payload }),

  getDashboard: () => request('/dashboard'),
  getBenchmark: () => request('/benchmark', { auth: false }),
  getBenchmarkDataset: () => request('/benchmark/dataset', { auth: false }),
  evaluateLabels: (labels) => request('/benchmark/evaluate', { method: 'POST', body: { labels }, auth: false }),
  getMetrics: () => request('/metrics'),
  getSubmissions: (page = 1) => request(`/coding/submissions?page=${page}&limit=10`),
  getSubmission: (id) => request(`/coding/submissions/${encodeURIComponent(id)}`),
  logout: () => request('/auth/logout', { method: 'POST', body: {}, auth: false }),
  getPlan: () => request('/plan'),
  generatePlan: () => request('/plan/generate', { method: 'POST', body: {} }),
};

export default api;
