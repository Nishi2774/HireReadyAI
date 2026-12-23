#!/usr/bin/env node
// Fail if production CSP (nginx.conf / vercel.json) is broad, non-equivalent,
// or (with --strict) still carries the unstamped __API_ORIGIN__ placeholder.
// With --nginx <path>, validate only that nginx config file instead (used by
// CI to check the stamped config extracted from the production client image).
const fs = require('node:fs');
const { checkFiles, extractNginxCsp, validateCsp } = require('./csp.cjs');
const strict = process.argv.includes('--strict');
const nginxIdx = process.argv.indexOf('--nginx');
let result;
if (nginxIdx >= 0) {
  const file = process.argv[nginxIdx + 1];
  if (!file) { console.error('check-csp: --nginx requires a file path'); process.exit(1); }
  const csp = extractNginxCsp(fs.readFileSync(file, 'utf8'));
  const { errors, warnings } = validateCsp(csp, { strict });
  result = { ok: errors.length === 0, errors: errors.map((e) => `${file}: ${e}`), warnings, csp };
} else {
  result = checkFiles({ strict });
}
const { ok, errors, warnings, csp } = result;
for (const w of warnings) console.warn(`CSP warning: ${w}`);
if (!ok) {
  for (const e of errors) console.error(`CSP error: ${e}`);
  process.exit(1);
}
console.log(`CSP check passed${strict ? ' (strict)' : ''}: ${csp}`);
