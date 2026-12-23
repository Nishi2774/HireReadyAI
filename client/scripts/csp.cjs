// Shared CSP policy logic for nginx.conf + vercel.json.
//
// Production connect-src must name ONLY the exact API origin. The
// committed files carry the placeholder __API_ORIGIN__ (an invalid CSP
// source, ignored by browsers -> connect-src falls back to 'self' only,
// i.e. fail-closed) until apply-csp.cjs stamps the real origin from
// VITE_API_URL at deploy time. Broad scheme sources (https:, ws:, ...)
// and localhost are rejected in production files by check-csp.cjs;
// localhost/ws exist only in the Vite dev-server headers.
const fs = require('node:fs');
const path = require('node:path');

const PLACEHOLDER = '__API_ORIGIN__';
const CLIENT_DIR = path.join(__dirname, '..');

function extractNginxCsp(text) {
  const m = text.match(/add_header\s+Content-Security-Policy\s+"([^"]+)"/);
  return m ? m[1] : null;
}
function extractVercelCsp(text) {
  try {
    const cfg = JSON.parse(text);
    for (const h of cfg.headers || []) {
      for (const kv of h.headers || []) {
        if (kv.key === 'Content-Security-Policy') return kv.value;
      }
    }
  } catch { /* handled by caller */ }
  return null;
}
function parseCsp(csp) {
  const directives = {};
  for (const part of String(csp).split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) directives[tokens[0]] = tokens.slice(1);
  }
  return directives;
}
const BROAD = new Set(['https:', 'http:', 'ws:', 'wss:', '*', "'unsafe-inline'", "'unsafe-eval'"]);
function validateCsp(csp, { strict = false, allowLocalhost = false } = {}) {
  const errors = []; const warnings = [];
  if (!csp) return { errors: ['missing Content-Security-Policy'], warnings };
  const d = parseCsp(csp);
  const script = d['script-src'] || [];
  if (script.length !== 1 || script[0] !== "'self'") {
    errors.push(`script-src must be exactly 'self', got: ${script.join(' ') || '(none)'}`);
  }
  const connect = d['connect-src'] || [];
  if (!connect.includes("'self'")) errors.push("connect-src must include 'self'");
  for (const token of connect) {
    if (token === "'self'") continue;
    if (token === PLACEHOLDER) {
      (strict ? errors : warnings).push(
        `${PLACEHOLDER} not stamped: run apply-csp with VITE_API_URL before deploying (fail-closed until then)`);
      continue;
    }
    if (BROAD.has(token) || /^[a-z][a-z0-9+.-]*:$/i.test(token)) {
      errors.push(`connect-src broad scheme source not allowed: ${token}`);
      continue;
    }
    if (/localhost|127\.0\.0\.1/.test(token)) {
      // Localhost is valid ONLY for an explicitly selected development
      // build; production validation (the default) always rejects it.
      if (!allowLocalhost) {
        errors.push(`connect-src localhost not allowed in production config: ${token}`);
      }
      continue;
    }
    let url;
    try { url = new URL(token); } catch { errors.push(`connect-src invalid source: ${token}`); continue; }
    const localDev = allowLocalhost && url.protocol === 'http:'
      && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if ((!localDev && url.protocol !== 'https:') || url.origin !== token) {
      errors.push(`connect-src must be an exact https origin, got: ${token}`);
    }
  }
  const extra = connect.filter((t) => t !== "'self'");
  if (extra.length > 1) errors.push(`connect-src allows at most one API origin, got: ${extra.join(' ')}`);
  if ((d['object-src'] || []).join(' ') !== "'none'") errors.push("object-src must be 'none'");
  if ((d['frame-ancestors'] || []).join(' ') !== "'none'") errors.push("frame-ancestors must be 'none'");
  return { errors, warnings };
}
function checkFiles({ dir = CLIENT_DIR, strict = false, allowLocalhost = false } = {}) {
  const nginx = fs.readFileSync(path.join(dir, 'nginx.conf'), 'utf8');
  const vercel = fs.readFileSync(path.join(dir, 'vercel.json'), 'utf8');
  const nginxCsp = extractNginxCsp(nginx);
  const vercelCsp = extractVercelCsp(vercel);
  const errors = []; const warnings = [];
  if (nginxCsp !== vercelCsp) errors.push('nginx.conf and vercel.json CSP policies differ (must be equivalent)');
  for (const [name, csp] of [['nginx.conf', nginxCsp], ['vercel.json', vercelCsp]]) {
    const r = validateCsp(csp, { strict, allowLocalhost });
    errors.push(...r.errors.map((e) => `${name}: ${e}`));
    warnings.push(...r.warnings.map((w) => `${name}: ${w}`));
  }
  return { ok: errors.length === 0, errors, warnings, csp: nginxCsp };
}
// Derive + validate the exact API origin to stamp. https required, except
// http://localhost / 127.0.0.1 only for an explicitly selected development
// build (allowLocalhost opt-in; the client Dockerfile defaults to
// BUILD_ENV=production with NO default VITE_API_URL, so a forgotten build
// arg fails the build instead of stamping a localhost CSP).
function apiOriginFrom(value, { allowLocalhost = false } = {}) {
  if (!value) throw new Error('VITE_API_URL (or API_ORIGIN) is required to stamp the CSP API origin');
  let url;
  try { url = new URL(value); } catch { throw new Error(`Invalid API URL: ${value}`); }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && local && allowLocalhost) return url.origin;
  throw new Error(`API origin must be https (http only for localhost dev builds), got: ${url.origin}`);
}
function stampText(text, origin) {
  // Replace placeholder or a previously stamped connect-src origin.
  return text.replace(
    /(connect-src 'self')(?:\s+(?:__API_ORIGIN__|https?:\/\/[^\s;"]+))?/,
    `$1 ${origin}`,
  );
}
function applyOrigin({ dir = CLIENT_DIR, origin }) {
  for (const file of ['nginx.conf', 'vercel.json']) {
    const p = path.join(dir, file);
    const before = fs.readFileSync(p, 'utf8');
    const after = stampText(before, origin);
    if (after === before && !before.includes(origin)) {
      throw new Error(`Could not stamp CSP origin into ${file} (connect-src 'self' not found)`);
    }
    fs.writeFileSync(p, after);
  }
  const local = /localhost|127\.0\.0\.1/.test(origin);
  return checkFiles({ dir, strict: !local, allowLocalhost: local });
}
module.exports = {
  PLACEHOLDER, CLIENT_DIR, extractNginxCsp, extractVercelCsp, parseCsp,
  validateCsp, checkFiles, apiOriginFrom, stampText, applyOrigin,
};
