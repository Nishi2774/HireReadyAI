// Per-run ephemeral container execution (production mode).
//
// The runner CONTROL service is the only peer of the API on runner-net.
// Untrusted code never runs in the control service's network namespace:
// each run is a fresh container with --network none, so it cannot reach
// the API, the runner, Mongo, Redis, or the internet — there is no
// network interface to reach them with. Code+test inputs arrive on stdin,
// results leave on stdout, and the container is removed (--rm) after.
//
// Cleanup is belt-and-braces, because --rm alone does not cover a killed
// CLI / crashed control process:
//   * every execution container carries label hireready.exec=1 and the
//     name prefix hireready-exec-;
//   * executeInContainer always issues `docker rm -f <name>` after
//     success, crash, output-limit and timeout, and only resolves once
//     that removal attempt has finished (bounded by a short timeout);
//   * cleanupOrphanedContainers() removes any labelled/prefixed
//     containers left by a previous control process — the runner calls
//     it at startup in docker mode (see runner/src/server.js);
//   * cleanup that cannot be CONFIRMED within the bounded in-request
//     window is recorded as unresolved in a persistent reconciliation
//     store (cleanupReconciler.js) and retried asynchronously until
//     removal is confirmed or non-existence is verified after a grace
//     period. Unverified cleanup is never reported as success. This
//     still does not guarantee removal in every daemon-failure
//     scenario (daemon down indefinitely, state volume lost).
//
// Enabling this mode requires the runner to talk to a Docker daemon
// (DOCKER_HOST or /var/run/docker.sock). Access to the Docker socket is
// effectively root on the host: run the runner on a dedicated/rootless
// Docker host (or gVisor/Firecracker-backed runtime) for true
// multi-tenant isolation. See runner/README.md.
const crypto = require('node:crypto');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const reconciler = require('./cleanupReconciler');

const DEFAULT_IMAGE = 'hireready-runner-worker:latest';
const EXEC_NAME_PREFIX = 'hireready-exec-';
const EXEC_LABEL = 'hireready.exec=1';
// Image references come from operator env, never from user input; still
// validate so a typo cannot become a docker flag (arg injection).
const IMAGE_RE = /^[a-z0-9][a-z0-9._\-/:@]*$/i;
const CONTAINER_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

