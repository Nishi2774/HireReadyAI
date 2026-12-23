# HireReady AI — AI Mock Interview & Viva Coach

**Practice the interview about *your own work* — before the real one.**

HireReady AI is a placement-preparation platform for final-year CSE students.
Upload your resume (PDF/DOCX), paste a job description, pick a target role or
company pattern (TCS, Infosys, Wipro, Amazon, Microsoft, Google, Startup), and
it conducts a mock interview — Technical, Project Viva, HR, Coding, or Mixed —
with questions generated from your actual skills and projects, context-aware
follow-ups, semantic answer evaluation with evidence, an isolated coding
round, and a final report with a personalised 30-day improvement plan.

Built on the MERN stack (MongoDB, Express, React, Node 22 LTS) with Redis/BullMQ,
a dedicated code-runner service, and the browser Web Speech API for voice.
**The core interview engine runs fully offline** — no paid API key required.
An optional OpenAI-compatible key enables LLM semantic grading (disclosed
per answer, local fallback on any error).

> Demo (local seed only): `demo@hireready.dev` / `Demo@123`,
> admin `admin@hireready.dev` / `Admin@123`. Never seeded in production;
> the login hint only renders in dev.

## Features

- **Resume intelligence** — PDF/DOCX upload (2MB, magic-byte checked, parsed in
  memory), structured extraction (skills with evidence lines, projects,
  experience, education, links), skill aliases, job-description matching
  (matched/missing/readiness), viva questions referencing your detected projects
- **Genuine AI interviewer** — company-specific patterns, adaptive difficulty
  (level 1–5), conversation memory, context-aware follow-ups quoting your
  answer, structured feedback with evidence from your own words
- **Semantic evaluation** — concept coverage with synonyms, 17 misconception
  detectors with hard score caps + explanations, keyword-stuffing detection;
  a long keyword-stuffed wrong answer scores in the low band (regression-tested)
- **Voice mode** — speak answers (Web Speech recognition, `en-IN`), questions
  read aloud, graceful typing fallback
- **Coding round** — 8 JavaScript problems, in-browser editor, sample + hidden
  tests, submission history with test reports; execution in the dedicated
  isolated runner service (below)
- **Analytics** — dashboard score trend, topic mastery, time/question,
  difficulty performance, company readiness, misconceptions flagged
- **Final report + 30-day plan** — verdict, weak topics, weekly focuses/tasks
- **Question bank** — 72 questions (DSA, JS, React, Node, DBMS, OS, CN, OOP,
  System Design, HR, Viva), filterable practice

## Architecture (current)

```mermaid
flowchart LR
  subgraph Client["React Client (Vite) — CSP connect-src: 'self' + exact API origin only"]
    UI["Dashboard · Resume · Interview Room (voice) · Coding · Report<br/>access token in memory only; refresh via HttpOnly cookie"]
  end
  subgraph API["Express API (Node 22)"]
    MW["Request-id + JSON logging · rate limits · validation<br/>JWT access (15m, in-memory client-side) + HttpOnly refresh cookie<br/>atomic rotation · cross-tab refresh lock · RBAC"]
    SVC["Services: semantic scoring · resume parser<br/>company patterns · benchmark · metrics"]
  end
  subgraph Data["Data"]
    MONGO[("MongoDB: users, resumes (encrypted), interviews, submissions")]
    REDIS[("Redis: cache + BullMQ queue<br/>fail-closed when required / production-configured;<br/>fallback only dev/test, prod without REDIS_URL,<br/>or explicit REDIS_REQUIRED=false opt-out")]
  end
  AI["AI evaluation: local semantic engine<br/>optional OpenAI-compatible LLM grading"]
  RUNNER["Runner CONTROL service (runner/)<br/>internal runner-net only, shared-secret auth<br/>cleanup reconciliation for unresolved containers"]
  EXEC["Per-run execution container (docker mode)<br/>--network none · non-root · read-only · limits<br/>process mode = dev / limited Render path only"]
  RUNNER --> EXEC
  UI -->|"HTTPS JSON + Bearer JWT"| MW
  MW --> SVC
  SVC --> MONGO
  SVC --> REDIS
  SVC --> AI
  SVC -->|"POST /run + shared secret"| RUNNER
```

