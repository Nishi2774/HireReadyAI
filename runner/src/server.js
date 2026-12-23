// Dedicated isolated code-runner CONTROL service. The API calls POST /run
// over a private/internal network only; this service must never be exposed
// publicly. Untrusted code never executes in this process's network
// namespace in production mode:
//   RUNNER_EXECUTION=docker  -> each run is a fresh ephemeral container
//     with --network none (dockerExec.js): no interface, so it cannot
//     reach the API peer on runner-net, this service, DBs, or internet.
//   RUNNER_EXECUTION=process -> dev-only disposable child process with
//     empty env + Node permission model. NOT a hardened boundary.
const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { executeInContainer, cleanupOrphanedContainers, dockerAvailable, getCleanupMetrics, reconcileCleanup, startCleanupReconciliation } = require('./dockerExec');
const EXECUTION_MODE = (process.env.RUNNER_EXECUTION || 'process').toLowerCase();

const PORT = Number(process.env.PORT || 5050);
const SECRET = process.env.RUNNER_SECRET || '';
const TIMEOUT_MS = Number(process.env.CODING_RUNNER_TIMEOUT_MS || 4000);
const MAX_BODY = 256 * 1024;
const MAX_OUTPUT = 256 * 1024;
const MAX_CONCURRENT = Number(process.env.RUNNER_MAX_CONCURRENT || 4);
// Per-worker V8 heap cap (48MB). In the 256MB container, compose sets
// RUNNER_MAX_CONCURRENT=2 so two workers + runner fit with headroom;
// bursts queue instead of OOMing. Larger hosts may raise concurrency.
const WORKER_HEAP_MB = Number(process.env.RUNNER_WORKER_HEAP_MB || 48);
// Jobs beyond MAX_CONCURRENT queue (bounded) instead of being rejected, so
// a burst of submissions completes within the container memory limit by
// running fewer workers at once. Queue wait is capped; overflow -> 429.
const MAX_QUEUE = Number(process.env.RUNNER_MAX_QUEUE || 16);
const QUEUE_TIMEOUT_MS = Number(process.env.RUNNER_QUEUE_TIMEOUT_MS || 15000);
const waiters = [];
function acquireSlot() {
  const enqueuedAt = Date.now();
  if (active < MAX_CONCURRENT) { active += 1; return Promise.resolve(0); }
  if (waiters.length >= MAX_QUEUE) return Promise.resolve(-1);
  return new Promise((resolve) => {
    const waiter = { resolve, timer: null, enqueuedAt };
    waiter.timer = setTimeout(() => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
      resolve(-1);
    }, QUEUE_TIMEOUT_MS);
    waiters.push(waiter);
  });
}
function releaseSlot() {
  const next = waiters.shift();
  if (next) { clearTimeout(next.timer); next.resolve(Date.now() - next.enqueuedAt); } // slot transfers
  else active -= 1;
}
const WORKER = path.join(__dirname, 'worker.js');
let active = 0;

