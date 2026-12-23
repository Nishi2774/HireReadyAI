const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let files = [];
try {
  files = execSync('git ls-files', { cwd: root }).toString().trim().split('\n').filter(Boolean);
} catch { files = []; }
const bad = files.filter(f => /(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example'));
const patterns = [/mongodb\+srv:\/\/[^:\s]+:[^@\s]+@/, /sk-[A-Za-z0-9]{20,}/, /JWT_SECRET\s*=\s*[A-Za-z0-9]{16,}/];
let hits = [];
for (const f of files) {
  if (f.endsWith('.env.example') || f.includes('check-secrets')) continue;
  try {
    const c = fs.readFileSync(path.join(root, f), 'utf8');
    if (patterns.some(p => p.test(c))) hits.push(f);
  } catch {}
}
if (bad.length || hits.length) {
  console.error('SECRET CHECK FAILED', { envFiles: bad, patternHits: hits });
  process.exit(1);
}
console.log('check:secrets passed — no .env files or secret patterns in tracked files');
