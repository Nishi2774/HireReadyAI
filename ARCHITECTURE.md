# HireReady AI Architecture

```mermaid
flowchart LR
  subgraph Client["React Client (Vite)"]
    UI["Pages: Dashboard, Interview Room (voice), Coding, Profile, Report<br/>access token in memory only; CSP connect-src exact API origin"]
  end
  subgraph API["Express API"]
    MW["Request-id + JSON logging, rate limits, validation, JWT + refresh rotation, RBAC"]
    SVC["Services: semantic scoring, resume parser, companies, benchmark"]
  end
  subgraph Data["Data"]
    MONGO[("MongoDB: users, interviews, submissions")]
    REDIS[("Redis: cache + BullMQ queue (fail-closed when required/production-configured; fallback only dev/test, prod without REDIS_URL, or explicit opt-out)")]
  end
  AI["AI service: local semantic engine; optional OpenAI-compatible LLM grading"]
  RUNNER["Runner control service (runner/): API peer on internal runner-net only<br/>cleanup reconciliation for unresolved containers"]
  EXEC["Ephemeral execution container per run (docker mode): --network none, non-root, read-only, limits<br/>process mode = dev / limited Render path only"]
  RUNNER --> EXEC
  UI -->|HTTPS JSON + Bearer JWT| MW
  MW --> SVC
  SVC --> MONGO
  SVC --> REDIS
  SVC --> AI
  SVC --> RUNNER
```

## Deployment
- Limited/demo path: Vercel (client) + Render (server + runner control service in explicit process mode, render.yaml) + Atlas MongoDB. This is NOT the isolated per-run container architecture. Redis policy: `REDIS_REQUIRED=true` fails closed (no silent fallback); unset defaults to required in production when `REDIS_URL` is set, with in-memory/in-process fallback only in dev/test or production with no `REDIS_URL` (single-instance limited); `REDIS_REQUIRED=false` is an explicit opt-out. Intended public multi-user production is the dedicated/rootless Docker host path below. Atlas Network Access must be restricted to the deployment's known outbound IPs or private networking — no permanent `0.0.0.0/0`.
- Docker: `docker compose up --build` runs client (nginx :8080), server (:5000), Mongo, Redis, and the coding-runner service. `runner-net` carries only API ↔ runner-control traffic (internal, no published ports; API reaches it at `http://coding-runner:5050` with `RUNNER_SECRET`). Untrusted code runs in a per-run ephemeral container with `--network none` (`RUNNER_EXECUTION=docker`, `docker-compose.runner-docker.yml`) so it cannot reach the API peer; dev mode uses disposable child processes. Docker-socket access is root-equivalent — dedicated/rootless host recommended. Runner container: non-root, read-only fs + tmpfs, cap_drop ALL, no-new-privileges, 256MB (2 executing, bursts queue). Set `JWT_SECRET` + `RUNNER_SECRET` (and ideally `DATA_ENCRYPTION_KEY`, `ADMIN_EMAIL/PASSWORD`) in `.env` first.
- Node 22 LTS pinned everywhere (.nvmrc, engines, Dockerfiles, CI, Render NODE_VERSION).
- Auth: 15m access token kept in memory only on the client (never localStorage/sessionStorage; reload/401 recovers via refresh) + 30-day refresh token in HttpOnly cookie (atomic rotation, family reuse revocation, CSRF header, cross-tab refresh serialised with Web Locks, login/logout signalled without sharing any credential). Strict CSP: `script-src 'self'`, production `connect-src` is `'self'` + the exact API origin only (stamped before deploy; Docker-build stamping does not modify the repo's `client/vercel.json`).
- CI: GitHub Actions (Node 22) runs full dependency audits incl. dev deps (all severities reported via `npm audit || true`; build fails on high/critical via `npm audit --audit-level=high` — lower-severity findings must be human-reviewed before release), CSP policy check, secret scan, backend tests against a real Redis service container (BullMQ retries/restart persistence), frontend tests, build, benchmark, Docker builds (incl. fail-closed production client build + strict CSP check on the image's nginx config), compose validation, a runner-container isolation test (actual code execution inside the container: normal/attack/loop, non-root, read-only fs, no egress, memory limit; scripts/runner-container-test.sh), and the 4-concurrent-job memory test (scripts/test-runner-concurrency.js).
- Post-deploy: `node scripts/verify-deployment.js https://<api-host>`. Render private-service networking is configured but **not yet verified on a real deployment**.
- Observability: structured JSON logs (request id, latency, req.path only — no query strings); Mongo-persisted cross-instance metrics at admin `GET /api/metrics`; liveness `/api/health` vs readiness `/api/health/readiness` (Mongo/Redis/runner). Evaluation uses per-question rubrics and a clarity & assertiveness dimension (not inferred confidence).
