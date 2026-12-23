process.env.NODE_ENV = 'test';
// Isolate persistent cleanup-reconciliation state from the real default.
process.env.RUNNER_CLEANUP_STATE_PATH = require('node:path').join(
  require('node:os').tmpdir(), `hireready-cleanup-test-${process.pid}.json`);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-32-chars-long!!';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { buildDockerArgs, executeInContainer, dockerEnv } = require('../../runner/src/dockerExec');
const queue = require('../src/services/queue');

let mongo; let app; let User;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require('../src/app');
  User = require('../src/models/User');
});
after(async () => { await queue.closeQueue(); await mongoose.disconnect(); await mongo.stop(); });

test('docker execution args: network none, hardened, no secrets, ephemeral', () => {
  const args = buildDockerArgs({ image: 'hireready-runner-worker:latest', name: 'hireready-exec-test1', memoryMb: 128 });
  const joined = args.join(' ');
  assert.match(joined, /--network none/);
  assert.match(joined, /--rm/);
  assert.match(joined, /--read-only/);
  assert.match(joined, /--user 10001:10001/);
  assert.match(joined, /--cap-drop ALL/);
  assert.match(joined, /no-new-privileges:true/);
  assert.match(joined, /--memory 128m --memory-swap 128m/);
  assert.match(joined, /--pids-limit 64/);
  assert.match(joined, /--pull never/);
  assert.ok(!args.includes('--env') && !args.includes('-e'), 'no env/secrets passed to execution container');
  assert.equal(args[args.length - 1], 'hireready-runner-worker:latest');
  assert.throws(() => buildDockerArgs({ image: '--privileged' }), /Invalid runner worker image/);
  assert.throws(() => buildDockerArgs({ image: 'x; rm -rf /' }), /Invalid runner worker image/);
});

test('runner image ships Docker CLI; dockerEnv pins CLI config to tmpfs', () => {
  // Regression (CI docker job): docker mode runs the CLI from inside the
  // control container; the image once lacked the binary, so health,
  // orphan sweep and execution all failed while process mode passed.
  const dockerfile = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../../runner/Dockerfile'), 'utf8');
  assert.match(dockerfile, /apk add --no-cache docker-cli/);
  assert.match(dockerfile, /USER 10001:10001/);
  const env = dockerEnv();
  assert.ok(env.HOME, 'HOME set for Docker CLI');
  assert.ok(env.DOCKER_CONFIG, 'DOCKER_CONFIG set for Docker CLI');
  assert.ok(!('RUNNER_SECRET' in env), 'no secrets in docker CLI env');
});