Key flows:

- **Personalised questions** — resume/JD text → structured extraction →
  questions about the student's real projects and skill gaps, mixed with
  company-pattern and question-bank questions; difficulty adapts per answer.
- **Answer evaluation** — deterministic semantic rubric (concepts,
  misconceptions, relevance, examples/tradeoffs) so scores are explainable
  and offline; optional LLM grading blends 60/40 and is disclosed per answer.
- **Coding safety** — see Security. Expected outputs never leave the API;
  hidden tests are redacted from results.

## Security

- **Coding sandbox (per-run container, `--network none`):** `runner-net`
  carries only API ↔ runner **control** traffic (internal network, no
  published ports, shared-secret auth). Untrusted code never runs on that
  network: in production mode (`RUNNER_EXECUTION=docker`, see
  `docker-compose.runner-docker.yml`) the runner starts one **ephemeral
  execution container per run** with `--network none` — no network
  interface, so compromised code cannot reach the API peer, the runner,
  Mongo/Redis, or the internet — plus non-root user, read-only rootfs +
  tmpfs, `cap_drop: ALL`, `no-new-privileges`, 128MB / 0.5 CPU / 64 pids
  limits, no environment/secrets, `--rm` after the run. Inside it, the
  worker adds empty env, Node permission model and a 48MB heap cap;
  `node:vm` there is defence-in-depth only, **not** the boundary.
  ⚠️ Docker-socket access is root-equivalent on the host: run the runner
  on a dedicated/rootless Docker host (or gVisor/Firecracker runtime) for
  true multi-tenant isolation. Dev child-process mode
  (`RUNNER_EXECUTION=process`, default) is not for production; docker mode
  failing is a clean error, never a silent fallback.
- **Runner concurrency/memory:** inside the 256MB container, 2 workers execute
  at once and further submissions queue (bounded queue, then 429). Verified:
  4 concurrent jobs (normal, memory-heavy, infinite loop, require/fs attack)
  plus a 5th queued job all complete isolated, with peak runner
  process-tree RSS under the 256MB budget in local runs (observed roughly
  170–222MB depending on run/machine; see `AUDIT.md` for dated runs).
  Sustained load (20 jobs / 50ms interval): 0 failures in local runs,
  queue-wait and RSS likewise machine-dependent — re-run the scripts
  below for current numbers rather than quoting a single run.
  `node scripts/test-runner-concurrency.js`, `node scripts/test-runner-sustained.js`.
- **Container cleanup reconciliation:** cleanup is reported only as
  `confirmed-removed`, `never-existed-verified`, or `unresolved` — never
  as success when unverified. Unresolved containers (daemon slower than
  the bounded in-request retry window, or daemon down) are persisted in a
  reconciliation store (`RUNNER_CLEANUP_STATE_PATH`, volume-backed in the
  docker compose override) and retried asynchronously (startup + periodic)
  until removal is confirmed or non-existence is verified after a grace
  period; `/health` reports `degraded` + incident count meanwhile. This
  reduces but does not eliminate orphan risk (daemon down indefinitely or
  state volume lost can still leave a container; startup orphan sweep is
  the independent backstop).
- **Job ownership:** every background job records its owner; status/result
  reads require owner-or-admin (404 for non-owners, no existence leak),
  benchmark jobs are admin-only, and job lists are owner-scoped.
- **Auth:** bcrypt hashing; 15-minute JWT access token kept **in memory only**
  (never localStorage/sessionStorage; reload recovers via refresh cookie,
  cross-tab refresh serialised with Web Locks, login/logout signalled via
  BroadcastChannel without sharing tokens); refresh token only in
  an HttpOnly cookie with **atomic rotation** (single conditional
  `findOneAndUpdate` claim — concurrent refreshes produce exactly one winner),
  token-family reuse revocation, CSRF header check, RBAC (student/admin,
  env-based admin bootstrap). Production refuses a weak `JWT_SECRET`.
