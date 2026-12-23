// Fired by the API layer when an authenticated request still returns 401
// after a refresh attempt (i.e. the session really has expired). AuthContext
// listens, clears credentials, and ProtectedRoute redirects to /login with an
// explanatory message. Local drafts are deliberately left untouched.
export const SESSION_EXPIRED_EVENT = 'hireready:session-expired';
export const SESSION_EXPIRED_MESSAGE =
  'Your session expired, so we signed you out. Log in again to continue — any answer or code draft on this device has been kept.';

export function notifySessionExpired() {
  try {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  } catch { /* non-browser environment */ }
}
