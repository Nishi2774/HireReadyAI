# HireReady AI — Server

Node + Express + MongoDB/Mongoose API. JWT auth (bcryptjs), validation,
rate limiting (stricter on `/api/auth`), central `{success:false,message}` errors.
Local deterministic scoring engine by default; optional OpenAI-compatible
feedback enhancement when `OPENAI_API_KEY` is set (see `.env.example`), with
timeout + automatic fallback. The key is never required.

## Run

```bash
cp .env.example .env   # set MONGO_URI, JWT_SECRET, CLIENT_ORIGIN
npm ci
npm run seed           # demo@hireready.dev / Demo@123 (idempotent-ish)
npm run dev            # node --watch, PORT||5000
npm test               # node:test + supertest + mongodb-memory-server
```

API docs page: `GET /api/docs`. Health: `GET /api/health`.

## Notes

- Question bank (72 questions) lives in `src/data/questions.js`; coding
  problems (8, hidden tests server-only) in `src/data/codingProblems.js`.
- Coding execution goes to the dedicated runner **control** service
  (`../runner/`) when `RUNNER_URL` is set, over an internal network with
  shared-secret auth. In `RUNNER_EXECUTION=docker` mode (intended public
  production, dedicated/rootless Docker host) each run is an ephemeral
  `--network none` container with reconciled cleanup; in
  `RUNNER_EXECUTION=process` mode (dev default and the limited Render
  blueprint) it is a disposable permission-model child process and is
  **not** the hardened sandbox. `node:vm` inside the worker is
  defence-in-depth only, never the boundary. Without `RUNNER_URL`, local
  child-process dev mode is used (not for production); a configured but
  down runner fails cleanly with no silent fallback.
- Auth: 15m access token (client keeps it in memory only, never web
  storage) + HttpOnly refresh cookie with atomic rotation and family
  reuse revocation. Redis: fail-closed when `REDIS_REQUIRED=true` or
  production-configured with `REDIS_URL`; in-memory/in-process fallback
  only in dev/test, production without `REDIS_URL`, or explicit
  `REDIS_REQUIRED=false` opt-out (see `src/services/redisPolicy.js`).