- **Privacy:** raw resume/project text AES-256-GCM encrypted at rest
  (`DATA_ENCRYPTION_KEY`); privacy disclosure in Profile (answers go to an
  external AI provider only if a key is configured, disclosed per answer);
  delete-my-data erases resume/interviews/coding/plan; upload/AI/coding
  rate limits; structured JSON logs with request id + latency; admin metrics
  (errors, latency p50/p95, AI calls + estimated cost).

## Evaluation, resume & reliability

- **Question-specific rubrics:** all 72 questions store required/optional/
  advanced concepts, misconceptions and example expectations; feedback shows
  met/partial/missed rubric items (rubric never leaked before answering).
  Partial credit for paraphrased/alternative explanations; substance-density,
  repetition and filler penalties so long low-substance answers don't win;
  misconception detection is negation/context-aware (false-positive tested).
- **Clarity & assertiveness** replaces "confidence": written answers cannot
  measure real confidence, voice or personality — this dimension only scores
  clear, direct, well-structured wording (legacy `confidence` alias retained).
- **Resume/JD:** unusual project-title formats, expanded skill synonyms,
  experience split into title/company/dates/responsibilities, JD required vs
  preferred skills (80/20 readiness), evidence sentence per skill. Derived
  profile text (project descriptions, skill evidence, responsibilities) is
  AES-256-GCM encrypted at rest like the raw resume.
- **Reliability:** Redis fail-closed in production when configured/required,
  liveness vs readiness health endpoints, persisted cross-instance metrics,
  per-user rate limits on expensive endpoints, log paths without query
  strings, strict CSP, retention policy + deletion incl. queued jobs.
- **Frontend:** consistent loading/empty/error/retry states, double-submit
  guards, draft preservation across refresh/failure/session expiry, score
  explanations, keyboard/focus/mobile polish.

## AI evaluator benchmark

100 **synthetic** labelled answers (25 questions × 4 bands), calibrated:
band accuracy **98%**, MAE **2.7**, Pearson correlation **0.988**;
per-dimension MAE/correlation/band-accuracy: technical depth 5.5/0.981/90%,
relevance 5.3/0.974/79%, communication 5.9/0.981/85%,
clarity & assertiveness 8.1/0.914/76% (synthetic per-dimension targets).
wrong-but-long answers average **15** (target 15), weak-but-partly-correct
**33** (target 35). Confusion matrix + precision/recall in `BENCHMARK.md`.
Run it: `node scripts/benchmark.js`.

⚠️ Synthetic labels measure consistency, not real grading accuracy.
**Human-labelled accuracy is still pending** — no human labels are fabricated.
To collect independent evaluations (Nishi + ideally a second labeller):

1. Export the blind dataset (no bands/scores shown):
   `node scripts/label-benchmark.js export labels-a.csv`
   or use the in-app `/benchmark-labelling` page.
2. Each labeller independently fills `band`
   (excellent|good|weak|wrong) and optionally `target` (0–100) for all 100
   answers, without looking at evaluator output or each other's labels.
3. Evaluate: `node scripts/benchmark.js --labels labels-a.csv --labels labels-b.csv`
   → accuracy, MAE, correlation, calibration, confusion matrix,
   precision/recall, plus **inter-rater agreement % and Cohen's kappa**
   when 2+ label files are given. Writes `BENCHMARK-human.md`.

## Testing

```bash
npm test            # backend + frontend (Redis integration when REDIS_URL set)
npm run build       # production frontend build
npm run check:secrets
node scripts/test-runner-concurrency.js   # 4 concurrent jobs, 256MB config
node scripts/test-runner-sustained.js     # 20 jobs sustained, queue wait + RSS
bash scripts/runner-container-test.sh     # Docker: real execution in container
node scripts/benchmark.js                 # AI evaluator benchmark
```

- Backend: **92 tests — 87 pass + 5 Redis-integration skips locally;
  92/92 expected in CI with real Redis** — auth incl. concurrent-refresh/replay, resume PDF/DOCX + JD match,
  semantic scoring regression, runner service + attacks + concurrency,
  Redis/BullMQ retries + worker-restart persistence, benchmark + kappa.
