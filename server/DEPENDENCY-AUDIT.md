# Dependency audit note (backend + runner)

Updated 2026-12-23 (final documentation cleanup; full audits incl. dev deps since the HireReady AI 6 review round).

## Commands run

- `npm --prefix runner audit` — **0 vulnerabilities**. The runner has
  zero runtime dependencies (Node stdlib only), so there is nothing to
  remove or update there.
- `npm --prefix server audit` — **could not complete in this
  environment**: the package registry proxy returned
  `403 Forbidden - POST https://registry.npmjs.org/-/npm/v1/security/audits/quick - policy_denied`.
  This is an environment restriction, not a clean result. Re-run
  `npm --prefix server audit` (and `npm --prefix client audit`) from CI
  or a normal network before release; CI already installs with
  `npm ci` against the committed lockfiles.

## Server runtime dependencies — all in use, none removed

| Package | Used by |
|---|---|
| express, cors | API server (`src/app.js`) |
| express-rate-limit | global/auth limits + per-user limits (`middleware/rateLimit.js`) |
| mongoose | Mongo models/queries |
| jsonwebtoken, bcryptjs | access tokens, password hashing |
| multer | resume upload (memory storage, size caps) |
| pdf-parse, mammoth | PDF/DOCX text extraction |
| bullmq, ioredis | Redis queue + cache (fail-closed policy in `services/redisPolicy.js`) |
| dotenv | env loading (`src/server.js`, `src/seed.js`) |

Dev only: `mongodb-memory-server`, `supertest` (tests). No dependency
was removed in this pass: every runtime package is referenced from
`server/src`, and removing any would break a feature. If a future audit
flags a transitive issue, prefer `npm audit fix` within semver ranges
and re-run the full backend suite.

## Re-run 2026-12-23

- `npm --prefix runner audit` — **0 vulnerabilities** (again).
- `npm --prefix server audit` and `npm --prefix client audit` — still
  **403 policy_denied** from this environment's registry proxy. Not clean
  results; do not quote them as such.
- CI then ran `npm audit --omit=dev --audit-level=high` for server,
  client and runner on every push/PR, where the registry is reachable.
  [Superseded by the full-audit gate below.]
- Dockerfiles hardened: strict `npm ci` only (install fallback removed),
  `nginx:1.27-alpine` pinned, `node:22-alpine`, non-root `USER` in
  server/runner/worker images (client nginx master process is the stock
  image behaviour; worker processes run as nginx).

## Full-audit distinction (2026-12-23)

`npm audit --omit=dev --audit-level=high` (previous CI gate) neither
audited dev dependencies nor failed on lower severities. CI now runs, for
server, client and runner: full `npm audit` (all dependencies, all
severities reported in the log) plus `npm audit --audit-level=high` as
the failing gate (high/critical anywhere, dev included).

Local re-run 2026-12-23 (full audits): runner **0 vulnerabilities**;
server and client still **403 policy_denied** from this environment's
registry proxy on the audit endpoint. That is an incomplete audit, not a
clean one — full server/client results must come from CI or a normal
network before public release.

⚠️ **Lower-severity findings must be reviewed before release.** CI runs
`npm audit || true` (prints every severity) followed by
`npm audit --audit-level=high` (fails only on high/critical). Moderate,
low and info findings are therefore visible in the CI log but do **not**
fail the build — a human must read, triage and record a decision on
them before any public launch. This is an explicit item on the README
pre-release checklist.
