// Post-deploy verification: node scripts/verify-deployment.js https://your-api.example.com
// Checks health (DB/cache/queue/runner/node), benchmark, blind dataset,
// auth cookie flow (register -> refresh -> logout) with a throwaway account,
// and coding execution through the runner. Prints PASS/FAIL per check.
const base = (process.argv[2] || process.env.API_URL || 'http://localhost:5000').replace(/\/$/, '');
const api = `${base}/api`;
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};
async function json(path, opts = {}) {
  const res = await fetch(`${api}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}
(async () => {
  console.log(`Verifying ${api}`);
  const health = await json('/health');
  check('health 200', health.res.ok);
  check('database connected', health.data.database === 'connected', health.data.database);
  check('node 22.x', String(health.data.node || '').startsWith('22.'), health.data.node);
  check('cache backend reported', Boolean(health.data.cache), health.data.cache);
  check('queue backend reported', Boolean(health.data.queue), health.data.queue);
  check('runner remote + healthy', health.data.runner === 'remote-runner:ok', health.data.runner);

  const bench = await json('/benchmark');
  check('benchmark 100 answers', bench.data.benchmark?.count === 100,
    `accuracy ${bench.data.benchmark?.bandAccuracy}% MAE ${bench.data.benchmark?.mae}`);
  const dataset = await json('/benchmark/dataset');
  check('blind dataset 100, no labels leaked',
    dataset.data.items?.length === 100 && dataset.data.items.every((i) => !('band' in i)));

  const email = `verify-${Date.now()}@example.com`;
  const reg = await json('/auth/register', {
    method: 'POST', body: JSON.stringify({ name: 'Deploy Verify', email, password: 'Verify@12345' }),
  });
  check('register 201 + access token', reg.res.status === 201 && Boolean(reg.data.token));
  check('refresh token NOT in body', !('refreshToken' in reg.data));
  const cookie = (reg.res.headers.getSetCookie?.() || []).find((c) => c.startsWith('hireready_refresh='));
  check('HttpOnly refresh cookie set', Boolean(cookie) && /HttpOnly/i.test(cookie));
  const refreshed = await json('/auth/refresh', { method: 'POST', headers: { Cookie: cookie }, body: '{}' });
  check('cookie refresh rotates', refreshed.res.ok && Boolean(refreshed.data.token));
  const cookie2 = (refreshed.res.headers.getSetCookie?.() || []).find((c) => c.startsWith('hireready_refresh='));
  const replay = await json('/auth/refresh', { method: 'POST', headers: { Cookie: cookie }, body: '{}' });
  check('old cookie replay rejected', replay.res.status === 401);

  const run = await json('/coding/run', {
    method: 'POST',
    headers: { Authorization: `Bearer ${refreshed.data.token}` },
    body: JSON.stringify({
      problemId: 'two-sum',
      code: 'function solution(nums,target){const m=new Map();for(let i=0;i<nums.length;i++){const c=target-nums[i];if(m.has(c))return[m.get(c),i];m.set(nums[i],i);}return[];}',
    }),
  });
  check('coding run via runner passes samples', run.data.passedCount === run.data.total && run.data.total > 0,
    `${run.data.passedCount}/${run.data.total}`);

  const logout = await json('/auth/logout', { method: 'POST', headers: { Cookie: cookie2 }, body: '{}' });
  check('logout revokes + clears cookie', logout.res.ok);
  const afterLogout = await json('/auth/refresh', { method: 'POST', headers: { Cookie: cookie2 }, body: '{}' });
  check('refresh after logout rejected', afterLogout.res.status === 401);

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll deployment checks passed');
  process.exit(failures ? 1 : 0);
})().catch((err) => { console.error('Verification crashed:', err.message); process.exit(1); });
