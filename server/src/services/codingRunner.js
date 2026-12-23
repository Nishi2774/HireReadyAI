// Coding runner client.
// Production: RUNNER_URL + RUNNER_SECRET set -> execution happens in the
// dedicated runner service (runner/) inside its own hardened container on an
// internal-only network; that container is the security boundary. If the
// runner is configured but unreachable, runs fail cleanly — there is NO
// fallback to in-process/vm execution.
// Development (RUNNER_URL unset): disposable child process per run with
// empty env, Node permission model, heap cap, wall-clock SIGKILL, output
// caps. Strong, but not a multi-tenant boundary — do not use in production.
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const WORKER = path.join(__dirname, 'runnerWorker.js');
const TIMEOUT_MS = Number(process.env.CODING_RUNNER_TIMEOUT_MS || 4000);
const MAX_OUTPUT = 256 * 1024;
const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Node 22 LTS: --experimental-permission; Node >=23: --permission.
const permissionFlag = () => (Number(process.versions.node.split('.')[0]) >= 23 ? '--permission' : '--experimental-permission');
const runnerMode = () => (process.env.RUNNER_URL ? 'remote-runner' : 'local-child-process-dev');

function shapeResults(rawResults, tests, reveal, logs) {
  const results = tests.map((t, i) => {
    const r = rawResults[i] || { error: 'No result for this test.' };
    if (r.error) return reveal
      ? { passed: false, input: t.input, expected: t.expected, actual: null, error: r.error }
      : { passed: false, hidden: true, error: r.error };
    const passed = deepEqual(r.actual, t.expected);
    return reveal
      ? { passed, input: t.input, expected: t.expected, actual: r.actual, ...(passed ? {} : { error: 'Wrong answer' }) }
      : { passed, hidden: true, ...(passed ? {} : { error: 'Wrong answer on a hidden test' }) };
  });
  const passedCount = results.filter((r) => r.passed).length;
  const shaped = { results, passedCount, total: tests.length, score: tests.length ? Math.round((passedCount / tests.length) * 100) : 0 };
  if (logs?.length) shaped.logs = logs.slice(0, 20);
  return shaped;
}

async function runRemote(code, tests, reveal, failAll) {
  const base = String(process.env.RUNNER_URL).replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS + 3000);
  let res;
  try {
    res = await fetch(`${base}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-runner-secret': process.env.RUNNER_SECRET || '' },
      body: JSON.stringify({ code, tests: tests.map((t) => ({ input: t.input })) }),
      signal: controller.signal,
    });
  } catch {
    return failAll('Coding runner unavailable. Please retry shortly.');
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* handled below */ }
  if (!res.ok || !data || !Array.isArray(data.results)) {
    return failAll(res.status === 429 ? 'Coding runner busy. Please retry shortly.' : 'Coding runner unavailable. Please retry shortly.');
  }
  return shapeResults(data.results, tests, reveal, data.logs);
}

function runLocal(code, tests, reveal, failAll) {
  return new Promise((resolve) => {
    const args = ['--max-old-space-size=64', permissionFlag(), `--allow-fs-read=${WORKER}`, WORKER];
    let child;
    try {
      child = spawn(process.execPath, args, {
        cwd: os.tmpdir(), env: {}, stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      });
    } catch (err) { return resolve(failAll(`Runner unavailable: ${err.message}`)); }
    let out = ''; let errOut = ''; let settled = false;
    const finish = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const killTree = () => {
      try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
      catch { try { child.kill('SIGKILL'); } catch { /* dead */ } }
    };
    const timer = setTimeout(() => { killTree(); finish(failAll(`Time limit exceeded (${TIMEOUT_MS}ms).`)); }, TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; if (out.length > MAX_OUTPUT) { killTree(); finish(failAll('Output limit exceeded.')); } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => { if (errOut.length < 4000) errOut += c; });
    child.on('error', (err) => finish(failAll(`Runner error: ${err.message}`)));
    child.on('close', (exitCode) => {
      let parsed = null;
      try { parsed = JSON.parse(out); } catch { /* handled below */ }
      if (!parsed || !Array.isArray(parsed.results)) {
        const hint = /heap out of memory|allocation failed/i.test(errOut) ? 'Memory limit exceeded.'
          : exitCode ? 'Code crashed the isolated runner (blocked or invalid operation).' : 'Runner returned no result.';
        return finish(failAll(hint));
      }
      finish(shapeResults(parsed.results, tests, reveal, parsed.logs));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code, tests: tests.map((t) => ({ input: t.input })) }));
  });
}

function runTests(problem, code, tests, { reveal = true } = {}) {
  const failAll = (error) => shapeResults(tests.map(() => ({ error })), tests, reveal);
  if (typeof code !== 'string' || !code.trim()) return Promise.resolve(failAll('No code provided.'));
  if (code.length > 20000) return Promise.resolve(failAll('Code is too long (max 20000 characters).'));
  if (process.env.RUNNER_URL) return runRemote(code, tests, reveal, failAll);
  return runLocal(code, tests, reveal, failAll);
}

module.exports = { runTests, TIMEOUT_MS, permissionFlag, runnerMode };
