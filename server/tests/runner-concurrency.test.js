const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');

// 4 concurrent jobs (normal, memory-heavy, infinite loop, attack) + a 5th,
// against the 256MB container configuration (2 executing workers, bounded
// queue). Asserts isolation, queueing, and peak RSS within budget.
test('runner concurrency: 4 concurrent jobs within 256MB budget, queued not OOM', async () => {
  const script = path.join(__dirname, '..', '..', 'scripts', 'test-runner-concurrency.js');
  const { stdout } = await new Promise((resolve, reject) => {
    execFile(process.execPath, [script], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`concurrency script failed:\n${stdout}\n${stderr}`));
      else resolve({ stdout });
    });
  });
  assert.match(stdout, /PASS normal job correct/);
  assert.match(stdout, /PASS burst queued/);
  assert.match(stdout, /PASS peak RSS within 256MB/);
  assert.doesNotMatch(stdout, /FAIL/);
});
