#!/usr/bin/env node
// Stamp the exact production API origin into nginx.conf + vercel.json
// connect-src, derived from VITE_API_URL (or API_ORIGIN / first arg).
// Run BEFORE deploying (Vercel reads vercel.json headers at deploy time,
// so stamping during the build is too late). The client Dockerfile runs
// this in its build stage (production: explicit https VITE_API_URL required,
// no default). --allow-localhost is only for BUILD_ENV=development builds.
const { apiOriginFrom, applyOrigin } = require('./csp.cjs');
const args = process.argv.slice(2).filter((a) => a !== '--allow-localhost');
const allowLocalhost = process.argv.includes('--allow-localhost');
try {
  const origin = apiOriginFrom(args[0] || process.env.API_ORIGIN || process.env.VITE_API_URL, { allowLocalhost });
  const { ok, errors } = applyOrigin({ origin });
  if (!ok) { for (const e of errors) console.error(`CSP error: ${e}`); process.exit(1); }
  console.log(`CSP connect-src stamped with exact API origin: ${origin}`);
} catch (err) {
  console.error(`apply-csp: ${err.message}`);
  process.exit(1);
}
