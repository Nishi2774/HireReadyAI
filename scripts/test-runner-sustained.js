// Sustained-load runner test: N jobs submitted over time against the
// 256MB-budget configuration (2 executing workers + bounded queue).
// Reports queue-wait and latency p50/p95, failures, and peak runner
// process-tree RSS. Spawns the real runner locally, or uses RUNNER_URL.
// Usage: node scripts/test-runner-sustained.js [jobs=20] [intervalMs=50]
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');

const SECRET = process.env.RUNNER_SECRET || 'sustained-test-secret';
const JOBS = Number(process.argv[2] || 20);
const INTERVAL_MS = Number(process.argv[3] || 50);
const LIMIT_MB = 256;

function treeRssMb(rootPid) {
  try {
    const out = execFileSync('ps', ['-eo', 'pid,ppid,rss'], { encoding: 'utf8' });
    const rows = out.trim().split('\n').slice(1).map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Map(); const rssOf = new Map();
    for (const [pid, ppid, rss] of rows) {
      rssOf.set(pid, rss);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(pid);
    }
    let totalKb = 0; const stack = [rootPid]; const seen = new Set();
    while (stack.length) {
      const pid = stack.pop();
      if (seen.has(pid)) continue; seen.add(pid);
      totalKb += rssOf.get(pid) || 0;
      for (const k of kids.get(pid) || []) stack.push(k);
    }
    return Math.round(totalKb / 1024);
  } catch { return null; }
}
const pct = (arr, p) => (arr.length ? [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))] : null);

async function main() {
  let runner = null; let base = process.env.RUNNER_URL;
  if (!base) {
    const port = 15550 + Math.floor(Math.random() * 500);
    base = `http://127.0.0.1:${port}`;
    runner = spawn(process.execPath, [path.join(__dirname, '..', 'runner', 'src', 'server.js')], {
      env: { ...process.env, PORT: String(port), RUNNER_SECRET: SECRET, RUNNER_MAX_CONCURRENT: '2', RUNNER_WORKER_HEAP_MB: '48' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  try {
    for (let i = 0; i < 50; i++) {
      try { const h = await fetch(`${base}/health`).then((r) => r.json()); if (h.status === 'ok') break; } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    let peakMb = 0;
    const sampler = runner ? setInterval(() => {
      const mb = treeRssMb(runner.pid); if (mb && mb > peakMb) peakMb = mb;
    }, 100) : null;

    const codes = [
      'function solution(a,b){ return a+b; }',
      'function solution(a,b){ const t=Date.now(); while(Date.now()-t<400){} return a*b; }',
      'function solution(){ const a=[]; for(let i=0;i<200000;i++) a.push(i*i); return a.length; }',
      'function solution(){ return require("fs").readFileSync("/etc/passwd","utf8"); }',
    ];
    const started = Date.now();
    const pending = [];
    for (let i = 0; i < JOBS; i++) {
      const code = codes[i % codes.length];
      pending.push((async () => {
        const t0 = Date.now();
        const r = await fetch(`${base}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-runner-secret': SECRET },
          body: JSON.stringify({ code, tests: [{ input: [6, 7] }] }),
        });
        const body = await r.json().catch(() => ({}));
        return { status: r.status, latencyMs: Date.now() - t0, queueWaitMs: body.queueWaitMs ?? null, ok: r.status === 200 && Array.isArray(body.results) };
      })());
      await new Promise((r) => setTimeout(r, INTERVAL_MS));
    }
    const results = await Promise.all(pending);
    if (sampler) clearInterval(sampler);
    const waits = results.map((r) => r.queueWaitMs).filter((v) => v !== null);
    const latencies = results.map((r) => r.latencyMs);
    const failures = results.filter((r) => !r.ok).length;
    const report = {
      jobs: JOBS, intervalMs: INTERVAL_MS, wallMs: Date.now() - started,
      failures, queueWaitP50Ms: pct(waits, 50), queueWaitP95Ms: pct(waits, 95),
      latencyP50Ms: pct(latencies, 50), latencyP95Ms: pct(latencies, 95),
      peakRunnerTreeRssMb: runner ? peakMb : null, memoryBudgetMb: LIMIT_MB,
    };
    console.log('sustained-load report', JSON.stringify(report));
    const health = await fetch(`${base}/health`).then((r) => r.json());
    console.log('health after load', JSON.stringify(health));
    if (failures) throw new Error(`${failures}/${JOBS} sustained jobs failed`);
    if (runner && peakMb > LIMIT_MB) throw new Error(`peak RSS ${peakMb}MB exceeded ${LIMIT_MB}MB budget`);
    console.log('Runner sustained-load test passed');
  } finally { if (runner) runner.kill('SIGKILL'); }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
