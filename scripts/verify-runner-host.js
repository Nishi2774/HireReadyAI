// Runner-host isolation verification (issue: Docker socket = root-
// equivalent). Run on the PRODUCTION runner host before public launch:
//   node scripts/verify-runner-host.js [--strict]
// Checks: docker daemon reachable, rootless mode, socket permissions,
// worker image present, compose socket only on runner service,
// Dockerfiles non-root. --strict exits 1 on rootful daemon / warnings.
// This script verifies configuration; it does NOT make a rootful shared
// host equivalent to a hardened multi-tenant sandbox. Public multi-user
// deployment requires a dedicated Docker host with rootless Docker or a
// stronger runtime (gVisor/Firecracker).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const strict = process.argv.includes('--strict');
const root = path.join(__dirname, '..');
let warnings = 0; let failures = 0;
const ok = (m) => console.log(`OK   ${m}`);
const warn = (m) => { warnings += 1; console.log(`WARN ${m}`); };
const fail = (m) => { failures += 1; console.log(`FAIL ${m}`); };

let info = null;
try {
  info = JSON.parse(execFileSync(process.env.DOCKER_BIN || 'docker', ['info', '--format', '{{json .}}'], { encoding: 'utf8', timeout: 10000 }));
  ok(`docker daemon reachable (server ${info.ServerVersion || '?'})`);
} catch (e) { fail(`docker daemon unreachable: ${e.message.split('\n')[0]}`); }
if (info) {
  const rootless = (info.SecurityOptions || []).some((o) => /rootless/i.test(o));
  if (rootless) ok('rootless Docker detected');
  else warn('daemon is ROOTFUL: socket access is root-equivalent. Use a dedicated host + rootless Docker or gVisor/Firecracker for public multi-user deployment.');
  if ((info.Runtimes && (info.Runtimes.runsc || info.Runtimes['kata-runtime']))) ok('hardened runtime (gVisor/kata) available');
  else warn('no gVisor/kata runtime detected (optional, recommended for multi-tenant)');
}
try {
  const st = fs.statSync('/var/run/docker.sock');
  const mode = (st.mode & 0o777).toString(8);
  if (st.mode & 0o002) fail(`docker.sock is world-writable (mode ${mode})`);
  else ok(`docker.sock permissions mode ${mode} (not world-writable)`);
} catch { warn('/var/run/docker.sock not present (DOCKER_HOST remote/rootless socket may be used instead)'); }
try {
  execFileSync(process.env.DOCKER_BIN || 'docker', ['image', 'inspect', process.env.RUNNER_WORKER_IMAGE || 'hireready-runner-worker:latest'], { timeout: 10000, stdio: 'ignore' });
  ok('worker image present');
} catch { warn('worker image not found locally (build runner/Dockerfile.worker before enabling docker mode)'); }
for (const f of ['docker-compose.yml', 'docker-compose.runner.yml']) {
  const t = fs.readFileSync(path.join(root, f), 'utf8');
  if (/docker\.sock/.test(t)) fail(`${f} mounts docker.sock (only docker-compose.runner-docker.yml runner service may)`);
  else ok(`${f} does not mount docker.sock`);
}
for (const f of ['runner/Dockerfile', 'runner/Dockerfile.worker', 'server/Dockerfile']) {
  const t = fs.readFileSync(path.join(root, f), 'utf8');
  if (/^USER\s+(?!root\b)\S+/m.test(t)) ok(`${f} runs non-root`);
  else fail(`${f} has no non-root USER`);
}
console.log(`\n${failures} failure(s), ${warnings} warning(s)${strict ? ' (strict mode)' : ''}`);
process.exit(failures || (strict && warnings) ? 1 : 0);
