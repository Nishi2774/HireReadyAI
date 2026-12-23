// Persistent cleanup reconciliation for execution containers.
//
// The bounded in-request cleanup (dockerExec.cleanupContainer) cannot
// prove removal when the Docker daemon takes longer than the retry
// window to finish a create request, or is down. Those containers are
// recorded here as UNRESOLVED (never reported as cleaned) in a state
// file that survives runner process restarts, and a periodic loop keeps
// retrying removal until the daemon confirms the container is gone —
// or, after a long grace period with the daemon responsive and the
// container consistently absent, verifies it never existed.
//
// This reduces, but does not eliminate, orphan risk: if the daemon is
// down indefinitely, the state volume is lost, or creation completes
// after the grace period, a container can still be left behind. The
// startup orphan sweep (label+prefix) remains as an independent
// backstop. Unresolved entries are operational incidents: structured
// error logs on record/each failed pass, and the runner /health
// endpoint reports degraded status with the unresolved count.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const DEFAULT_STATE_PATH = path.join(os.tmpdir(), 'hireready-cleanup-state.json');
// How long an absent container must stay absent (daemon responsive)
// before we conclude the create never landed. Deliberately far beyond
// the in-request retry window.
const DEFAULT_GRACE_MS = 10 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 30 * 1000;

function statePath(opts = {}) {
  return opts.statePath || process.env.RUNNER_CLEANUP_STATE_PATH || DEFAULT_STATE_PATH;
}

let entries = null; // Map name -> entry, lazily loaded from disk
let loadedFrom = null;
let persistError = null;
const metrics = { recorded: 0, reconciledRemoved: 0, verifiedNeverExisted: 0, reconcilePasses: 0, reconcileFailures: 0 };

function logIncident(msg, fields = {}) {
  try { console.error(JSON.stringify({ level: 'error', msg, ...fields, at: new Date().toISOString() })); } catch { /* ignore */ }
}

function load(opts = {}) {
  const p = statePath(opts);
  if (entries && loadedFrom === p) return entries;
  entries = new Map(); loadedFrom = p;
  try {
    const raw = fs.readFileSync(p, 'utf8');
    const parsed = JSON.parse(raw);
    for (const e of parsed.unresolved || []) {
      if (e && typeof e.name === 'string') entries.set(e.name, e);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      persistError = `cleanup state unreadable: ${err.message}`;
      logIncident('cleanup reconciliation state unreadable', { statePath: p, detail: err.message });
    }
  }
  return entries;
}

function persist(opts = {}) {
  const p = statePath(opts);
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ unresolved: [...entries.values()] }, null, 2));
    fs.renameSync(tmp, p); // atomic replace
    persistError = null;
    return true;
  } catch (err) {
    persistError = `cleanup state not persisted: ${err.message}`;
    logIncident('cleanup reconciliation state could not be persisted', { statePath: p, detail: err.message });
    return false;
  }
}

// Record a container whose cleanup could not be confirmed. Returns the
// entry. Recording is idempotent per name (attempts accumulate).
function recordUnresolved(name, detail, opts = {}) {
  load(opts);
  const now = new Date().toISOString();
  const existing = entries.get(name);
  const entry = existing || { name, firstSeenAt: now, attempts: 0, status: 'unresolved' };
  entry.attempts += 1;
  entry.lastAttemptAt = now;
  entry.lastError = String(detail || '').slice(0, 300);
  entries.set(name, entry);
  metrics.recorded += 1;
  const persisted = persist(opts);
  logIncident('execution container cleanup unresolved — reconciliation pending', {
    ref: name, detail: entry.lastError, attempts: entry.attempts, persisted, unresolved: entries.size,
  });
  return entry;
}

function listUnresolved(opts = {}) { load(opts); return [...entries.values()]; }

function getReconciliationMetrics(opts = {}) {
  load(opts);
  return {
    ...metrics,
    unresolved: entries.size,
    unresolvedNames: [...entries.keys()],
    statePath: statePath(opts),
    persistError,
    incident: entries.size > 0 || Boolean(persistError),
  };
}

