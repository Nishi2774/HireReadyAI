# HireReady AI — Verification Audit

Verified like a user against live servers, not by reading code alone.
Updated 2026-12-23 after the final documentation-cleanup round
(9.4/10 review: docs brought in line with the implementation, then
development frozen — next milestone is deployment/verification, not
features). Earlier rounds below are history; where a historical entry
describes a since-superseded state (e.g. the old "Version 3" README,
the former `--omit=dev` audit gate, older test counts), it is labelled
as such and the current state is in the Results table, the final
section, and the README.

## Results

| Check | Result |
|---|---|
| Backend tests (node:test + supertest + in-memory Mongo) | **92/92 pass with real Redis (verified locally 2026-12-23, two consecutive full runs; 87 pass + 5 Redis-integration skips without Redis)** |

> CI run 51304793138 (2026-12-23) failed backend tests: the BullMQ
> worker-restart integration test enqueued while the previous test's
> worker was still running, then force-closed it mid-job, stranding the
> job `active` until BullMQ stalled-job detection (30s defaults) past
> the test's 10s poll. Fixed by stopping the worker before enqueueing
> (the scenario the test claims to cover), using a per-process queue
> name, and shortening worker lock/stalled timings (15s/5s,
> env-tunable) so real mid-job worker death also recovers faster.
> Reproduced locally against real Redis 7.4 before the fix
> (91 pass / 1 fail, same assertion) and 92/92 twice after.
| Frontend tests (Vitest + Testing Library) | **23/23 pass** |
| Production build | Green; no demo credentials in bundle (grep-verified) |
| Live verify script vs local API+runner+Mongo | 14/15 pass (only Node version: local 24 vs pinned 22) |
| AI benchmark (100 SYNTHETIC labelled answers) | Band accuracy **98%**, MAE **2.7**, correlation **0.988**; per-dimension metrics in BENCHMARK.md |
| Benchmark calibration | wrong avg **15** (target 15), weak **33** (35), good 57 (60), excellent 77 (82) |
| Secrets in repo/zip | None (`.env.example` placeholders only, `check:secrets`) |
| Compose/YAML static validation | Pass (runner internal network, no ports, read-only, cap_drop) |

## Verified in this round

- **README Version 3 (historical, superseded):** rewritten recruiter-facing (features, v3 architecture
  mermaid with dedicated runner/Redis/AI services, security section with
  container-as-boundary, benchmark + human-labelling instructions, correct
  counts 33 backend / 8 frontend, Node 22, honest not-deployed status).
  [Superseded: current README has no Version 3 label, current counts are
  in the Results table above.]
  Repo-wide grep: no stale `node:vm`-as-sandbox, 23-test, or Node 18 claims
  remain in docs (vm mentioned only as defence-in-depth).
- **Runner concurrency/memory (256MB config):** 2 workers execute, bounded
  queue absorbs bursts. Live local test (`scripts/test-runner-concurrency.js`,
  also an automated backend test): 4 concurrent jobs (normal 1046ms correct,
  memory-heavy clean memory-limit error, infinite loop time-limited,
  require/fs attack blocked) + 5th queued job completed; mid-run health
  active=2 queued=2; peak runner process-tree RSS **222MB** (local Node 24;
  RSS sum double-counts shared pages, alpine/Node 22 expected lower);
  runner healthy after. Worker heap reduced to 48MB + semi-space cap so
  workers fit the 256MB container limit.
- **Docker container execution:** Docker/podman **not available in this
  environment**, so container execution was not live-tested here and is not
  claimed. `scripts/runner-container-test.sh` now does the real thing in CI
  on push (and locally wherever Docker exists): builds runner image, runs it
  with compose hardening (internal network, non-root 10001, read-only fs,
  cap_drop ALL, 256MB/0.5CPU/64pids), executes normal/attack/loop code
  inside the container, checks secret rejection, secret non-leakage,
  non-root, read-only rootfs, no internet egress, and the memory limit.
  CI also runs the concurrency script. Local equivalent verified here:
  real runner service + disposable workers + attacks + concurrency above.
