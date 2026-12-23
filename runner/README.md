# HireReady code runner (control service)

Dedicated code-execution control service. **Never expose it publicly** —
only the API may reach it, over the private/internal `runner-net`, with
the shared `RUNNER_SECRET` header (`x-runner-secret`).

- `GET /health` — liveness + execution mode (no secret, no data).
- `POST /run` `{code, tests:[{input}]}` → `{success, results, logs,
  queueWaitMs, executionMs, executionMode}`. Expected outputs are never
  sent to the runner; the API compares results.

## Execution modes

- **`RUNNER_EXECUTION=docker` (production):** each run is a fresh
  ephemeral container (`runner/Dockerfile.worker`, image
  `RUNNER_WORKER_IMAGE`) started with `--network none` — no network
  interface, so untrusted code cannot reach the API peer on
  `runner-net`, this service, Mongo/Redis, or the internet — plus
  non-root `10001:10001`, read-only rootfs + tmpfs `/tmp`, `cap_drop
  ALL`, `no-new-privileges`, 128MB memory (no swap), 0.5 CPU, 64 pids,
  no environment/secrets, `--pull never`, `--rm`. Code+inputs on stdin,
  results on stdout, wall-clock timeout kills the container by name.
  Build the worker image first:
  `docker build -f runner/Dockerfile.worker -t hireready-runner-worker:latest ./runner`
  and run with `docker-compose.runner-docker.yml`.
  ⚠️ **Docker-socket risk:** this mode needs Docker daemon access
  (`DOCKER_HOST` or `/var/run/docker.sock`), which is root-equivalent on
  the host. Use a dedicated or rootless Docker host, or a
  gVisor/Firecracker-backed runtime, for true multi-tenant isolation.
  Never mount the socket into the API container.
- **`RUNNER_EXECUTION=process` (dev default; also explicitly set by the
  limited Render blueprint, which has no Docker socket):** disposable
  child process per run (empty env, Node permission model, 48MB heap,
  SIGKILL timeout). Convenient locally / demo-grade on Render; **not** a
  hardened boundary and not the isolated container architecture. The
  runner logs a loud warning when process mode runs in production.
  Docker mode failing is a clean error — never a silent fallback.

Concurrency: 2 executing + bounded queue inside the 256MB runner
container (bursts queue, overflow 429). Local dev:
`RUNNER_SECRET=... node src/server.js`, API `RUNNER_URL=http://localhost:5050`
with the same secret. If `RUNNER_URL` is unset the API uses its local
child-process mode (dev only); if set but down, runs fail cleanly.

Cleanup race: on timeout the CLI is killed and awaited (bounded), then
removal is retried for a bounded window polling for a container the
daemon may still be creating. Cleanup is reported only as
`confirmed-removed`, `never-existed-verified`, or `unresolved` —
unverified cleanup is never success. Unresolved containers are persisted
(`RUNNER_CLEANUP_STATE_PATH`; volume-backed in the docker compose
override) and reconciled asynchronously (startup + every
`RUNNER_CLEANUP_RECONCILE_MS`, default 30s) until removal is confirmed or
absence past the grace period (`RUNNER_CLEANUP_GRACE_MS`, default 10min)
verifies non-existence. While any entry is unresolved, `/health` reports
`status: "degraded"` with `cleanup.incident` — treat as an operational
incident. Failures are also structured-logged, counted on `/health`
(`cleanup`), and optionally appended to `RUNNER_CLEANUP_FAILURE_LOG`.
This does not guarantee removal if the daemon stays down or the state
volume is lost; the startup orphan sweep is the backstop. Before public multi-user deployment run
`node scripts/verify-runner-host.js --strict` on the runner host —
dedicated host + rootless Docker or gVisor/Firecracker required; the
current setup is not equivalent to a hardened multi-tenant sandbox.
