import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

export function Spinner({ label = 'Loading…' }) {
  return (
    <div className="spinner-wrap" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function Skeleton({ rows = 3 }) {
  return (
    <div className="skeleton-wrap" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ width: `${92 - i * 14}%` }} />
      ))}
    </div>
  );
}

export function EmptyState({ title, message, actionLabel, actionTo, onAction }) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8M8.5 11h5" /></svg></div>
      <h3>{title}</h3>
      {message && <p>{message}</p>}
      {actionLabel && actionTo && <Link className="btn btn-primary" to={actionTo}>{actionLabel}</Link>}
      {actionLabel && !actionTo && onAction && (
        <button type="button" className="btn btn-primary" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  );
}

// Shared loading state: skeleton for sighted users, announced label for AT.
export function LoadingState({ label = 'Loading…', rows = 5 }) {
  return (
    <div role="status" aria-live="polite" aria-label={label}>
      <span className="sr-only">{label}</span>
      <Skeleton rows={rows} />
    </div>
  );
}

// Shared error state with a retry action (same look everywhere).
export function ErrorState({ title = 'Something went wrong', message, onRetry, retryLabel = 'Retry' }) {
  return (
    <div className="empty-state" role="alert">
      <div className="empty-icon" aria-hidden="true">⚠</div>
      <h3>{title}</h3>
      {message && <p>{message}</p>}
      {onRetry && <button type="button" className="btn btn-primary" onClick={onRetry}>{retryLabel}</button>}
    </div>
  );
}

// Shown while the browser reports no connection; work typed meanwhile is
// kept as a local draft, so this is reassurance + a clear retry cue.
export function OfflineBanner() {
  const [offline, setOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [backOnline, setBackOnline] = useState(false);
  useEffect(() => {
    const goOffline = () => { setOffline(true); setBackOnline(false); };
    const goOnline = () => {
      setOffline(false);
      setBackOnline(true);
      setTimeout(() => setBackOnline(false), 4000);
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);
  if (offline) {
    return (
      <div className="offline-banner" role="alert">
        You appear to be offline. Keep typing — your answer/code draft is saved on this
        device and you can submit once the connection returns.
      </div>
    );
  }
  if (backOnline) {
    return <div className="offline-banner offline-banner-ok" role="status">Back online — you can submit now.</div>;
  }
  return null;
}

export function ErrorBanner({ message, onRetry }) {
  if (!message) return null;
  return (
    <div className="alert alert-error" role="alert">
      <span>{message}</span>
      {onRetry && <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry} aria-label="Retry loading">Retry</button>}
    </div>
  );
}

export function ScoreBar({ label, value, max = 100 }) {
  const pct = Math.max(0, Math.min(100, ((Number(value) || 0) / max) * 100));
  const tone = pct >= 75 ? 'good' : pct >= 50 ? 'mid' : 'low';
  return (
    <div className="score-bar">
      <div className="score-bar-head">
        <span>{label}</span>
        <strong>{Math.round(Number(value) || 0)}{max === 100 ? '' : ` / ${max}`}</strong>
      </div>
      <div className="score-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(Number(value) || 0)}>
        <div className={`score-fill score-${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function ChipList({ items, tone = 'neutral', empty = 'Nothing here yet.' }) {
  if (!items || items.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="chip-list">
      {items.map((item, i) => (
        <li key={`${item}-${i}`} className={`chip chip-${tone}`}>{String(item)}</li>
      ))}
    </ul>
  );
}

export function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const ROLES = [
  'Frontend Developer', 'Backend Developer', 'Full Stack Developer',
  'Software Engineer', 'Data Analyst', 'Data Scientist',
  'DevOps Engineer', 'QA Engineer', 'Product Manager', 'UI/UX Designer',
];

export function humanize(key) {
  // Backend renamed confidence -> clarityAssertiveness (alias kept); the UI
  // always shows the honest label for either field name.
  if (key === 'confidence' || key === 'clarityAssertiveness') return 'Clarity & assertiveness';
  return String(key || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
