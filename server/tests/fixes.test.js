process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-tests-0123456789';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { problems } = require('../src/data/codingProblems');
const { runTests } = require('../src/services/codingRunner');
const benchmark = require('../src/services/benchmark');

let mongo; let app; let runnerServer; let runnerBase;
const twoSum = problems.find((p) => p.id === 'two-sum');
const GOOD = 'function solution(nums,target){const m=new Map();for(let i=0;i<nums.length;i++){const c=target-nums[i];if(m.has(c))return[m.get(c),i];m.set(nums[i],i);}return[];}';

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require('../src/app');
  process.env.RUNNER_SECRET = 'test-runner-secret';
  const { server } = require('../../runner/src/server');
  runnerServer = server;
  await new Promise((r) => runnerServer.listen(0, '127.0.0.1', r));
  runnerBase = `http://127.0.0.1:${runnerServer.address().port}`;
});
after(async () => {
  delete process.env.RUNNER_URL; delete process.env.RUNNER_SECRET;
  if (runnerServer) await new Promise((r) => runnerServer.close(r));
  await mongoose.disconnect(); await mongo.stop();
});

test('runner service: health, secret required, API executes via runner', async () => {
  const health = await fetch(`${runnerBase}/health`).then((r) => r.json());
  assert.equal(health.status, 'ok');
  const noSecret = await fetch(`${runnerBase}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: GOOD, tests: [{ input: [[2, 7], 9] }] }),
  });
  assert.equal(noSecret.status, 401);
  const wrongSecret = await fetch(`${runnerBase}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-runner-secret': 'nope' },
    body: JSON.stringify({ code: GOOD, tests: [{ input: [[2, 7], 9] }] }),
  });
  assert.equal(wrongSecret.status, 401);

  process.env.RUNNER_URL = runnerBase;
  process.env.RUNNER_SECRET = 'test-runner-secret';
  const pass = await runTests(twoSum, GOOD, [...twoSum.sampleTests, ...twoSum.hiddenTests]);
  assert.equal(pass.passedCount, pass.total);
  const hidden = await runTests(twoSum, 'function solution(){return [9,9];}', twoSum.hiddenTests, { reveal: false });
  assert.ok(hidden.results.every((r) => r.hidden && !('expected' in r)));
  for (const evil of [
    "function solution(){ return require('fs').readFileSync('/etc/passwd','utf8'); }",
    'function solution(){ return process.env.RUNNER_SECRET; }',
    "function solution(){ return this.constructor.constructor('return process')().env; }",
    "function solution(){ return fetch('https://example.com'); }",
  ]) {
    const r = await runTests(twoSum, evil, [twoSum.sampleTests[0]]);
    assert.equal(r.passedCount, 0, evil);
    assert.ok(!JSON.stringify(r).includes('test-runner-secret'));
  }
  const loop = await runTests(twoSum, 'function solution(){ while(true){} }', [twoSum.sampleTests[0]]);
  assert.equal(loop.passedCount, 0);
});

test('runner configured but down: fails cleanly, no local fallback', async () => {
  process.env.RUNNER_URL = 'http://127.0.0.1:9';
  const r = await runTests(twoSum, GOOD, twoSum.sampleTests);
  assert.equal(r.passedCount, 0);
  assert.match(r.results[0].error, /runner unavailable/i);
  process.env.RUNNER_URL = runnerBase;
});

test('benchmark calibration + confusion/precision/recall + blind labelling', async () => {
  const result = benchmark.runBenchmark();
  assert.ok(result.perBand.wrong.avgPredicted <= 25, `wrong ${result.perBand.wrong.avgPredicted}`);
  assert.ok(result.perBand.weak.avgPredicted >= 25 && result.perBand.weak.avgPredicted <= 45,
    `weak ${result.perBand.weak.avgPredicted}`);
  assert.ok(Math.abs(result.perBand.wrong.calibrationError) <= 10);
  assert.ok(Math.abs(result.perBand.weak.calibrationError) <= 10);
  assert.ok(result.mae < 8 && result.correlation > 0.85);
  assert.equal(result.confusion.wrong.wrong + result.confusion.wrong.weak
    + result.confusion.wrong.good + result.confusion.wrong.excellent, 25);
  assert.ok(result.perClass.wrong.recall >= 0.8);

  const blind = benchmark.blindDataset();
  assert.equal(blind.length, 100);
  assert.ok(blind.every((i) => !('band' in i) && !('target' in i) && !('predicted' in i)));
  const dataset = await request(app).get('/api/benchmark/dataset').expect(200);
  assert.equal(dataset.body.items.length, 100);
  // Evaluate a small set of "human" labels supplied by the test (not fabricated
  // production labels): labelling everything weak must produce sane metrics.
  const labels = blind.slice(0, 10).map((i) => ({ id: i.id, band: 'weak' }));
  const evaluated = await request(app).post('/api/benchmark/evaluate').send({ labels }).expect(200);
  assert.equal(evaluated.body.benchmark.count, 10);
  assert.ok(evaluated.body.benchmark.confusion.weak);
  await request(app).post('/api/benchmark/evaluate').send({ labels: [{ id: blind[0].id, band: 'nope' }] }).expect(400);
});

test('atomic refresh: concurrent refresh exactly one wins; replay revokes family', async () => {
  const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
  const reg = await request(app).post('/api/auth/register')
    .send({ name: 'Race Student', email: 'race@hireready.dev', password: 'Secret@123' }).expect(201);
  assert.ok(!('refreshToken' in reg.body));
  const cookie = (reg.headers['set-cookie'] || []).find((c) => c.startsWith('hireready_refresh='));
  assert.ok(cookie && /HttpOnly/i.test(cookie) && /Path=\/api\/auth/i.test(cookie));

  const [a, b] = await Promise.all([
    request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie).send({}),
    request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie).send({}),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 401], 'exactly one concurrent refresh wins');
  const winner = a.status === 200 ? a : b;
  const winnerCookie = (winner.headers['set-cookie'] || []).find((c) => c.startsWith('hireready_refresh='));
  assert.ok(winnerCookie && winnerCookie !== cookie);

  // Simulate replay after the grace window: backdate rotatedAt, replay old
  // cookie -> family revoked, so even the winner's new cookie dies.
  const User = require('../src/models/User');
  const user = await User.findOne({ email: 'race@hireready.dev' }).select('+refreshTokens');
  const rotatedEntry = user.refreshTokens.find((t) => t.rotatedAt);
  assert.ok(rotatedEntry?.familyId);
  await User.updateOne(
    { _id: user._id, 'refreshTokens.tokenHash': rotatedEntry.tokenHash },
    { $set: { 'refreshTokens.$.rotatedAt': new Date(Date.now() - 60000) } },
  );
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie).send({}).expect(401);
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', winnerCookie).send({}).expect(401);
  const afterRevoke = await User.findOne({ email: 'race@hireready.dev' }).select('+refreshTokens');
  assert.ok(afterRevoke.refreshTokens.every((t) => t.revokedAt), 'whole family revoked');
});

test('health reports runner/redis/node; benchmark endpoints live', async () => {
  const health = await request(app).get('/api/health').expect(200);
  assert.equal(health.body.runner, 'remote-runner:ok');
  assert.ok(health.body.cache && health.body.queue && health.body.node);
});