function permissionFlag() {
  const major = Number(process.versions.node.split('.')[0]);
  return major >= 23 ? '--permission' : '--experimental-permission';
}
function secretOk(req) {
  if (!SECRET) return false;
  const given = String(req.headers['x-runner-secret'] || '');
  const a = Buffer.from(given); const b = Buffer.from(SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function execute(code, tests) {
  return new Promise((resolve) => {
    const args = [`--max-old-space-size=${WORKER_HEAP_MB}`, '--max-semi-space-size=4', permissionFlag(), `--allow-fs-read=${WORKER}`, WORKER];
    let child;
    try {
      child = spawn(process.execPath, args, {
        cwd: os.tmpdir(), env: {}, stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      });
    } catch (err) { return resolve({ error: `Runner unavailable: ${err.message}` }); }
    let out = ''; let errOut = ''; let settled = false;
    const finish = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const killTree = () => {
      try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
      catch { try { child.kill('SIGKILL'); } catch { /* dead */ } }
    };
    const timer = setTimeout(() => { killTree(); finish({ error: `Time limit exceeded (${TIMEOUT_MS}ms).` }); }, TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; if (out.length > MAX_OUTPUT) { killTree(); finish({ error: 'Output limit exceeded.' }); } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => { if (errOut.length < 4000) errOut += c; });
    child.on('error', (err) => finish({ error: `Runner error: ${err.message}` }));
    child.on('close', (exitCode) => {
      let parsed = null;
      try { parsed = JSON.parse(out); } catch { /* below */ }
      if (!parsed || !Array.isArray(parsed.results)) {
        const hint = /heap out of memory|allocation failed/i.test(errOut) ? 'Memory limit exceeded.'
          : exitCode ? 'Code crashed the isolated runner (blocked or invalid operation).' : 'Runner returned no result.';
        return finish({ error: hint });
      }
      finish({ results: parsed.results, logs: (parsed.logs || []).slice(0, 20) });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code, tests: tests.map((t) => ({ input: t.input })) }));
  });
}

let dockerHealthCache = { at: 0, ok: null };
async function dockerHealthy() {
  if (EXECUTION_MODE !== 'docker') return null;
  if (Date.now() - dockerHealthCache.at < 5000 && dockerHealthCache.ok !== null) return dockerHealthCache.ok;
  const ok = await dockerAvailable().catch(() => false);
  dockerHealthCache = { at: Date.now(), ok };
  return ok;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    const docker = await dockerHealthy();
    const cleanup = getCleanupMetrics();
    // In docker mode a dead daemon means runs cannot execute: report
    // unhealthy (503) so API readiness fails instead of accepting runs.
    // Unresolved container cleanup is an operational incident: status
    // 'degraded' (still 200 — runs can execute — but monitors/alerts
    // must treat cleanup.incident as actionable).
    const ok = docker !== false;
    const status = !ok ? 'unhealthy' : cleanup.incident ? 'degraded' : 'ok';
    return send(res, ok ? 200 : 503, { success: ok, status, service: 'hireready-runner', active, queued: waiters.length, maxConcurrent: MAX_CONCURRENT, workerHeapMb: WORKER_HEAP_MB, executionMode: EXECUTION_MODE, cleanup, docker: docker === null ? 'not-used' : docker ? 'ok' : 'unavailable', node: process.versions.node });
  }
  if (req.method !== 'POST' || req.url !== '/run') return send(res, 404, { success: false, message: 'Not found.' });
  if (!SECRET) return send(res, 503, { success: false, message: 'RUNNER_SECRET is not configured on the runner.' });
  if (!secretOk(req)) return send(res, 401, { success: false, message: 'Invalid runner secret.' });
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { raw += c; if (raw.length > MAX_BODY) req.destroy(); });
  req.on('end', async () => {
    let payload;
    try { payload = JSON.parse(raw); } catch { return send(res, 400, { success: false, message: 'Invalid JSON.' }); }
    const { code, tests } = payload || {};
    if (typeof code !== 'string' || !code.trim() || code.length > 20000) {
      return send(res, 400, { success: false, message: 'code is required (max 20000 characters).' });
    }
    if (!Array.isArray(tests) || !tests.length || tests.length > 50) {
      return send(res, 400, { success: false, message: 'tests must be a non-empty array (max 50).' });
    }
    const queueWaitMs = await acquireSlot();
    if (queueWaitMs < 0) return send(res, 429, { success: false, message: 'Runner busy. Retry shortly.' });
    const startedAt = Date.now();
    try {
      // Docker mode failing (daemon/image) is a clean error, never a
      // silent fallback to child-process execution.
      const outcome = EXECUTION_MODE === 'docker'
        ? await executeInContainer(code, tests, { timeoutMs: TIMEOUT_MS, maxOutput: MAX_OUTPUT })
        : await execute(code, tests);
      const timing = { queueWaitMs, executionMs: Date.now() - startedAt, executionMode: EXECUTION_MODE };
      if (outcome.error) return send(res, 200, { success: true, error: outcome.error, results: tests.map(() => ({ error: outcome.error })), ...timing });
      return send(res, 200, { success: true, results: outcome.results, logs: outcome.logs, ...timing });
    } finally { releaseSlot(); }
  });
});

if (require.main === module) {
  server.listen(PORT, async () => {
    console.log(JSON.stringify({ level: 'info', msg: 'runner listening', port: PORT, executionMode: EXECUTION_MODE, node: process.versions.node }));
    if (EXECUTION_MODE !== 'docker' && process.env.NODE_ENV === 'production') {
      // Deliberately loud: process mode in production is the limited
      // deployment path (e.g. the Render blueprint, which has no Docker
      // socket). It is NOT the isolated per-run-container architecture;
      // public multi-user production requires RUNNER_EXECUTION=docker on
      // a dedicated/rootless Docker host (see README/AUDIT).
      console.log(JSON.stringify({ level: 'warn', msg: 'RUNNER IN PROCESS EXECUTION MODE WITH NODE_ENV=production: limited deployment, NOT isolated per-run Docker execution; use a dedicated/rootless Docker host with RUNNER_EXECUTION=docker for public multi-user production', executionMode: EXECUTION_MODE }));
    }
    if (EXECUTION_MODE === 'docker') {
      // Remove execution containers orphaned by a previous control
      // process (crash/kill mid-run) before they accumulate.
      const swept = await cleanupOrphanedContainers().catch((err) => ({ found: 0, removed: 0, error: err.message }));
      console.log(JSON.stringify({ level: swept.error ? 'warn' : 'info', msg: 'orphan execution-container sweep', ...swept }));
      // Persistent cleanup reconciliation: retry unresolved containers
      // recorded by a previous process, then keep retrying periodically
      // until removal is confirmed / non-existence verified.
      const reconciled = await reconcileCleanup().catch((err) => ({ error: err.message }));
      console.log(JSON.stringify({ level: reconciled.error || reconciled.stillUnresolved ? 'warn' : 'info', msg: 'cleanup reconciliation (startup)', ...reconciled }));
      startCleanupReconciliation();
    }
  });
}
module.exports = { server, execute, permissionFlag, MAX_CONCURRENT, WORKER_HEAP_MB, EXECUTION_MODE, dockerHealthy };