- **Benchmark human labelling ready:** export -> blind label -> import ->
  evaluate pipeline tested end-to-end with throwaway sample labels in /tmp
  (not human data, not committed): confusion/precision/recall/calibration
  output plus inter-rater agreement + Cohen's kappa for 2+ labellers
  (sample: 90% agreement, kappa 0.867; unit-tested). API accepts
  `{labelSets:[[...],[...]]}`. Human accuracy remains **pending** Nishi +
  an independent labeller; instructions in README/BENCHMARK.md.

- **Runner service actually used by API:** started `runner/` locally; health OK;
  missing/wrong `x-runner-secret` → 401; API executed sample+hidden tests via
  runner; attacks (require/fs, process.env secret, constructor escape, fetch)
  blocked with no secret leakage; infinite loop killed; hidden tests redacted;
  runner configured-but-down fails cleanly with no local fallback.
- **Benchmark calibration:** misconception/stuffing caps tightened, attempt
  credit for partly-correct short answers; confusion matrix + precision/recall
  reported; blind dataset endpoint leaks no band/target/predicted; label
  evaluation endpoint + CLI + `/benchmark-labelling` UI verified.
- **Redis/BullMQ live:** real Redis server (built from source in this
  environment): cache ping/set/get/del, flaky job retried with backoff then
  succeeded (3 attempts), queued job survived worker restart, status read
  from Redis. BullMQ 6.9 config: `maxRetriesPerRequest: null`, payload in
  Redis, attempts/backoff. CI runs the same suite against a Redis service
  container. (Full-suite runs initially flaked when /tmp filled with build
  artifacts and in-memory Mongo died; after cleanup the suite passed.)
- **Atomic auth:** concurrent refresh with same cookie → exactly one 200, one
  401; replay after grace window revokes whole family (winner cookie also
  dies); refresh token only in HttpOnly cookie, never in body; CSRF header
  required; logout revokes + clears cookie.
- **Node 22 pinned:** .nvmrc, engines 22.x (root/server/client/runner),
  Dockerfiles node:22-alpine, CI node 22, Render NODE_VERSION=22; permission
  flag chosen by Node major. Local runtime here is Node 24, so the Node 22
  flag path itself is CI-verified, not locally executed.
- Earlier rounds still green: sandbox attacks, semantic scoring, PDF/DOCX,
  encryption at rest, company/adaptive interviews, delete-my-data, RBAC,
  submission history.

## Honest limitations

- **Docker not live-tested here** (not installed in this environment):
  compose is YAML/static validated; CI builds all three images, validates
  compose, and runs `scripts/runner-container-test.sh` (actual code
  execution inside the hardened runner container + egress/non-root/
  read-only/memory checks) plus the concurrency test. Container isolation
  is therefore CI-verified once pushed, not yet observed locally.
- **Benchmark labels are synthetic.** Calibration was tuned against that
  synthetic set, so metrics measure consistency, not real grading accuracy.
  Human-labelled accuracy is unmeasured until Nishi (ideally + a second
  labeller) labels the 100 blind answers; tooling is ready, no labels fabricated.
- **Render private-service runner** is configured in render.yaml but
  networking/port must be verified on her Render plan; Docker Compose is the
  reference deployment. App is **not deployed yet** (needs her accounts);
  `scripts/verify-deployment.js` is the post-deploy checklist.
- **LLM grading** not live-tested (no key); local fallback verified.
- **Voice** is Chrome/Edge Web Speech; not mic-tested here.
- Access token is in-memory only (see 2026-12-23 round); refresh token is
  HttpOnly-cookie only. Residual XSS risk is in-page API abuse while the
  tab is open, mitigated by strict CSP + no HTML injection sinks.
- **Atlas Network Access** must be restricted to the deployment's known
  outbound IPs or private networking; permanent `0.0.0.0/0` is not an
  acceptable public-deployment setting (README + deployment checklist).
- **Lower-severity dependency findings** are reported by CI
  (`npm audit || true`) but do not fail it (gate is
  `--audit-level=high`); they must be human-reviewed before release.
  Server/client full-audit results still must come from CI / a normal
  network (registry proxy 403 here).


## Security round (2026-12-22, later)