- Frontend: **23/23** (Vitest + Testing Library). Production build green,
  no demo credentials in the bundle.
- CI (GitHub Actions, Node 22): **full** dependency audit incl. dev deps
  (server/client/runner; `npm audit || true` prints every severity, then
  `npm audit --audit-level=high` fails the build on high/critical).
  ⚠️ Lower-severity (moderate/low/info) findings are therefore
  **reported but do not fail CI** — a human must review and triage them
  before any public release (see release checklist below). CSP policy check, secret scan, backend tests against a real
  Redis service container, frontend tests, build, benchmark, Docker image
  builds (client production image built with an explicit https API origin —
  placeholder `https://api.example.com` in CI — with `check-csp --strict`
  run against the nginx config extracted from the image, plus fail-closed
  builds proving missing/localhost `VITE_API_URL` are rejected), compose
  validation, **runner container isolation test** (actual
  code execution inside the container: normal solution, fs/secret attacks,
  infinite loop, non-root, read-only fs, no egress, 256MB limit), and the
  concurrency/memory test. Docker is not available in every dev environment;
  the container test runs in CI on push (and locally wherever Docker exists).
- Honest status: **not deployed yet** (needs the owner's accounts);
  `scripts/verify-deployment.js` is the post-deploy checklist. See `AUDIT.md`.

## Setup (local)

Prerequisites: **Node 22 LTS** (pinned in `.nvmrc`, `engines`, Dockerfiles,
CI, Render `NODE_VERSION`), MongoDB local or Atlas URI. Redis is not
required for local dev/test (in-memory/in-process fallback), but see the
fail-closed policy under Environment variables — production is different.

```bash
npm run install:all
cp server/.env.example server/.env   # MONGO_URI + JWT_SECRET (+ RUNNER_URL/SECRET)
cp client/.env.example client/.env   # VITE_API_URL=http://localhost:5000/api
npm run seed                          # demo + admin users (local only)
npm run dev:server                    # terminal 1 → http://localhost:5000
npm run dev:client                    # terminal 2 → http://localhost:5173
# Optional isolated runner: RUNNER_SECRET=... node runner/src/server.js
```

Docker (local/reference stack — client, API, Mongo, Redis, runner):

```bash
# set JWT_SECRET + RUNNER_SECRET in .env first (openssl rand -hex 32)
docker compose up --build   # client :8080, API :5000, runner internal-only
```

Compose explicitly selects the client's **development** build
(`BUILD_ENV=development`), the only build allowed to stamp a localhost API
origin into the CSP. The client Dockerfile defaults to
`BUILD_ENV=production` with **no default `VITE_API_URL`**: a production
build must pass an explicit https API URL
(`docker build --build-arg VITE_API_URL=https://<api-host>/api ./client`)
and fails clearly if it is missing, http, or localhost — forgetting the
arg can no longer produce a localhost production CSP.

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `MONGO_URI` | server | MongoDB connection string (Atlas in production) |
| `JWT_SECRET` | server | Long random secret; weak values refused in production |
| `DATA_ENCRYPTION_KEY` | server | AES-256-GCM key for resume text at rest |
| `CLIENT_ORIGIN` | server | Frontend origin(s) for CORS |
| `REDIS_URL` | server | Cache + BullMQ queue. Policy (`server/src/services/redisPolicy.js`): `REDIS_REQUIRED=true` → fail-closed (refuses to start / 503s, no silent fallback); unset → required in production when `REDIS_URL` is set, fallback only in dev/test or production with no `REDIS_URL` (single-instance limited); `REDIS_REQUIRED=false` → explicit opt-out allowing fallback even in production |
| `REDIS_REQUIRED` | server | See `REDIS_URL` row. Set `true` in real production; `false` only as a deliberate single-instance/free-tier opt-out |
| `RUNNER_URL` / `RUNNER_SECRET` | server + runner | Isolated code-runner service + shared secret |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | server | Optional env admin bootstrap |
| `OPENAI_API_KEY` (+ model/base URL) | server | Optional LLM grading; app works without it |
| `VITE_API_URL` | client | Backend API base |

🔐 Never commit `.env` — only `.env.example` placeholders.

## Deployment — two paths, do not confuse them

**Path A (limited/demo): Atlas → Render → Vercel.** The Render blueprint
deploys the API plus a private runner CONTROL service in **process
execution mode** (`RUNNER_EXECUTION=process`, set explicitly in
`render.yaml`). Render provides no Docker socket, so this path does **not**
deploy the isolated per-run `--network none` container architecture;
untrusted code runs as a disposable child process inside the runner
container. The runner logs a loud warning when process mode runs with
`NODE_ENV=production`. Fine for a demo/limited deployment; not the public
multi-user sandbox.

**Path B (intended public multi-user production): dedicated Docker host.**
Rootless Docker (or gVisor/Firecracker runtime) running
`docker-compose.yml` + `docker-compose.runner-docker.yml` with
`RUNNER_EXECUTION=docker` — every run an ephemeral `--network none`
container. Verify the host first:
`node scripts/verify-runner-host.js --strict`.

Path A steps:

1. **MongoDB Atlas** — free M0 (Mumbai `ap-south-1`), DB user, then
   **restrict Network Access to your deployment's known outbound IP
   addresses** (or use Atlas private networking / VPC peering where the
   plan supports it) and copy the `mongodb+srv://…/hireready` string.
   Do **not** leave Network Access open to `0.0.0.0/0` (the whole
   internet) for a public deployment; if you use it briefly while
   debugging from a changing home IP, treat it as a temporary risk and
   remove it as soon as the deployment's egress IPs are known. Note some
   free-tier hosts do not offer static outbound IPs — in that case prefer
   a host/plan that does, or private networking, over permanent
   `0.0.0.0/0`.
2. **Render** — Blueprint from `render.yaml` (API + private runner service,
   process mode as above; API install is strict `npm ci --omit=dev`, no
   `npm install` fallback). Set `MONGO_URI`, strong `JWT_SECRET`,
   `DATA_ENCRYPTION_KEY`, `ADMIN_EMAIL/PASSWORD`,
   `RUNNER_URL=http://hireready-runner:5050` and the same `RUNNER_SECRET`
   on both services. ⚠️ Render private-service networking still needs
   **real deployment verification** on your plan (not yet observed live).
   Health: `/api/health`.
3. **Vercel** — root directory `client`, `VITE_API_URL=https://<api>.onrender.com/api`.
   ⚠️ **CSP:** production `connect-src` allows only `'self'` + the exact API
   origin. Before deploying, stamp it (Vercel reads `vercel.json` headers at
   deploy time, so this must happen before, not during, the build):
   `VITE_API_URL=https://<api>.onrender.com/api npm run csp:apply`, commit the
   stamped `client/vercel.json` + `client/nginx.conf`, and verify with
   `node client/scripts/check-csp.cjs --strict`. Unstamped, the placeholder
   is invalid CSP and browsers fall back to `'self'` only (fail-closed: the
   cross-origin API will be blocked until stamped). ⚠️ Stamping inside a
   Docker build only changes the nginx config **inside that image** — it
   does **not** modify the repository's `client/vercel.json`. For Vercel
   you must run `csp:apply` in the repo and commit the stamped
   `vercel.json` (and `nginx.conf`) before deploying. The client Docker
   image stamps from its explicit https `VITE_API_URL` build arg (production
   default; missing/localhost fails the build — localhost only via
   `BUILD_ENV=development`). Localhost/ws
   connect sources exist only in Vite dev-server headers; the app uses no
   WebSockets, so production has no `ws:`/`wss:` at all.
4. Set `CLIENT_ORIGIN` on Render to the Vercel URL; redeploy.
5. Do **not** seed production. Verify: `node scripts/verify-deployment.js https://<api-host>`.

## Pre-release checklist (before any public launch)

Development is frozen at this point; these are verification/release
steps, not new features:

- [ ] Deploy (Path A limited, or Path B dedicated/rootless Docker host
      for public multi-user) and verify live: health/readiness, cookie
      auth across reload + tabs, runner execution, Redis behaviour.
- [ ] On the production Docker host: `node scripts/verify-runner-host.js --strict`.
- [ ] Atlas Network Access restricted to known deployment outbound IPs /
      private networking — no permanent `0.0.0.0/0`.
- [ ] CSP stamped with the exact production API origin and committed
      (`client/vercel.json` for Vercel — Docker-build stamping does not
      change the repo file); `node client/scripts/check-csp.cjs --strict` passes.
- [ ] Full dependency audits (server/client/runner, incl. dev deps) run
      where the registry is reachable; **review lower-severity findings
      too** — CI reports them but only fails on high/critical.
- [ ] Redis policy decided explicitly (`REDIS_REQUIRED=true` for real
      production; `false` only as a documented single-instance opt-out).
- [ ] Human-labelled benchmark collected (100 blind answers, ideally
      2 independent labellers + kappa); until then quote synthetic
      metrics as consistency only.
- [ ] Screenshots added (below); secrets rotated/set only in provider
      dashboards, never committed or pasted in chat.

## Screenshots checklist (add to `docs/screenshots/`)

- [ ] Landing page
- [ ] Dashboard with score trend + analytics
- [ ] Resume analysis (PDF upload, extracted/matched/gaps, JD match)
- [ ] Interview room (company pattern, voice controls, adaptive level)
- [ ] Per-answer feedback (score breakdown + evidence + misconception)
- [ ] Final report + 30-day plan
- [ ] Coding room with test results + submission history
- [ ] Benchmark + blind labelling page
- [ ] Mobile view

## Explain it in your viva (likely questions)

- **Why a local engine instead of only an LLM?** Cost, latency, offline use,
  explainable scores. LLM grading is optional, disclosed, and falls back.
- **How do you know the evaluator is accurate?** Benchmark of 100 labelled
  answers with calibration/confusion/precision-recall; synthetic today,
  blind human labelling tooling ready (kappa for 2+ labellers) — honest
  about what is and isn't proven yet.
- **Is running user code safe?** In docker mode, the per-run ephemeral
  `--network none` container (non-root, read-only, resource limits,
  reconciled cleanup) is the boundary; the runner control service sits on
  an internal network and never shares a network with execution
  containers. Process mode (dev / limited Render path) is a disposable
  permission-model child and is explicitly not the hardened sandbox;
  `node:vm` is defence-in-depth only. Attacks and concurrency/memory are
  automated tests, container execution runs in CI.
- **How is auth secured?** Short-lived access JWT kept in memory only on
  the client (never web storage) + HttpOnly refresh cookie, refresh on
  reload/401, cross-tab refresh serialised with Web Locks, atomic
  rotation, family reuse revocation, RBAC, rate limits, strict CSP with
  exact-origin `connect-src`.
- **What breaks first at scale?** Runner throughput (queue + horizontal
  runner replicas), LLM cost (cache + local engine), Mongo hot paths
  (indexes + pagination already in).

## Resume bullet

> Built HireReady AI, an AI mock-interview platform (React, Node 22, MongoDB,
> Redis/BullMQ) with PDF/DOCX resume intelligence, company-pattern adaptive
> interviews, semantic answer evaluation benchmarked on 100 labelled answers
> (98% synthetic band accuracy, MAE 2.7), and a container-isolated coding runner;
> verified by 92 backend tests (87 pass + 5 Redis-integration skips
> locally; 92/92 expected in CI) + 23 frontend tests and CI Docker
> isolation tests.

## Future scope

- Human-labelled benchmark (100 blind labels, 2 labellers, kappa) — tooling ready
- Multi-language code execution (Python, Java, C++) in the runner
- RAG over full project reports; Hindi/Marathi voice interviews
- Peer mock interviews; placement-cell cohort analytics

## Author

Nishi Agarwal — final-year CSE. Companion project: SkillSwap (student skill
exchange, deployed). Architecture detail: `ARCHITECTURE.md`; verification
evidence and honest limitations: `AUDIT.md`; benchmark: `BENCHMARK.md`.