// One reconciliation pass. runDocker is injected from dockerExec to
// avoid a circular require. For each unresolved name:
//   present  -> docker rm -f; success = confirmed-removed, drop entry
//   absent   -> daemon responsive; if entry older than grace, conclude
//               never-existed-verified and drop; else keep waiting
//   daemon error -> keep entry, count failure, log incident
async function reconcileOnce({ runDocker, graceMs, now = Date.now(), ...opts } = {}) {
  if (typeof runDocker !== 'function') throw new Error('reconcileOnce requires runDocker');
  load(opts);
  metrics.reconcilePasses += 1;
  const grace = graceMs ?? Number(process.env.RUNNER_CLEANUP_GRACE_MS || DEFAULT_GRACE_MS);
  const result = { checked: 0, removed: 0, verifiedNeverExisted: 0, stillUnresolved: 0, errors: 0 };
  for (const entry of [...entries.values()]) {
    result.checked += 1;
    const ps = await runDocker(['ps', '-aq', '--filter', `name=^/${entry.name}$`], opts);
    if (!ps.ok) {
      result.errors += 1; metrics.reconcileFailures += 1;
      entry.attempts += 1; entry.lastAttemptAt = new Date(now).toISOString();
      entry.lastError = (ps.stderr || 'docker ps failed').slice(0, 300);
      logIncident('cleanup reconciliation pass failed (daemon unreachable?)', { ref: entry.name, detail: entry.lastError });
      continue;
    }
    if ((ps.stdout || '').trim()) {
      const rm = await runDocker(['rm', '-f', entry.name], opts);
      if (rm.ok || /no such container/i.test(rm.stderr || '')) {
        entries.delete(entry.name);
        metrics.reconciledRemoved += 1; result.removed += 1;
        console.log(JSON.stringify({ level: 'info', msg: 'unresolved execution container removed by reconciliation', ref: entry.name, attempts: entry.attempts }));
      } else {
        result.errors += 1; metrics.reconcileFailures += 1;
        entry.attempts += 1; entry.lastAttemptAt = new Date(now).toISOString();
        entry.lastError = (rm.stderr || 'docker rm failed').slice(0, 300);
        logIncident('cleanup reconciliation removal failed', { ref: entry.name, detail: entry.lastError });
      }
      continue;
    }
    // Absent and daemon responsive.
    if (now - Date.parse(entry.firstSeenAt) >= grace) {
      entries.delete(entry.name);
      metrics.verifiedNeverExisted += 1; result.verifiedNeverExisted += 1;
      console.log(JSON.stringify({ level: 'info', msg: 'unresolved execution container verified never existed after grace period', ref: entry.name }));
    }
  }
  result.stillUnresolved = entries.size;
  if (result.checked) persist(opts);
  return result;
}

let timer = null;
function startReconciliationLoop({ runDocker, intervalMs, ...opts } = {}) {
  if (timer) return timer;
  const every = intervalMs ?? Number(process.env.RUNNER_CLEANUP_RECONCILE_MS || DEFAULT_INTERVAL_MS);
  const tick = () => { reconcileOnce({ runDocker, ...opts }).catch((err) => logIncident('cleanup reconciliation loop error', { detail: err.message })); };
  timer = setInterval(tick, every);
  if (timer.unref) timer.unref();
  return timer;
}
function stopReconciliationLoop() { if (timer) { clearInterval(timer); timer = null; } }

// Test helper: drop in-memory state so the next load re-reads disk
// (simulates a runner process restart).
function _resetForTests() { entries = null; loadedFrom = null; persistError = null; stopReconciliationLoop(); }

module.exports = {
  recordUnresolved, listUnresolved, reconcileOnce, startReconciliationLoop,
  stopReconciliationLoop, getReconciliationMetrics, DEFAULT_STATE_PATH,
  DEFAULT_GRACE_MS, _resetForTests,
};