- **P0 runner network isolation:** runner is now a control service;
  `RUNNER_EXECUTION=docker` spawns one ephemeral execution container per
  run with `--network none`, non-root, read-only rootfs + tmpfs,
  cap_drop ALL, no-new-privileges, 128MB/0.5CPU/64pids, no env/secrets,
  `--pull never`, `--rm`, timeout kill by container name. API never
  shares a network with execution containers. Unit tests verify the
  exact docker argv + stdin payload (inputs only, no expected outputs)
  + clean daemon-down failure with no fallback (live-checked locally:
  docker mode with no Docker → clean `Runner unavailable` error).
  CI container script now also: builds worker image, runs it with
  `--network none` beside a dummy API peer and proves API + internet
  unreachable, and runs the control service in docker mode via the
  socket. Docker is unavailable in this dev environment, so container
  execution itself is CI-verified on push, not observed locally.
  Docker-socket risk documented (root-equivalent; dedicated/rootless
  host or gVisor/Firecracker for true multi-tenant).
- **P1 job ownership:** jobs record `ownerId` + `adminOnly` at enqueue
  (durable in BullMQ payload); `GET /api/jobs/:id` requires
  owner-or-admin with 404 for non-owners; benchmark jobs admin-only to
  create and read; `GET /api/jobs` list is owner-scoped. Live tests:
  owner 200, other student 404, unauthenticated 401, admin 200.
  Full IDOR audit of other endpoints (interviews, submissions, profile,
  dashboard, plan): all already owner-scoped, no other gaps.
- **CI strictness:** `npm ci` only (no `|| npm install` fallback);
  lockfiles committed for server, client, and runner.
- **Benchmark honesty:** synthetic (then 94%, MAE 3.9) and human-labelled
  results kept separate everywhere; human accuracy still pending
  independent labelling, nothing fabricated.
- **Sustained load:** 20 jobs at 50ms interval, 2 executing + queue:
  0 failures, queue-wait p50 363ms/p95 774ms, latency p50 593ms/p95
  1088ms, peak runner tree RSS 173MB vs 256MB budget (local Node 24,
  process mode). Script + CI step added; runner responses now carry
  `queueWaitMs`/`executionMs`.
- **Deployment:** Render private-service networking still requires real
  deployment verification; Render cannot spawn per-run containers, so
  `--network none` mode needs a Docker host. App not deployed yet.


## Lifecycle / evaluation / reliability round (2026-12-22, latest)

- **Container cleanup:** execution containers labelled `hireready.exec=1`;
  runner force-removes after success/crash/timeout/output-limit and sweeps
  orphans at startup; CI script plants an orphan and asserts no leftover
  containers after success/timeout/crash/memory-bomb/fork tests, plus
  host-file/env/fork/timer escape checks. Docker unavailable locally —
  container lifecycle is CI-verified on push, mock/unit + local runner
  equivalents verified here. `--network none` alone is not claimed as
  complete isolation; cleanup + resource exhaustion are tested too.
- **Job ownership/auth/uploads:** owner/non-owner/admin/deleted-user/
  expired-session across job endpoints; refresh reuse/concurrent/logout/
  expiry/CSRF regression; upload magic-byte/MIME/size/malformed/zip-bomb/
  parser-timeout clean 400s. Durable Mongo job records survive restart.
- **AI evaluation:** per-question rubrics (required/optional/advanced,
  misconceptions, example expectation) shown only in feedback; paraphrase
  partial credit; substance-density/repetition penalties; communication
  capped by technical depth; misconception negation false-positive battery
  (14 correct → 0 flagged, 12 wrong → all flagged). Dimension renamed
  **clarity & assertiveness** (alias retained) with limitations stated.
  Synthetic benchmark: 98% band accuracy, MAE 2.7, r=0.988, per-dimension
  metrics reported. Local-vs-LLM harness ready (`scripts/compare-evaluators.js`);
  no OPENAI_API_KEY here, so LLM side reports unavailable — not fabricated.
  Human labels still pending.
- **Resume/JD/privacy:** unusual project titles, skill synonyms, experience
  title/company/dates/responsibilities separation, JD required vs preferred
  (80/20), evidence sentence per skill; derived profile text encrypted at
  rest (ciphertext verified in DB, owner API decrypts).
