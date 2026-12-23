// Production CSP: exact API origin only, no broad connect-src, nginx and
// Vercel policies equivalent, placeholder fails closed / strict fails.
process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  checkFiles, validateCsp, apiOriginFrom, applyOrigin, PLACEHOLDER,
} = require('../../client/scripts/csp.cjs');

test('committed CSP: nginx == vercel, no broad/localhost/ws connect-src', () => {
  const { ok, errors, csp } = checkFiles({});
  assert.equal(ok, true, errors.join('; '));
  assert.doesNotMatch(csp, /connect-src[^;]*(https:|http:|ws:|wss:|localhost|\*)/);
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
});

test('strict check fails while placeholder unstamped (fail-closed default)', () => {
  const { ok, errors } = checkFiles({ strict: true });
  assert.equal(ok, false);
  assert.ok(errors.some((e) => e.includes(PLACEHOLDER)));
});

test('validator rejects the old broad policy', () => {
  const old = "default-src 'self'; script-src 'self'; connect-src 'self' https: http://localhost:* ws: wss:; object-src 'none'; frame-ancestors 'none'";
  const { errors } = validateCsp(old, { strict: true });
  assert.ok(errors.length >= 3, errors.join('; '));
});

test('apply stamps exact https origin into both files; strict then passes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hireready-csp-'));
  for (const f of ['nginx.conf', 'vercel.json']) {
    fs.copyFileSync(path.join(__dirname, '..', '..', 'client', f), path.join(dir, f));
  }
  const origin = apiOriginFrom('https://hireready-api.onrender.com/api');
  assert.equal(origin, 'https://hireready-api.onrender.com');
  const r = applyOrigin({ dir, origin });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.match(r.csp, /connect-src 'self' https:\/\/hireready-api\.onrender\.com;/);
  assert.equal(checkFiles({ dir, strict: true }).ok, true);
  // Re-stamp with a different origin replaces, never accumulates.
  const r2 = applyOrigin({ dir, origin: 'https://api.example.com' });
  assert.match(r2.csp, /connect-src 'self' https:\/\/api\.example\.com;/);
  assert.doesNotMatch(r2.csp, /onrender/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('stamped nginx.conf passes CI image greps (no placeholder/loopback literals)', () => {
  // Regression: CI extracts nginx.conf from the production client image and
  // greps the WHOLE file (comments included) for the placeholder token and
  // the loopback hostname. Both literals in explanatory comments made that
  // step fail after a successful build/stamp (CI run 51307128888).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hireready-csp-ci-'));
  for (const f of ['nginx.conf', 'vercel.json']) {
    fs.copyFileSync(path.join(__dirname, '..', '..', 'client', f), path.join(dir, f));
  }
  applyOrigin({ dir, origin: 'https://api.example.com' });
  const stamped = fs.readFileSync(path.join(dir, 'nginx.conf'), 'utf8');
  assert.match(stamped, /connect-src 'self' https:\/\/api\.example\.com/);
  assert.doesNotMatch(stamped, /localhost/);
  assert.doesNotMatch(stamped, /__API_ORIGIN__/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('apiOriginFrom rejects non-https and localhost without opt-in', () => {
  assert.throws(() => apiOriginFrom('http://api.example.com/api'), /https/);
  assert.throws(() => apiOriginFrom('http://localhost:5000/api'), /https/);
  assert.equal(
    apiOriginFrom('http://localhost:5000/api', { allowLocalhost: true }),
    'http://localhost:5000',
  );
  assert.throws(() => apiOriginFrom(''), /required/);
});

test('client Dockerfile: production default, no localhost VITE_API_URL default', () => {
  const dockerfile = fs.readFileSync(
    path.join(__dirname, '..', '..', 'client', 'Dockerfile'), 'utf8');
  // No default value on the VITE_API_URL arg: forgetting it must fail the
  // production build, not stamp a localhost CSP.
  assert.match(dockerfile, /^ARG VITE_API_URL\s*$/m);
  assert.doesNotMatch(dockerfile, /ARG VITE_API_URL=/);
  assert.match(dockerfile, /^ARG BUILD_ENV=production\s*$/m);
  // --allow-localhost only inside the explicitly selected development branch.
  const devBranch = dockerfile.indexOf('"$BUILD_ENV" = "development"');
  const allowLocalhost = dockerfile.indexOf('--allow-localhost');
  const prodBranch = dockerfile.indexOf('"$BUILD_ENV" = "production"');
  assert.ok(devBranch >= 0 && allowLocalhost > devBranch && allowLocalhost < prodBranch,
    '--allow-localhost must be confined to the development build branch');
  assert.match(dockerfile, /check-csp\.cjs --strict/);
});

test('render.yaml: strict npm ci only, runner process mode explicit', () => {
  const render = fs.readFileSync(
    path.join(__dirname, '..', '..', 'render.yaml'), 'utf8');
  assert.match(render, /buildCommand: npm ci --omit=dev\s*$/m);
  assert.doesNotMatch(render, /buildCommand:.*npm install/);
  assert.doesNotMatch(render, /\|\|\s*npm install/);
  // Limited deployment is explicit, not a silent default.
  assert.match(render, /key: RUNNER_EXECUTION\s*\n\s*value: process/);
  assert.match(render, /does NOT deploy/); assert.match(render, /dedicated Docker host/);
});

test('docker-compose local dev explicitly selects development client build', () => {
  const compose = fs.readFileSync(
    path.join(__dirname, '..', '..', 'docker-compose.yml'), 'utf8');
  assert.match(compose, /BUILD_ENV: development/);
});

test('development localhost stamp passes only with explicit allowLocalhost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hireready-csp-dev-'));
  for (const f of ['nginx.conf', 'vercel.json']) {
    fs.copyFileSync(path.join(__dirname, '..', '..', 'client', f), path.join(dir, f));
  }
  const origin = apiOriginFrom('http://localhost:5000/api', { allowLocalhost: true });
  const r = applyOrigin({ dir, origin });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.match(r.csp, /connect-src 'self' http:\/\/localhost:5000;/);
  // The same stamped files must FAIL production validation.
  assert.equal(checkFiles({ dir, strict: true }).ok, false);
  assert.equal(checkFiles({ dir }).ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});