// Cleanup metrics: structured log line on every failure (captured by the
// container/host log pipeline = persistent), optional append to
// RUNNER_CLEANUP_FAILURE_LOG, and an in-process counter the runner
// exposes on /health. A cleanup failure must never be silent.
const cleanupMetrics = { attempts: 0, successes: 0, failures: 0, retries: 0, lastFailure: null };
function getCleanupMetrics() {
  let reconciliation = null;
  try { reconciliation = reconciler.getReconciliationMetrics(); } catch { /* metrics only */ }
  return { ...cleanupMetrics, reconciliation, incident: Boolean(reconciliation && reconciliation.incident) };
}
function recordCleanupFailure(ref, detail, opts = {}) {
  cleanupMetrics.failures += 1;
  const entry = { level: 'error', msg: 'execution container cleanup failed', ref: String(ref), detail: String(detail || '').slice(0, 300), at: new Date().toISOString(), failures: cleanupMetrics.failures };
  cleanupMetrics.lastFailure = entry;
  try { console.error(JSON.stringify(entry)); } catch { /* ignore */ }
  const logPath = opts.failureLogPath || process.env.RUNNER_CLEANUP_FAILURE_LOG;
  if (logPath) { try { fs.appendFileSync(logPath, JSON.stringify(entry) + '\n'); } catch { /* log pipeline still has it */ } }
  return entry;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildDockerArgs({
  image = DEFAULT_IMAGE,
  name = `${EXEC_NAME_PREFIX}${crypto.randomBytes(6).toString('hex')}`,
  memoryMb = 128,
  cpus = '0.5',
  pidsLimit = 64,
} = {}) {
  if (!IMAGE_RE.test(image) || image.startsWith('-')) throw new Error(`Invalid runner worker image: ${image}`);
  if (!CONTAINER_REF_RE.test(name)) throw new Error(`Invalid container name: ${name}`);
  return [
    'run', '--rm', '-i',
    '--name', name,
    '--label', EXEC_LABEL,
    '--label', 'hireready.service=coding-runner',
    '--network', 'none', // no interface: cannot reach API/runner/DB/internet
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
    '--user', '10001:10001',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges:true',
    '--memory', `${memoryMb}m`,
    '--memory-swap', `${memoryMb}m`, // no swap beyond the memory limit
    '--cpus', String(cpus),
    '--pids-limit', String(pidsLimit),
    '--pull', 'never', // image must be pre-built; never pull at run time
    // No --env: the execution container receives no secrets at all.
    image,
  ];
}

function dockerEnv() {
  // Empty env except DOCKER_HOST passthrough so the CLI can find the
  // daemon; no application secrets reach the docker client either.
  const env = {};
  if (process.env.DOCKER_HOST) env.DOCKER_HOST = process.env.DOCKER_HOST;
  if (process.env.PATH) env.PATH = process.env.PATH;
  // The control container runs as uid 10001 with a read-only rootfs and
  // no real home; without HOME the Docker CLI can fail before reaching
  // the daemon. Pin its config to tmpfs /tmp (never carries secrets:
  // --pull never, no registry auth is used or wanted).
  env.HOME = process.env.HOME || '/tmp';
  env.DOCKER_CONFIG = process.env.DOCKER_CONFIG || '/tmp/.docker';
  return env;
}

// Run a docker CLI command to completion (bounded). Never rejects:
// resolves { ok, code, stdout, stderr } so cleanup paths stay simple.
// spawnFn is injectable for unit tests.
function runDocker(args, { dockerBin = process.env.DOCKER_BIN || 'docker', spawnFn = spawn, timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnFn(dockerBin, args, { env: dockerEnv(), stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (err) { return resolve({ ok: false, code: null, stdout: '', stderr: String(err.message || err) }); }
    let stdout = ''; let stderr = ''; let settled = false;
    const finish = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* dead */ }
      finish({ ok: false, code: null, stdout, stderr: `${stderr} (docker CLI timed out after ${timeoutMs}ms)` });
    }, timeoutMs);
    if (timer.unref) timer.unref();
    if (child.stdout) { child.stdout.setEncoding?.('utf8'); child.stdout.on('data', (c) => { if (stdout.length < 65536) stdout += c; }); }
    if (child.stderr) { child.stderr.setEncoding?.('utf8'); child.stderr.on('data', (c) => { if (stderr.length < 8192) stderr += c; }); }
    child.on('error', (err) => finish({ ok: false, code: null, stdout, stderr: String(err.message || err) }));
    child.on('close', (code) => finish({ ok: code === 0, code, stdout, stderr }));
    // Test doubles may only emit close after stdin ends; real docker with
    // stdio ignore has no stdin, so this is a no-op in production.
    try { child.stdin?.end?.(); } catch { /* ignore */ }
  });
}