- **Backend reliability:** Redis fail-closed when required/production-
  configured; liveness vs readiness (Mongo/Redis/runner, 503); logs use
  req.path only (query-leak test); Mongo-persisted metrics across
  restarts/instances; per-user rate limits on AI/coding/resume; strict CSP;
  deletion erases queued/retained jobs; configurable retention cleanup.
  Dependency audit: runner 0 vulns; server npm audit blocked by registry
  proxy 403 here — re-run in CI (see server/DEPENDENCY-AUDIT.md).
- **Frontend:** shared loading/empty/error/retry states, double-submit
  guards (tested), draft preservation across refresh/failure/expiry,
  score explanations, session-expiry/offline UX, focus/keyboard/mobile
  polish, strict CSP headers, no dangerouslySetInnerHTML found.
- **Test depth:** concurrent/duplicate answer submissions, restart job
  recovery, Redis-unavailable fail-closed, malformed/large uploads,
  expired tokens, multi-user report/submission isolation.
- **Counts this round:** backend 70 pass + 5 Redis skips (75 total),
  frontend 22/22, build green, check:secrets pass, runner concurrency
  (peak RSS 221MB/256MB) + sustained load (20 jobs, 0 failures,
  queue-wait p95 561ms, peak RSS 172MB) re-run locally.

## Review-response round (2026-12-23, latest)

- **A. Runner cleanup race fixed:** on timeout/output-limit/spawn-error the
  runner now (1) SIGKILLs the docker CLI and waits (bounded 2s) for it to
  actually exit, then (2) retries `docker rm -f` for a bounded window
  (default 3s, `RUNNER_CLEANUP_RETRY_MS`) polling for a container the
  daemon may still be creating — an early "No such container" is no longer
  trusted on those paths. Cleanup failures emit a structured JSON error
  log, increment a counter exposed on runner `/health` (`cleanup`), and
  optionally append to `RUNNER_CLEANUP_FAILURE_LOG`. Startup orphan sweep
  remains as backstop only. New tests simulate delayed container creation
  (appears after first rm -> still removed), never-appears (bounded wait),
  and failure recording (metrics + log file).
- **B. Access token in memory only:** removed from localStorage (legacy key
  purged on load, never written; sessionStorage also purged). Reload and
  401 recovery go through the HttpOnly refresh cookie; refreshes are
  serialised across tabs with Web Locks (storage-lock fallback) so token
  rotation cannot race; login/logout/expired are signalled via
  BroadcastChannel/storage event carrying no credential, other tabs fetch
  their own token. XSS audit: no `dangerouslySetInnerHTML`/`innerHTML`/
  `eval`/`document.write` sinks in client source (grep-verified; only
  static hrefs); CSP `script-src 'self'` with no unsafe-inline/eval in
  Vercel + nginx + API headers (style-src unsafe-inline only, for React
  inline styles). Tests assert the token is never in web storage.
- **C. Docker host isolation:** still NOT claimed as hardened multi-tenant.
  `scripts/verify-runner-host.js [--strict]` checks daemon reachability,
  rootless mode, hardened runtime, socket permissions, worker image,
  compose socket placement, non-root Dockerfiles. Local run here: Docker
  absent -> FAIL daemon unreachable (honest), compose/Dockerfile checks
  pass. Production requirement unchanged: dedicated host + rootless
  Docker or gVisor/Firecracker before public multi-user launch; run the
  script with `--strict` on that host. CI runs it in report mode.
- **D. Human validation:** still pending, nothing fabricated. Synthetic
  benchmark re-run 2026-12-23: 98% band accuracy, MAE 2.7, r=0.988 —
  consistency only. Labelling UI now carries an explicit synthetic-vs-
  human honesty banner and labels results with their source; blind
  pipeline (dataset endpoint leaks no scores, evaluate, kappa) unchanged
  and tested.
- **E. Dependency/container audits:** `npm audit` re-run 2026-12-23:
  runner 0 vulnerabilities; server + client still blocked here by the
  registry proxy (403 policy_denied on the audit endpoint) — not a clean
  result. CI then gated on `npm audit --omit=dev --audit-level=high`
  (server/client/runner). [Superseded: CI now runs full audits incl.
  dev deps — see HireReady AI 6 round below.] Dockerfiles: strict `npm ci` (fallback removed),
  nginx pinned `1.27-alpine`, node:22-alpine, non-root users verified by
  the host script. See server/DEPENDENCY-AUDIT.md.
