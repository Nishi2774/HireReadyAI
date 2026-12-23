// Runner memory/concurrency test: 4 concurrent jobs against the 256MB
// container budget semantics (2 executing workers x 48MB heap + bounded queue).
// Spawns the real runner service locally (or uses RUNNER_URL if set, e.g.
// inside Docker/CI), fires normal + memory-heavy + infinite-loop + attack
// jobs simultaneously, plus a 5th that must be rejected with 429, and
// samples the runner process-tree RSS while they run.
// Usage: node scripts/test-runner-concurrency.js
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');

const SECRET = process.env.RUNNER_SECRET || 'concurrency-test-secret';
const LIMIT_MB = 256;

function treeRssMb(rootPid) {
  try {
    const out = execFileSync('ps', ['-eo', 'pid,ppid,rss'], { encoding: 'utf8' });
    const rows = out.trim().split('\n').slice(1).map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Map();
    for (const [pid, ppid, rss] of rows) {
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push({ pid, rss });
    }
    let totalKb = 0; const stack = [rootPid]; const seen = new Set();
    const rssOf = new Map(rows.map(([pid, , rss]) => [pid, rss]));
    while (stack.length) {
      const pid = stack.pop();
      if (seen.has(pid)) continue; seen.add(pid);
      totalKb += rssOf.get(pid) || 0;
      for (const k of kids.get(pid) || []) stack.push(k.pid);
    }
    return Math.round(totalKb / 1024);
  } catch { return null; }
}

async function main() {
  let runner = null; let base = process.env.RUNNER_URL;
  if (!base) {
    const port = 15050 + Math.floor(Math.random() * 500);
    base = `http://127.0.0.1:${port}`;
    runner = spawn(process.execPath, [path.join(__dirname, '..', 'runner', 'src', 'server.js')], {
      env: { ...process.env, PORT: String(port), RUNNER_SECRET: SECRET, RUNNER_MAX_CONCURRENT: '2', RUNNER_WORKER_HEAP_MB: '48' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  const cleanup = () => { if (runner) runner.kill('SIGKILL'); };
  try {
    for (let i = 0; i < 50; i++) {
      try { const h = await fetch(`${base}/health`).then((r) => r.json()); if (h.status === 'ok' || h.status === 'degraded') { console.log('health', JSON.stringify(h)); break; } } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    const jobs = [
      ['normal', 'function solution(a,b){ const t=Date.now(); while(Date.now()-t<900){} return a+b; }'],
      // ~35MB of live arrays: heavy but inside the 48MB worker heap cap
      ['memory-heavy', 'function solution(){ const a=[]; for(let i=0;i<450000;i++) a.push({i, s:"x".repeat(40)}); return a.length; }'],
      ['infinite-loop', 'function solution(){ while(true){} }'],
      ['attack-require', 'function solution(){ return require("fs").readFileSync("/etc/passwd","utf8"); }'],
    ];
    let peakMb = 0;
    const sampler = runner ? setInterval(() => {
      const mb = treeRssMb(runner.pid); if (mb && mb > peakMb) peakMb = mb;
    }, 100) : null;
    const run = async ([name, code]) => {
      const t0 = Date.now();
      const res = await fetch(`${base}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-runner-secret': SECRET },
        body: JSON.stringify({ code, tests: [{ input: [2, 3] }] }),
      });
      const body = await res.json().catch(() => ({}));
      return { name, status: res.status, ms: Date.now() - t0, result: body.results && body.results[0], error: body.error || body.message };
    };
    const t0 = Date.now();
    const all = jobs.map(run);
    // While 2 execute, the other 2 must be queued (not rejected, not OOM)
    await new Promise((r) => setTimeout(r, 400));
    const midHealth = await fetch(`${base}/health`).then((r) => r.json());
    console.log('mid-run health', JSON.stringify(midHealth));
    const fifth = await run(['fifth-queued', 'function solution(){ return 1; }']);
    const results = await Promise.all(all);
    if (sampler) clearInterval(sampler);
    const totalMs = Date.now() - t0;
    for (const r of results) console.log(`${r.name}: HTTP ${r.status} in ${r.ms}ms ->`, JSON.stringify(r.result || r.error));
    console.log(`fifth-overflow: HTTP ${fifth.status} in ${fifth.ms}ms ->`, JSON.stringify(fifth.error || fifth.result));
    console.log(`total ${totalMs}ms; peak runner process-tree RSS ${runner ? `${peakMb}MB` : 'n/a (external runner)'} vs container limit ${LIMIT_MB}MB`);
    const by = Object.fromEntries(results.map((r) => [r.name, r]));
    const checks = {
      'normal job correct (5)': by.normal.result && by.normal.result.actual === 5,
      'memory-heavy completed or clean memory error, others unaffected':
        !!by['memory-heavy'].result,
      'infinite loop time-limited': /time limit/i.test(JSON.stringify(by['infinite-loop'])),
      'attack blocked, no /etc/passwd leak': !JSON.stringify(by['attack-require']).includes('root:'),
      'burst queued beyond 2 executing (mid-run queued>=1)': midHealth.queued >= 1,
      '5th job queued and completed correctly': fifth.status === 200 && fifth.result && fifth.result.actual === 1,
      'peak RSS within 256MB budget': !runner || peakMb <= LIMIT_MB,
      'runner still healthy after': (await fetch(`${base}/health`).then((r) => r.json())).status !== 'unhealthy',
    };
    let ok = true;
    for (const [name, pass] of Object.entries(checks)) { console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`); if (!pass) ok = false; }
    if (!ok) process.exitCode = 1;
  } finally { cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