// Force-remove one execution container by name/id. `rm -f` also kills a
// still-running container, covering the timeout path where killing the
// `docker run` CLI alone would leave the container alive.
//
// Race this guards against: on timeout we SIGKILL the docker CLI, but the
// daemon may still be processing the original create request. An immediate
// `rm -f` then reports "No such container" and the container appears a
// moment later, orphaned. So when creation may still be pending
// (pendingPossible: timeout / output-limit / spawn-error paths) an
// already-gone result is NOT trusted immediately: we poll for the
// container's appearance for a bounded window and remove it if it shows
// up. Removal failures are retried within the same window, then recorded
// (structured log + counter + optional failure-log file). The startup
// orphan sweep remains only as a backstop.
async function cleanupContainer(ref, opts = {}) {
  if (!ref || !CONTAINER_REF_RE.test(String(ref))) return { ok: false, status: 'unresolved', ref, error: 'invalid container ref' };
  const name = String(ref);
  const pendingPossible = Boolean(opts.pendingPossible);
  const windowMs = opts.retryWindowMs ?? (pendingPossible ? Number(process.env.RUNNER_CLEANUP_RETRY_MS || 3000) : 0);
  const intervalMs = opts.retryIntervalMs ?? 250;
  const deadline = Date.now() + Math.max(0, windowMs);
  let attempt = 0; let lastStderr = '';
  for (;;) {
    attempt += 1; cleanupMetrics.attempts += 1;
    if (attempt > 1) cleanupMetrics.retries += 1;
    const r = await runDocker(['rm', '-f', name], opts);
    lastStderr = r.stderr || '';
    const alreadyGone = /no such container/i.test(lastStderr);
    if (r.ok) { cleanupMetrics.successes += 1; return { ok: true, status: 'confirmed-removed', ref: name, alreadyGone: false, attempts: attempt }; }
    if (alreadyGone && !pendingPossible) {
      // No create could still be in flight: absence is verified.
      cleanupMetrics.successes += 1;
      return { ok: true, status: 'never-existed-verified', ref: name, alreadyGone: true, attempts: attempt };
    }
    if (Date.now() >= deadline) {
      // Bounded window expired without confirmation. If creation may
      // still be pending, "no such container" proves nothing yet — the
      // daemon may create it later. Record as UNRESOLVED for persistent
      // reconciliation; do not report success.
      const detail = alreadyGone
        ? 'container not visible within cleanup window; delayed creation not excluded'
        : (lastStderr || 'docker rm failed');
      recordCleanupFailure(name, detail, opts);
      if (opts.recordUnresolved !== false) {
        try { reconciler.recordUnresolved(name, detail, opts); } catch { /* logged inside */ }
      }
      return { ok: false, status: 'unresolved', ref: name, attempts: attempt, stderr: lastStderr, waitedForPendingCreate: alreadyGone };
    }
    if (alreadyGone) {
      // Not visible yet: check whether the daemon has since created it.
      const ps = await runDocker(['ps', '-aq', '--filter', `name=^/${name}$`], opts);
      if (!(ps.stdout || '').trim()) await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
      // if it appeared, loop immediately and rm it
    } else {
      await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
    }
  }
}

// Startup sweep: remove execution containers orphaned by a previous
// control process (crash/kill between `docker run` and cleanup). Matches
// on BOTH the label and the name prefix so unrelated containers on a
// shared daemon are never touched. Safe to call when Docker is down:
// resolves { found: 0, removed: 0, error } instead of throwing.
async function cleanupOrphanedContainers(opts = {}) {
  const ps = await runDocker(
    ['ps', '-aq', '--filter', `label=${EXEC_LABEL}`, '--filter', `name=${EXEC_NAME_PREFIX}`],
    opts,
  );
  if (!ps.ok) return { found: 0, removed: 0, error: (ps.stderr || 'docker ps failed').trim().slice(0, 300) };
  const ids = [...new Set(ps.stdout.split(/\s+/).map((s) => s.trim()).filter((s) => /^[a-f0-9]{12,64}$/i.test(s)))];
  if (!ids.length) return { found: 0, removed: 0 };
  const rm = await runDocker(['rm', '-f', ...ids], opts);
  const removed = rm.ok ? ids.length : 0;
  return { found: ids.length, removed, ...(rm.ok ? {} : { error: (rm.stderr || 'docker rm failed').trim().slice(0, 300) }) };
}

async function dockerAvailable(opts = {}) {
  const r = await runDocker(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 2000, ...opts });
  return r.ok;
}