test('executeInContainer: stdin payload has inputs only, parses results, clean daemon failure', async () => {
  const calls = [];
  const fakeSpawn = (bin, args, opts) => {
    calls.push({ bin, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
    child.stderr = new EventEmitter(); child.stderr.setEncoding = () => {};
    child.stdin = new EventEmitter();
    child.stdin.end = (payload) => {
      child.payload = payload;
      setImmediate(() => {
        child.stdout.emit('data', JSON.stringify({ results: [{ actual: 5 }], logs: [] }));
        child.emit('close', 0);
      });
    };
    child.kill = () => {};
    return child;
  };
  const ok = await executeInContainer('function solution(a,b){return a+b;}', [{ input: [2, 3], expected: 5 }], { spawnFn: fakeSpawn });
  assert.deepEqual(ok.results, [{ actual: 5 }]);
  assert.ok(!JSON.stringify(calls).includes('expected'), 'expected outputs never sent to execution container');
  assert.ok(calls[0].args.includes('none'));
  assert.ok(!('RUNNER_SECRET' in (calls[0].opts.env || {})));

  const downSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
    child.stderr = new EventEmitter(); child.stderr.setEncoding = () => {};
    child.stdin = new EventEmitter();
    child.stdin.end = () => setImmediate(() => {
      child.stderr.emit('data', 'Cannot connect to the Docker daemon');
      child.emit('close', 1);
    });
    child.kill = () => {};
    return child;
  };
  const down = await executeInContainer('function solution(){}', [{ input: [] }], { spawnFn: downSpawn });
  assert.match(down.error, /Runner unavailable/);
});

async function register(email) {
  const r = await request(app).post('/api/auth/register')
    .send({ name: email.split('@')[0], email, password: 'Student@123' }).expect(201);
  return r.body.token;
}
const auth = (t) => ({ Authorization: `Bearer ${t}` });
async function waitJob(token, id) {
  for (let i = 0; i < 50; i++) {
    const r = await request(app).get(`/api/jobs/${id}`).set(auth(token));
    if (r.status === 200 && ['completed', 'failed'].includes(r.body.job.status)) return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error('job did not finish');
}

test('job ownership: owner reads, other student 404, admin reads, list scoped', async () => {
  const tokenA = await register('owner-a@hireready.dev');
  const tokenB = await register('owner-b@hireready.dev');
  await User.create({ name: 'Admin', email: 'admin-sec@hireready.dev', password: 'Admin@123', role: 'admin' });
  const admin = await request(app).post('/api/auth/login')
    .send({ email: 'admin-sec@hireready.dev', password: 'Admin@123' }).expect(200);
  const tokenAdmin = admin.body.token;

  const created = await request(app).post('/api/jobs/resume-reparse').set(auth(tokenA)).send({}).expect(202);
  const jobId = created.body.job.id;
  const done = await waitJob(tokenA, jobId);
  assert.equal(done.body.job.status, 'completed');
  assert.ok(done.body.job.ownerId, 'job carries ownerId');

  await request(app).get(`/api/jobs/${jobId}`).set(auth(tokenB)).expect(404); // no existence leak
  await request(app).get(`/api/jobs/${jobId}`).expect(401);
  await request(app).get(`/api/jobs/${jobId}`).set(auth(tokenAdmin)).expect(200);

  const listB = await request(app).get('/api/jobs').set(auth(tokenB)).expect(200);
  assert.ok(!listB.body.jobs.some((j) => j.id === jobId), 'other student list excludes job');
  const listA = await request(app).get('/api/jobs').set(auth(tokenA)).expect(200);
  assert.ok(listA.body.jobs.some((j) => j.id === jobId), 'owner list includes job');
  assert.ok(listA.body.jobs.every((j) => !('payload' in j)));
});

test('admin-only benchmark job: student cannot create or read, admin can', async () => {
  const tokenStudent = await register('bench-student@hireready.dev');
  await request(app).post('/api/jobs/benchmark').set(auth(tokenStudent)).send({}).expect(403);
  const admin = await request(app).post('/api/auth/login')
    .send({ email: 'admin-sec@hireready.dev', password: 'Admin@123' }).expect(200);
  const created = await request(app).post('/api/jobs/benchmark').set(auth(admin.body.token)).send({}).expect(202);
  const done = await waitJob(admin.body.token, created.body.job.id);
  assert.equal(done.body.job.adminOnly, true);
  await request(app).get(`/api/jobs/${created.body.job.id}`).set(auth(tokenStudent)).expect(404);
  const listStudent = await request(app).get('/api/jobs').set(auth(tokenStudent)).expect(200);
  assert.ok(!listStudent.body.jobs.some((j) => j.id === created.body.job.id));
});

test('canViewJob unit semantics incl. legacy ownerless jobs', () => {
  assert.equal(queue.canViewJob({ ownerId: 'u1' }, { id: 'u1', role: 'student' }), true);
  assert.equal(queue.canViewJob({ ownerId: 'u1' }, { id: 'u2', role: 'student' }), false);
  assert.equal(queue.canViewJob({ ownerId: 'u1' }, { id: 'u2', role: 'admin' }), true);
  assert.equal(queue.canViewJob({ ownerId: 'u1', adminOnly: true }, { id: 'u1', role: 'student' }), false);
  assert.equal(queue.canViewJob({ ownerId: null }, { id: 'u1', role: 'student' }), false);
  assert.equal(queue.canViewJob(null, { id: 'u1', role: 'admin' }), false);
});