- **F. Restart recovery:** new tests — runner orphan sweep after crashed
  control process, Mongo disconnect/reconnect with data intact (+
  connectDB bounded retry/backoff), Redis-required fail-closed with
  client-state reset so the next call reconnects after a Redis restart.
  Existing: API job recovery from Mongo records, BullMQ worker-restart
  persistence (CI/real Redis), persisted metrics across restarts.
  Real Redis/Docker restart behaviour remains CI-verified, not local.
- **G. Counts reproduced locally 2026-12-23:** backend **76 pass + 5
  Redis skips (81 total)**, frontend **23/23**, production build green,
  JS syntax **63/63**, check:secrets pass, runner concurrency pass
  (peak RSS 218MB/256MB), sustained 20 jobs 0 failures (queue-wait p95
  631ms, peak RSS 176MB). Local Node 24 vs pinned 22; Docker/Redis/human
  labels/deployment still pending as stated above.

## HireReady AI 6 review round (2026-12-23, latest)

- **P1 CSP connect-src restricted:** the broad
  `connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws: wss:`
  is gone from `client/nginx.conf` and `client/vercel.json`. Production now
  allows only `'self'` plus ONE exact API origin, stamped over the
  `__API_ORIGIN__` placeholder by `client/scripts/apply-csp.cjs` from
  `VITE_API_URL` at deploy time (client Dockerfile stamps in its build
  stage; for Vercel, stamp + commit before deploying — headers are read at
  deploy time). Unstamped placeholder is invalid CSP, so browsers fall
  back to `'self'` only: fail-closed, never silently all-https. The app
  uses no WebSockets (grep-verified), so `ws:`/`wss:` are removed entirely;
  localhost/ws exist only in Vite dev/preview headers. `script-src 'self'`
  unchanged, no unsafe-inline/eval for scripts. `client/scripts/check-csp.cjs`
  (CI + backend tests) fails on broad scheme sources, localhost in prod
  files, non-equivalent nginx/Vercel policies, and — with `--strict` — an
  unstamped placeholder.
- **P1 cleanup race — reconciliation, not just a longer window:** cleanup
  outcomes are now distinguished as `confirmed-removed` /
  `never-existed-verified` / `unresolved`; an unverified cleanup (incl.
  "no such container" while delayed creation is still possible after the
  bounded window) is NEVER reported as success. Unresolved names are
  persisted (`runner/src/cleanupReconciler.js`,
  `RUNNER_CLEANUP_STATE_PATH`, atomic state file, volume in the docker
  compose override) and retried asynchronously — at startup and on a
  periodic loop (`RUNNER_CLEANUP_RECONCILE_MS`, default 30s) — until
  removal is confirmed, or absence past a grace period
  (`RUNNER_CLEANUP_GRACE_MS`, default 10min, daemon responsive) verifies
  non-existence. Request path stays bounded. Unresolved entries are
  operational incidents: structured error logs on record/failed pass and
  runner `/health` returns `status: "degraded"` with
  `cleanup.incident` + unresolved names. New tests: creation completing
  AFTER the retry window (900ms vs 300ms window) -> unresolved +
  persisted + incident, then reconciliation removes it; state survives a
  simulated restart (reload from disk); daemon-down passes never clear an
  entry; absent-within-grace stays unresolved, absent-past-grace verifies.
  **Not claimed:** guaranteed removal in every daemon-failure scenario —
  daemon down indefinitely, lost state volume, or creation after the
  grace period can still orphan a container; the startup label+prefix
  orphan sweep remains the independent backstop.
- **Dependency audit strengthened:** CI now runs FULL `npm audit`
  (including dev dependencies, no `--omit=dev`) for server/client/runner,
  reporting all severities and failing on high/critical. Local re-run
  2026-12-23: runner full audit **0 vulnerabilities**; server + client
  still blocked here by the registry proxy 403 on the audit endpoint —
  incomplete, not clean; full results only from CI / normal network.
  See `server/DEPENDENCY-AUDIT.md`.