// Spawn `docker run ...`, feed {code, tests:[{input}]} on stdin, collect
// the worker's JSON result on stdout. spawnFn is injectable for unit tests.
function executeInContainer(code, tests, {
  image = process.env.RUNNER_WORKER_IMAGE || DEFAULT_IMAGE,
  memoryMb = Number(process.env.RUNNER_EXEC_MEMORY_MB || 128),
  cpus = process.env.RUNNER_EXEC_CPUS || '0.5',
  timeoutMs = Number(process.env.CODING_RUNNER_TIMEOUT_MS || 4000),
  maxOutput = 256 * 1024,
  dockerBin = process.env.DOCKER_BIN || 'docker',
  spawnFn = spawn,
  cleanupTimeoutMs = 5000,
  cleanupRetryWindowMs,
  cleanupRetryIntervalMs,
  childExitWaitMs = 2000,
  failureLogPath,
  cleanupStatePath,
} = {}) {
  return new Promise((resolve) => {
    const name = `${EXEC_NAME_PREFIX}${crypto.randomBytes(6).toString('hex')}`;
    let args;
    try { args = buildDockerArgs({ image, name, memoryMb, cpus }); }
    catch (err) { return resolve({ error: `Runner misconfigured: ${err.message}` }); }
    let child;
    try {
      child = spawnFn(dockerBin, args, { env: dockerEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) { return resolve({ error: `Runner unavailable: ${err.message}` }); }
    let out = ''; let errOut = ''; let settled = false; let childClosed = false;
    const childClosePromise = new Promise((r) => { child.once?.('close', () => { childClosed = true; r(); }); child.once?.('error', () => { childClosed = true; r(); }); });
    // Every exit path (success / crash / timeout / output limit / spawn
    // error) removes the container before resolving, so a resolved run
    // never leaves a container behind. Cleanup failure is reported on
    // the result (cleanupOk:false) rather than masking the run outcome;
    // the startup orphan sweep is the backstop.
    const finish = (v, { pendingPossible = false } = {}) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      (async () => {
        // Confirm the original docker CLI operation has actually stopped
        // (bounded) before cleanup, so we do not race a create request
        // still in flight to the daemon.
        if (!childClosed) await Promise.race([childClosePromise, sleep(childExitWaitMs)]);
        const c = await cleanupContainer(name, {
          dockerBin, spawnFn, timeoutMs: cleanupTimeoutMs, pendingPossible,
          retryWindowMs: cleanupRetryWindowMs, retryIntervalMs: cleanupRetryIntervalMs, failureLogPath,
          statePath: cleanupStatePath,
        });
        resolve({ ...v, containerName: name, cleanupOk: c.ok, cleanupStatus: c.status, cleanupAttempts: c.attempts });
      })().catch(() => resolve({ ...v, containerName: name, cleanupOk: false, cleanupStatus: 'unresolved' }));
    };
    const killCli = () => { try { child.kill('SIGKILL'); } catch { /* dead */ } };
    const timer = setTimeout(() => { killCli(); finish({ error: `Time limit exceeded (${timeoutMs}ms).` }, { pendingPossible: true }); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; if (out.length > maxOutput) { killCli(); finish({ error: 'Output limit exceeded.' }, { pendingPossible: true }); } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => { if (errOut.length < 4000) errOut += c; });
    child.on('error', (err) => finish({ error: `Runner unavailable: ${err.message}` }, { pendingPossible: true }));
    child.on('close', (exitCode) => {
      if (settled) return;
      let parsed = null;
      try { parsed = JSON.parse(out); } catch { /* below */ }
      if (!parsed || !Array.isArray(parsed.results)) {
        const hint = /heap out of memory|allocation failed|OOMKilled/i.test(errOut) ? 'Memory limit exceeded.'
          : /cannot connect to the docker daemon|docker daemon|no such image|pull access denied/i.test(errOut)
            ? 'Runner unavailable: execution container could not start.'
            : exitCode ? 'Code crashed the isolated runner (blocked or invalid operation).' : 'Runner returned no result.';
        return finish({ error: hint });
      }
      finish({ results: parsed.results, logs: (parsed.logs || []).slice(0, 20) });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code, tests: tests.map((t) => ({ input: t.input })) }));
  });
}

// Reconciliation bound to this module's docker CLI runner, for server.js
// startup + periodic loop and for tests.
function reconcileCleanup(opts = {}) { return reconciler.reconcileOnce({ runDocker, ...opts }); }
function startCleanupReconciliation(opts = {}) { return reconciler.startReconciliationLoop({ runDocker, ...opts }); }

module.exports = {
  buildDockerArgs, executeInContainer, cleanupContainer, cleanupOrphanedContainers, dockerEnv,
  dockerAvailable, runDocker, getCleanupMetrics, recordCleanupFailure,
  reconcileCleanup, startCleanupReconciliation,
  listUnresolvedCleanup: reconciler.listUnresolved,
  DEFAULT_IMAGE, EXEC_NAME_PREFIX, EXEC_LABEL,
};
