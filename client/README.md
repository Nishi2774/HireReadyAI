# HireReady AI — Client

React + Vite frontend for HireReady AI. Plain CSS (no Tailwind), system fonts, no external assets.

## Run

```bash
npm ci
cp .env.example .env   # set VITE_API_URL if your API is not on http://localhost:5000/api
npm run dev            # http://localhost:5173
```

## Test & build

```bash
npm test
npm run build
npm run preview
```

## Notes

- **Access token in memory only:** the short-lived (15m) access token lives
  in a module variable + React state (`src/services/api.js`,
  `src/context/AuthContext.jsx`) and is never written to
  `localStorage`/`sessionStorage` (any legacy token key from older builds
  is purged on load). Only the non-sensitive user profile is cached in
  `localStorage` for instant paint.
- **Refresh token in an HttpOnly cookie only** (atomic rotation
  server-side). After a page reload — or on a 401 — the client silently
  recovers a fresh access token via `POST /auth/refresh` using that
  cookie; the refresh token itself is never readable by JavaScript.
- **Cross-tab coordination:** refreshes are serialised across tabs with
  Web Locks (short-lived storage-lock fallback, timestamp only) so token
  rotation cannot race; login/logout/session-expired are signalled via
  BroadcastChannel (storage-event fallback) carrying **no credential** —
  other tabs fetch their own access token via the refresh cookie.
  All API calls go through `src/services/api.js`.
- Voice answers use the Web Speech API (`SpeechRecognition`) and question playback uses `speechSynthesis`. Both are browser-dependent (best in Chrome/Edge) and degrade gracefully to typing.
- Plan task checkboxes persist in `localStorage` on this device only.
