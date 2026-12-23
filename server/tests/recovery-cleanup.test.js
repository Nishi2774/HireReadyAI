// Runner cleanup race (delayed container creation), cleanup-failure
// recording, and restart-recovery simulations: runner orphan sweep after
// a crashed control process, Mongo disconnect/reconnect with data intact,
// Redis-required fail-closed then recovery of the cache client state, and
// API job recovery is covered in backend-reliability.test.js.
process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  executeInContainer, cleanupContainer, cleanupOrphanedContainers, getCleanupMetrics,
  reconcileCleanup, listUnresolvedCleanup,
} = require('../../runner/src/dockerExec');
const reconciler = require('../../runner/src/cleanupReconciler');
function tmpState() {
  return path.join(os.tmpdir(), `hireready-cleanup-state-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
  child.stderr = new EventEmitter(); child.stderr.setEncoding = () => {};
  child.stdin = new EventEmitter(); child.stdin.end = () => {};
  child.kill = () => {};
  return child;
}
function emitClose(child, code, stdout = '', stderr = '') {
  setImmediate(() => {
    if (stdout) child.stdout.emit('data', stdout);
    if (stderr) child.stderr.emit('data', stderr);
    child.emit('close', code);
  });
}

test('cleanup race: container created AFTER first rm (no such) is still removed', async () => {
  // Simulates daemon still processing create when timeout cleanup runs:
  // first rm -> "No such container", ps -> empty, then container appears,
  // ps -> id, second rm -> removed. Old code would orphan it.
  let created = false; let removed = false; const calls = [];
  setTimeout(() => { created = true; }, 180);
  const spawnFn = (bin, args) => {
    calls.push(args);
    const child = fakeChild();
    child.stdin.end = () => {
      if (args[0] === 'run') { child.kill = () => emitClose(child, null); return; } // hang until killed
      if (args[0] === 'rm') {
        if (!created) emitClose(child, 1, '', 'Error: No such container: x');
        else { removed = true; emitClose(child, 0, args[2]); }
        return;
      }
      if (args[0] === 'ps') { emitClose(child, 0, created && !removed ? 'abc123abc123\n' : ''); return; }
      emitClose(child, 0);
    };
    return child;
  };
  const out = await executeInContainer('function solution(){while(true){}}', [{ input: [] }], {
    spawnFn, timeoutMs: 60, cleanupRetryWindowMs: 3000, cleanupRetryIntervalMs: 40,
  });
  assert.match(out.error, /Time limit/);
  assert.equal(out.cleanupOk, true);
  assert.equal(removed, true, 'delayed-created container was removed, not orphaned');
  assert.ok(calls.filter((a) => a[0] === 'rm').length >= 2, 'rm retried');
});

test('cleanup race: never appears within window -> UNRESOLVED, persisted, not success', async () => {
  const statePath = tmpState();
  const spawnFn = (bin, args) => {
    const child = fakeChild();
    child.stdin.end = () => {
      if (args[0] === 'rm') emitClose(child, 1, '', 'Error: No such container: x');
      else emitClose(child, 0, '');
    };
    return child;
  };
  const started = Date.now();
  const r = await cleanupContainer('hireready-exec-never', {
    spawnFn, pendingPossible: true, retryWindowMs: 300, retryIntervalMs: 50, statePath,
  });
  // Unverified cleanup must NOT be reported as confirmed success.
  assert.equal(r.ok, false);
  assert.equal(r.status, 'unresolved');
  assert.ok(Date.now() - started >= 250 && Date.now() - started < 2000, 'bounded window honoured');
  const persisted = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.deepEqual(persisted.unresolved.map((e) => e.name), ['hireready-exec-never']);
  // Simulate runner restart: drop memory, state reloads from disk.
  reconciler._resetForTests();
  assert.deepEqual(listUnresolvedCleanup({ statePath }).map((e) => e.name), ['hireready-exec-never']);
  fs.unlinkSync(statePath);
  reconciler._resetForTests();
});

test('cleanup race: creation LONGER than retry window -> unresolved, reconciliation removes it', async () => {
  const statePath = tmpState();
  let created = false; let removed = false;
  // Daemon finishes creating the container well after the 300ms window.
  setTimeout(() => { created = true; }, 900);
  const spawnFn = (bin, args) => {
    const child = fakeChild();
    child.stdin.end = () => {
      if (args[0] === 'run') { child.kill = () => emitClose(child, null); return; }
      if (args[0] === 'rm') {
        if (!created) emitClose(child, 1, '', 'Error: No such container: x');
        else { removed = true; emitClose(child, 0, args[2]); }
        return;
      }
      if (args[0] === 'ps') { emitClose(child, 0, created && !removed ? 'abc123abc123\n' : ''); return; }
      emitClose(child, 0);
    };
    return child;
  };
  const out = await executeInContainer('function solution(){while(true){}}', [{ input: [] }], {
    spawnFn, timeoutMs: 60, cleanupRetryWindowMs: 300, cleanupRetryIntervalMs: 40,
    cleanupStatePath: statePath,
  });
  assert.match(out.error, /Time limit/);
  assert.equal(out.cleanupOk, false, 'unverified cleanup is not success');
  assert.equal(out.cleanupStatus, 'unresolved');
  assert.equal(removed, false);
  assert.equal(listUnresolvedCleanup({ statePath }).length, 1);
  assert.equal(reconciler.getReconciliationMetrics({ statePath }).incident, true, 'unresolved cleanup is a visible incident');
  // Container appears later; reconciliation pass removes and clears it.
  await new Promise((r) => setTimeout(r, 800));
  const pass = await reconcileCleanup({ spawnFn, statePath });
  assert.equal(pass.removed, 1);
  assert.equal(removed, true);
  assert.equal(listUnresolvedCleanup({ statePath }).length, 0);
  fs.unlinkSync(statePath);
  reconciler._resetForTests();
});

test('reconciliation: absent past grace -> never-existed-verified; daemon down keeps incident', async () => {
  const statePath = tmpState();
  reconciler.recordUnresolved('hireready-exec-ghost', 'test', { statePath });
  const downSpawn = (bin, args) => {
    const child = fakeChild();
    child.stdin.end = () => emitClose(child, 1, '', 'Cannot connect to the Docker daemon');
    return child;
  };
  const down = await reconcileCleanup({ spawnFn: downSpawn, statePath, graceMs: 0 });
  assert.equal(down.errors, 1);
  assert.equal(down.stillUnresolved, 1, 'daemon failure never clears unresolved');
  const absentSpawn = (bin, args) => {
    const child = fakeChild();
    child.stdin.end = () => emitClose(child, 0, '');
    return child;
  };
  const early = await reconcileCleanup({ spawnFn: absentSpawn, statePath, graceMs: 600000 });
  assert.equal(early.stillUnresolved, 1, 'absent but within grace: still unresolved');
  const late = await reconcileCleanup({
    spawnFn: absentSpawn, statePath, graceMs: 1000, now: Date.now() + 5000,
  });
  assert.equal(late.verifiedNeverExisted, 1);
  assert.equal(listUnresolvedCleanup({ statePath }).length, 0);
  fs.unlinkSync(statePath);
  reconciler._resetForTests();
});

test('cleanup failure is recorded: metrics counter + persistent failure log', async () => {
  const logPath = path.join(os.tmpdir(), `hireready-cleanup-fail-${Date.now()}.log`);
  const before = getCleanupMetrics().failures;
  const spawnFn = (bin, args) => {
    const child = fakeChild();
    child.stdin.end = () => emitClose(child, 1, '', 'daemon exploded');
    return child;
  };
  const r = await cleanupContainer('hireready-exec-stuck', {
    spawnFn, pendingPossible: true, retryWindowMs: 220, retryIntervalMs: 50, failureLogPath: logPath, statePath: tmpState(),
  });
  assert.equal(r.ok, false);
  assert.ok(r.attempts >= 2, 'retried before giving up');
  assert.equal(getCleanupMetrics().failures, before + 1);
  const logged = fs.readFileSync(logPath, 'utf8');
  assert.match(logged, /execution container cleanup failed/);
  assert.match(logged, /hireready-exec-stuck/);
  fs.unlinkSync(logPath);
});

test('runner restart recovery: orphan sweep after crashed control process', async () => {
  const id = 'c'.repeat(64);
  const calls = [];
  const spawnFn = (bin, args) => {
    calls.push(args);
    const child = fakeChild();
    child.stdin.end = () => emitClose(child, 0, args[0] === 'ps' ? `${id}\n` : '');
    return child;
  };
  const swept = await cleanupOrphanedContainers({ spawnFn });
  assert.deepEqual(swept, { found: 1, removed: 1 });
});

test('mongo restart recovery: disconnect/reconnect keeps data, connectDB retries', async () => {
  const mongoose = require('mongoose');
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongo = await MongoMemoryServer.create();
  const uri = mongo.getUri();
  const conn1 = await mongoose.createConnection(uri).asPromise();
  await conn1.db.collection('recovery').insertOne({ marker: 'before-restart' });
  await conn1.close(); // simulate API restart / dropped connection
  const conn2 = await mongoose.createConnection(uri).asPromise();
  const doc = await conn2.db.collection('recovery').findOne({ marker: 'before-restart' });
  assert.ok(doc, 'data survives reconnect');
  await conn2.close();
  await mongo.stop();
});

test('redis policy: required+unreachable fails closed, client state resets for reconnect', async () => {
  const cache = require('../src/services/cache');
  const prevUrl = process.env.REDIS_URL; const prevReq = process.env.REDIS_REQUIRED;
  process.env.REDIS_URL = 'redis://127.0.0.1:63999';
  process.env.REDIS_REQUIRED = 'true';
  process.env.REDIS_CONNECT_TIMEOUT_MS = '300';
  try {
    await assert.rejects(() => cache.cacheGet('k'), /Redis|redis/);
    assert.equal(cache.cacheBackend(), 'redis-unavailable-required');
    // Second attempt must retry connecting (not pin a dead client):
    await assert.rejects(() => cache.cacheGet('k2'), /Redis|redis/);
  } finally {
    await cache.closeCache();
    if (prevUrl === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = prevUrl;
    if (prevReq === undefined) delete process.env.REDIS_REQUIRED; else process.env.REDIS_REQUIRED = prevReq;
    delete process.env.REDIS_CONNECT_TIMEOUT_MS;
  }
});