- **Counts reproduced locally 2026-12-23:** backend **83 pass + 5 Redis
  skips (88 total)**, frontend **23/23**, production build green, JS/CJS
  syntax **69/69**, check:secrets pass, CSP check pass (strict correctly
  fails on unstamped placeholder), runner concurrency pass, sustained
  20 jobs 0 failures (queue-wait p95 1210ms this run, peak RSS 170MB;
  numbers vary by machine). Local Node 24 vs pinned 22.
- **Still pending (unchanged):** production deployment + real-host
  verification, human-labelled benchmark (nothing fabricated), Docker
  execution/host isolation CI-verified only, server/client full audit
  results from CI. Production readiness remains the gap, not features.

## Deployment-config review round (2026-12-23, latest)

- **P1 client Docker build can no longer default to a localhost CSP:**
  `client/Dockerfile` defaults `BUILD_ENV=production` and declares
  `ARG VITE_API_URL` with **no default**. Production builds require an
  explicit https `VITE_API_URL` and run `check-csp.cjs --strict` after
  stamping; missing, http, or localhost (incl. https://localhost) API URLs
  fail the build with a clear error. Localhost is allowed only via the
  explicitly selected development build (`BUILD_ENV=development`), which
  `docker-compose.yml` now selects explicitly for local dev. Verified
  locally by simulating the Dockerfile shell branches (no Docker in this
  environment): prod-missing ✗, prod-localhost ✗, prod-https-localhost ✗,
  prod-https ✓ strict-pass, dev-localhost ✓, dev-missing ✗, bad BUILD_ENV
  ✗. This also fixed a latent bug found by that simulation: development
  localhost stamping previously always failed CSP validation, so the local
  compose client build was broken; the validator now accepts localhost
  only with explicit `allowLocalhost`, and production validation of the
  same stamped files still fails (regression-tested).
- **CI production client image:** the docker job builds the client image
  with `BUILD_ENV=production` and a clearly-labelled placeholder
  production-style origin (`https://api.example.com/api`; real host unknown
  until deployment), extracts the stamped nginx config from the image, and
  runs `check-csp.cjs --strict --nginx` on it (plus grep: exact origin
  present, no localhost, no placeholder). Separate fail-closed steps prove
  builds without `VITE_API_URL` and with a localhost URL are rejected.
  CI-verified on push; not locally observed (no Docker here).
- **P1 Render strict install:** `render.yaml` buildCommand is now exactly
  `npm ci --omit=dev` (the `|| npm install --omit=dev` fallback is gone).
  Grep-verified no install fallback remains anywhere; root `install:all`
  and client/server READMEs also use `npm ci` now.
- **Deployment architecture clarified:** `render.yaml` header comments,
  README "Deployment — two paths", and this audit now state plainly that
  the Render blueprint is the LIMITED path (runner control service in
  explicit `RUNNER_EXECUTION=process` mode, no Docker socket, no per-run
  containers) and is NOT the isolated Docker execution architecture.
  Intended public multi-user production is a dedicated/rootless Docker
  host (or gVisor/Firecracker) with `docker-compose.runner-docker.yml` +
  `RUNNER_EXECUTION=docker`, verified via
  `scripts/verify-runner-host.js --strict`. The runner now logs a loud
  startup warning when process mode runs with `NODE_ENV=production`
  (smoke-verified locally). Render private-service networking still needs
  real deployment verification.
- **Counts reproduced locally 2026-12-23:** backend **87 pass + 5 Redis
  skips (92 total; +4 regression tests for Dockerfile/render/compose/dev-CSP)**,
  frontend **23/23**, production build green, JS/CJS syntax **69/69**,
  check:secrets pass, CSP check pass (strict correctly fails unstamped).
  Local Node 24 vs pinned 22.
- **Still pending (unchanged):** production deployment + real-host
  verification, human-labelled benchmark (nothing fabricated), Docker
  execution/host isolation CI-verified only, server/client full audit
  results from CI.

## Final documentation cleanup (2026-12-23, 9.4/10 review) — freeze

Documentation-only round (plus one stale code comment); no features, no
behaviour changes. Docs now match the implementation:

- **Client README auth corrected:** access token in memory only (never
  localStorage/sessionStorage, legacy key purged), refresh token in
  HttpOnly cookie, refresh after reload/401, cross-tab coordination via
  Web Locks + BroadcastChannel/storage-event signals carrying no
  credential. Repo-wide grep for stale localStorage-token claims: only
  the legacy-purge code/tests, the non-sensitive cached user profile,
  drafts/plan checkboxes, and this audit's history remain. The stale
  `server/src/middleware/auth.js` comment ("kept in
  memory/localStorage") was corrected to in-memory only.
- **Architecture diagram updated** (root README + ARCHITECTURE.md): the
  "Version 3" label and disposable-child-process runner depiction are
  gone. Diagram now shows runner control service + per-run
  `--network none` execution containers (docker mode), process mode as
  dev/limited-Render only, cleanup reconciliation, in-memory token +
  HttpOnly cookie auth, exact-origin CSP, and Redis fail-closed policy.
- **Redis claims corrected:** the old optional/graceful-fallback
  wording is no longer presented as the production story. Documented policy matches
  `server/src/services/redisPolicy.js`: `REDIS_REQUIRED=true` fails
  closed; unset = required in production when `REDIS_URL` is set,
  fallback only in dev/test or production without `REDIS_URL`
  (single-instance limited); `REDIS_REQUIRED=false` = explicit opt-out.
  Env table (incl. new `REDIS_REQUIRED` row), setup notes,
  ARCHITECTURE.md, server README, and `server/.env.example` aligned.
- **Atlas Network Access:** the `0.0.0.0/0` instruction is removed.
  README, ARCHITECTURE.md, and the deployment checklist now instruct
  restricting access to the deployment's known outbound IPs or private
  networking, with `0.0.0.0/0` mentioned only as a temporary debugging
  risk to remove — never as the public-deployment setting.
- **CI audit + Vercel CSP clarifications:** README/ARCHITECTURE/
  DEPENDENCY-AUDIT state that `npm audit || true` reports all
  severities while `--audit-level=high` is the failing gate, so
  lower-severity findings need human review before release (now an
  explicit pre-release checklist item in the README). Vercel guidance
  states plainly that Docker-build CSP stamping only changes the image's
  nginx config and does **not** modify the repo's `client/vercel.json`;
  stamp + commit before deploying to Vercel.
- **Stale counts/claims swept:** resume bullet corrected 88 → 92 backend
  tests (87 pass + 5 Redis skips locally); viva runner/auth answers
  updated to per-run containers + in-memory token; runner load numbers
  no longer quoted as a single "latest" run (dated runs remain here);
  server/runner READMEs aligned on docker vs process mode. Benchmark
  remains 98% / MAE 2.7 / r=0.988 **synthetic only**, human accuracy
  pending, nothing fabricated.
- **Counts reproduced locally 2026-12-23 (docs-only change):** backend
  **87 pass + 5 Redis skips (92 total)**, frontend **23/23**, production
  build green, JS/CJS syntax **69/69**, check:secrets pass, CSP check
  pass (strict correctly fails on the unstamped placeholder). Local
  Node 24 vs pinned 22.
- **Freeze:** development stops here. Next milestone is an actual
  deployment, real-host Docker verification
  (`verify-runner-host.js --strict`), complete dependency-audit results
  from CI (incl. lower-severity review), and human-labelled benchmark
  results — not more features.

## First CI run: dependency audit gate caught real vulnerabilities (2026-12-23)

Repo published to GitHub; first Actions run failed at the full-audit
step (later steps skipped) — the gate working as intended, not weakened.
OSV-identified: mongodb driver critical/high (server prod+dev),
react-router high (client prod), tinypool critical + parse5 high
(client dev). Fixed via mongoose 9.13.6, mongodb-memory-server 12.1.0,
react-router-dom 7.18.8, vitest 4.1.12, jsdom 31.3.0 (details in
server/DEPENDENCY-AUDIT.md). Mongoose 9 async pre-hook migration in
User.js. Local re-verification: backend 87+5 skips, frontend 23/23,
build/CSP/secrets green, OSV zero. CI re-run pending push.
Secrets review: demo/admin credentials are local-seed-only; seed now
hard-refuses NODE_ENV=production; git history contains only
.env.example files, no .env/secrets; no public deployment exists yet,
so demo credentials authenticate nowhere public. Screenshots remain a
checklist (not fabricated); deployment still pending owner's accounts.
