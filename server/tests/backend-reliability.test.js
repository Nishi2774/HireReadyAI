// Backend reliability/security/runner regression suite:
// runner container cleanup (mock docker), job ownership across every
// endpoint, auth refresh/CSRF/expiry, upload validation, Redis
// fail-closed policy, health vs readiness, log query-leak, persisted
// metrics, per-user rate limits, CSP headers, deletion + retention,
// concurrency (duplicate/concurrent submissions, multi-user isolation,
// restart recovery, Redis unavailable during processing).
process.env.NODE_ENV = 'test';
// Isolate persistent cleanup-reconciliation state from the real default.
process.env.RUNNER_CLEANUP_STATE_PATH = require('node:path').join(
  require('node:os').tmpdir(), `hireready-cleanup-test-${process.pid}.json`);
process.env.JWT_SECRET = 'test-secret-for-backend-reliability-suite-0123456789';
process.env.RATE_LIMIT_AI_PER_15M = '5';
process.env.RATE_LIMIT_CODING_RUN_PER_15M = '5';
process.env.RATE_LIMIT_CODING_SUBMIT_PER_15M = '5';
process.env.RATE_LIMIT_RESUME_PER_15M = '10';
process.env.RATE_LIMIT_JOBS_PER_15M = '50';
delete process.env.REDIS_URL; delete process.env.REDIS_REQUIRED;
delete process.env.RUNNER_URL; delete process.env.RUNNER_REQUIRED;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const {
  buildDockerArgs, executeInContainer, cleanupContainer, cleanupOrphanedContainers,
} = require('../../runner/src/dockerExec');
const queue = require('../src/services/queue');
const cache = require('../src/services/cache');
const { redisRequired } = require('../src/services/redisPolicy');
const observability = require('../src/services/observability');

let mongo; let app; let User; let Interview; let Job;
const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
const auth = (t) => ({ Authorization: `Bearer ${t}` });
let seq = 0;
async function register(prefix = 'user') {
  seq += 1;
  const email = `${prefix}-${seq}@hireready.dev`;
  const r = await request(app).post('/api/auth/register')
    .send({ name: prefix, email, password: 'Student@123' }).expect(201);
  const cookie = (r.headers['set-cookie'] || []).find((c) => c.startsWith('hireready_refresh='));
  return { token: r.body.token, cookie, email, id: r.body.user.id };
}
async function makeAdmin() {
  seq += 1;
  const email = `admin-${seq}@hireready.dev`;
  await User.create({ name: 'Admin', email, password: 'Admin@123', role: 'admin' });
  const r = await request(app).post('/api/auth/login').send({ email, password: 'Admin@123' }).expect(200);
  return { token: r.body.token, email, id: r.body.user.id };
}
async function waitJob(token, id) {
  for (let i = 0; i < 60; i++) {
    const r = await request(app).get(`/api/jobs/${id}`).set(auth(token));
    if (r.status === 200 && ['completed', 'failed'].includes(r.body.job.status)) return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error('job did not finish');
}

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require('../src/app');
  User = require('../src/models/User');
  Interview = require('../src/models/Interview');
  Job = require('../src/models/Job');
});
after(async () => {
  await queue.closeQueue(); await cache.closeCache();
  await mongoose.disconnect(); await mongo.stop();
});

// ---------------------------------------------------------------- runner
function fakeDocker({ runStdout = '', runStderr = '', runCode = 0, hang = false, psStdout = '' } = {}) {
  const calls = [];
  const spawnFn = (bin, args) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
    child.stderr = new EventEmitter(); child.stderr.setEncoding = () => {};
    child.stdin = new EventEmitter();
    child.kill = () => { if (hang) setImmediate(() => child.emit('close', null)); };
    child.stdin.end = () => {
      if (args[0] === 'run') {
        if (hang) return; // never closes until killed (timeout path)
        setImmediate(() => {
          if (runStdout) child.stdout.emit('data', runStdout);
          if (runStderr) child.stderr.emit('data', runStderr);
          child.emit('close', runCode);
        });
      } else if (args[0] === 'ps') {
        setImmediate(() => { if (psStdout) child.stdout.emit('data', psStdout); child.emit('close', 0); });
      } else { // rm / version etc.
        setImmediate(() => child.emit('close', 0));
      }
    };
    return child;
  };
  return { calls, spawnFn };
}
const rmCalls = (calls) => calls.filter((a) => a[0] === 'rm');

test('runner: labelled/prefixed containers, cleanup after success, crash and timeout', async () => {
  const args = buildDockerArgs({ name: 'hireready-exec-abc123' });
  assert.ok(args.includes('hireready.exec=1'), 'exec label present for orphan sweep');

  // Success: rm -f issued for the exact container before resolving.
  let fake = fakeDocker({ runStdout: JSON.stringify({ results: [{ actual: 5 }], logs: [] }) });
  let out = await executeInContainer('function solution(a,b){return a+b;}', [{ input: [2, 3] }], { spawnFn: fake.spawnFn });
  assert.deepEqual(out.results, [{ actual: 5 }]);
  assert.equal(out.cleanupOk, true);
  assert.match(out.containerName, /^hireready-exec-/);
  assert.deepEqual(rmCalls(fake.calls), [['rm', '-f', out.containerName]]);

  // Crash (nonzero exit, no JSON): still cleaned up.
  fake = fakeDocker({ runCode: 137, runStderr: 'killed' });
  out = await executeInContainer('function solution(){}', [{ input: [] }], { spawnFn: fake.spawnFn });
  assert.match(out.error, /crashed/);
  assert.equal(out.cleanupOk, true);
  assert.deepEqual(rmCalls(fake.calls), [['rm', '-f', out.containerName]]);

  // Timeout (CLI hangs): killed + container force-removed.
  fake = fakeDocker({ hang: true });
  out = await executeInContainer('function solution(){while(true){}}', [{ input: [] }],
    { spawnFn: fake.spawnFn, timeoutMs: 100 });
  assert.match(out.error, /Time limit/);
  assert.equal(out.cleanupOk, true);
  assert.deepEqual(rmCalls(fake.calls), [['rm', '-f', out.containerName]]);

  // Output limit: cleaned up too.
  fake = fakeDocker({ runStdout: 'x'.repeat(5000) });
  out = await executeInContainer('function solution(){}', [{ input: [] }],
    { spawnFn: fake.spawnFn, maxOutput: 100 });
  assert.match(out.error, /Output limit/);
  assert.equal(rmCalls(fake.calls).length, 1);
});

test('runner: startup orphan sweep removes only labelled/prefixed containers', async () => {
  const id1 = 'a'.repeat(64); const id2 = 'b'.repeat(12);
  const fake = fakeDocker({ psStdout: `${id1}\n${id2}\nnot-an-id\n` });
  const swept = await cleanupOrphanedContainers({ spawnFn: fake.spawnFn });
  assert.deepEqual(swept, { found: 2, removed: 2 });
  const ps = fake.calls.find((a) => a[0] === 'ps');
  assert.ok(ps.includes('label=hireready.exec=1'));
  assert.ok(ps.includes('name=hireready-exec-'));
  assert.deepEqual(rmCalls(fake.calls), [['rm', '-f', id1, id2]]);

  // No orphans: no rm call. Docker down: resolves with error, never throws.
  const empty = fakeDocker({ psStdout: '' });
  assert.deepEqual(await cleanupOrphanedContainers({ spawnFn: empty.spawnFn }), { found: 0, removed: 0 });
  assert.equal(rmCalls(empty.calls).length, 0);
  const down = () => { throw new Error('spawn docker ENOENT'); };
  const failed = await cleanupOrphanedContainers({ spawnFn: down });
  assert.equal(failed.removed, 0); assert.ok(failed.error);
  // cleanupContainer rejects flag-like refs (arg injection guard).
  assert.equal((await cleanupContainer('--privileged', { spawnFn: empty.spawnFn })).ok, false);
});

test('runner local equivalent: host file/env/fork/memory/time escapes blocked', async () => {
  const { runTests } = require('../src/services/codingRunner');
  const { problems } = require('../src/data/codingProblems');
  const p = problems.find((x) => x.id === 'two-sum');
  const attacks = [
    "function solution(){ return require('fs').readFileSync('/etc/passwd','utf8'); }",
    'function solution(){ return process.env.JWT_SECRET; }',
    "function solution(){ return require('child_process').execSync('id').toString(); }",
    'function solution(){ return this.constructor.constructor("return process.env")(); }',
    'function solution(){ setTimeout(() => {}, 60000); return [0,1]; }',
    'function solution(){ const a=[]; while(true) a.push(new Array(1000000).fill(1)); }',
  ];
  for (const code of attacks) {
    const r = await runTests(p, code, [p.sampleTests[0]]);
    assert.equal(r.passedCount, 0, code);
    assert.ok(!JSON.stringify(r).includes('root:'), 'no host file leak');
    assert.ok(!JSON.stringify(r).includes(process.env.JWT_SECRET), 'no env leak');
  }
  const loop = await runTests(p, 'function solution(){ while(true){} }', [p.sampleTests[0]]);
  assert.match(loop.results[0].error, /Time limit/);
});

// ------------------------------------------------------------ job ownership
test('jobs: owner/non-owner/admin/deleted/expired across list/get/create types', async () => {
  const owner = await register('job-owner');
  const other = await register('job-other');
  const admin = await makeAdmin();

  // Owner creates each permitted type; report needs an owned interview.
  const interview = await request(app).post('/api/interviews').set(auth(owner.token))
    .send({ type: 'Technical', questionCount: 2 }).expect(201);
  const interviewId = interview.body.interview.id;

  const reparse = await request(app).post('/api/jobs/resume-reparse').set(auth(owner.token)).send({}).expect(202);
  const report = await request(app).post('/api/jobs/report-regenerate').set(auth(owner.token))
    .send({ interviewId }).expect(202);
  await waitJob(owner.token, reparse.body.job.id);
  await waitJob(owner.token, report.body.job.id);

  for (const jobId of [reparse.body.job.id, report.body.job.id]) {
    await request(app).get(`/api/jobs/${jobId}`).set(auth(owner.token)).expect(200);
    await request(app).get(`/api/jobs/${jobId}`).set(auth(other.token)).expect(404); // no leak
    await request(app).get(`/api/jobs/${jobId}`).set(auth(admin.token)).expect(200);
    await request(app).get(`/api/jobs/${jobId}`).expect(401);
  }
  // Lists are scoped the same way, payloads never exposed.
  const listOwner = await request(app).get('/api/jobs').set(auth(owner.token)).expect(200);
  const listOther = await request(app).get('/api/jobs').set(auth(other.token)).expect(200);
  const listAdmin = await request(app).get('/api/jobs').set(auth(admin.token)).expect(200);
  assert.ok(listOwner.body.jobs.some((j) => j.id === reparse.body.job.id));
  assert.ok(!listOther.body.jobs.some((j) => j.id === reparse.body.job.id));
  assert.ok(listAdmin.body.jobs.some((j) => j.id === reparse.body.job.id));
  assert.ok(listAdmin.body.jobs.every((j) => !('payload' in j)));

  // Create-type authorization.
  await request(app).post('/api/jobs/benchmark').set(auth(owner.token)).send({}).expect(403);
  await request(app).post('/api/jobs/nope').set(auth(owner.token)).send({}).expect(400);
  await request(app).post('/api/jobs/resume-reparse').send({}).expect(401);
  // Non-owner cannot enqueue a report job for someone else's interview.
  await request(app).post('/api/jobs/report-regenerate').set(auth(other.token))
    .send({ interviewId }).expect(404);
  await request(app).post('/api/jobs/report-regenerate').set(auth(owner.token))
    .send({ interviewId: '64b64c2f4f1a2b3c4d5e6f70' }).expect(404);
  await request(app).post('/api/jobs/report-regenerate').set(auth(owner.token)).send({}).expect(404);
  // Admin may regenerate any report; benchmark job is admin-only to read.
  const adminReport = await request(app).post('/api/jobs/report-regenerate').set(auth(admin.token))
    .send({ interviewId }).expect(202);
  assert.equal((await waitJob(admin.token, adminReport.body.job.id)).body.job.status, 'completed');
  const bench = await request(app).post('/api/jobs/benchmark').set(auth(admin.token)).send({}).expect(202);
  await waitJob(admin.token, bench.body.job.id);
  await request(app).get(`/api/jobs/${bench.body.job.id}`).set(auth(owner.token)).expect(404);
  const listOwner2 = await request(app).get('/api/jobs').set(auth(owner.token)).expect(200);
  assert.ok(!listOwner2.body.jobs.some((j) => j.id === bench.body.job.id));

  // Deleted user: token dies with the account on every job endpoint.
  const ghost = await register('job-ghost');
  const ghostJob = await request(app).post('/api/jobs/resume-reparse').set(auth(ghost.token)).send({}).expect(202);
  await User.deleteOne({ _id: ghost.id });
  await request(app).get('/api/jobs').set(auth(ghost.token)).expect(401);
  await request(app).get(`/api/jobs/${ghostJob.body.job.id}`).set(auth(ghost.token)).expect(401);
  await request(app).post('/api/jobs/resume-reparse').set(auth(ghost.token)).send({}).expect(401);

  // Expired access token: 401 everywhere.
  const expired = jwt.sign({ id: owner.id }, process.env.JWT_SECRET, { expiresIn: '-10s' });
  await request(app).get('/api/jobs').set(auth(expired)).expect(401);
  await request(app).get(`/api/jobs/${reparse.body.job.id}`).set(auth(expired)).expect(401);
  await request(app).post('/api/jobs/resume-reparse').set(auth(expired)).send({}).expect(401);
});

// ------------------------------------------------------------------- auth
test('auth: refresh rotation/reuse/concurrent/logout/expiry/CSRF', async () => {
  const u = await register('auth-flow');
  // CSRF: missing header rejected and does NOT consume the token.
  await request(app).post('/api/auth/refresh').set('Cookie', u.cookie).send({}).expect(403);
  await request(app).post('/api/auth/logout').set('Cookie', u.cookie).send({}).expect(403);
  const rotated = await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', u.cookie).send({}).expect(200);
  const cookie2 = (rotated.headers['set-cookie'] || []).find((c) => c.startsWith('hireready_refresh='));
  assert.ok(cookie2 && cookie2 !== u.cookie);
  // Immediate reuse of the rotated token: 401 (grace window, family intact).
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', u.cookie).send({}).expect(401);
  // Logout revokes the family; refresh afterwards fails.
  await request(app).post('/api/auth/logout').set(csrf).set('Cookie', cookie2).send({}).expect(200);
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie2).send({}).expect(401);
  // Logout with no/garbage cookie is a clean 200, not a 500.
  await request(app).post('/api/auth/logout').set(csrf).send({}).expect(200);
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', 'hireready_refresh=garbage').send({}).expect(401);

  // Concurrent refresh: exactly one winner.
  const c = await register('auth-race');
  const [a, b] = await Promise.all([
    request(app).post('/api/auth/refresh').set(csrf).set('Cookie', c.cookie).send({}),
    request(app).post('/api/auth/refresh').set(csrf).set('Cookie', c.cookie).send({}),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 401]);

  // Expired refresh token: 401.
  const e = await register('auth-expired');
  await User.updateOne({ _id: e.id }, { $set: { 'refreshTokens.0.expiresAt': new Date(Date.now() - 1000) } });
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', e.cookie).send({}).expect(401);

  // Tampered / wrong-secret access tokens: 401.
  const forged = jwt.sign({ id: u.id }, 'wrong-secret', { expiresIn: '15m' });
  await request(app).get('/api/auth/me').set(auth(forged)).expect(401);
  await request(app).get('/api/auth/me').set(auth(`${u.token}x`)).expect(401);
});

// ---------------------------------------------------------------- uploads

// --- fixtures -------------------------------------------------------------
function makePdf(lines) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = `BT /F1 12 Tf 50 800 Td ${lines.map((l) => `(${esc(l)}) Tj 0 -16 Td`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n'; const offsets = [];
  objs.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}
function crc32(buf) {
  let table = crc32.table;
  if (!table) { table = crc32.table = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function makeDocx(paragraphs) {
  const files = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
  };
  const chunks = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text); const nameBuf = Buffer.from(name); const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(3, 8); end.writeUInt16LE(3, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}
const RESUME_LINES = ['Test Student', 'Skills', 'React Node.js MongoDB JavaScript Express Git REST',
  'Projects', 'SkillSwap - peer skill exchange platform', 'Built with React Express and JWT authentication',
  'Experience', 'Software Intern built REST APIs', 'Education', 'B.E. Computer Engineering Pune'];
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('uploads: magic/MIME/extension/size/malformed all clean 400/413, no hang', async () => {
  const u = await register('upload');
  const up = () => request(app).post('/api/profile/resume/upload').set(auth(u.token));
  // Valid PDF + DOCX with correct MIME.
  const pdf = await up().attach('resume', makePdf(RESUME_LINES), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(200);
  assert.equal(pdf.body.upload.kind, 'pdf');
  const docx = await up().attach('resume', makeDocx(RESUME_LINES), { filename: 'resume.docx', contentType: DOCX_MIME }).expect(200);
  assert.equal(docx.body.upload.kind, 'docx');
  // Magic bytes lie: text renamed .pdf, PDF renamed .docx, DOCX renamed .pdf.
  await up().attach('resume', Buffer.from('plain text pretending to be a resume with enough length'), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(400);
  await up().attach('resume', makePdf(RESUME_LINES), { filename: 'resume.docx', contentType: DOCX_MIME }).expect(400);
  await up().attach('resume', makeDocx(RESUME_LINES), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(400);
  // MIME mismatch with valid magic bytes.
  const mimeBad = await up().attach('resume', makePdf(RESUME_LINES), { filename: 'resume.pdf', contentType: 'text/plain' }).expect(400);
  assert.match(mimeBad.body.message, /does not match/);
  await up().attach('resume', makeDocx(RESUME_LINES), { filename: 'resume.docx', contentType: 'application/pdf' }).expect(400);
  // Malformed PDF (magic ok, body garbage) and malformed DOCX (PK, no zip).
  const started = Date.now();
  await up().attach('resume', Buffer.from('%PDF-1.4 garbage not really a pdf at all........'), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(400);
  await up().attach('resume', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(200, 7)]), { filename: 'resume.docx', contentType: DOCX_MIME }).expect(400);
  assert.ok(Date.now() - started < 15000, 'malformed files must not hang');
  // Empty file, missing file, wrong field, oversize.
  await up().attach('resume', Buffer.alloc(0), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(400);
  await up().field('projectText', 'x').expect(400);
  await up().attach('file', makePdf(RESUME_LINES), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(400);
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2 * 1024 * 1024 + 1024, 65)]);
  const tooBig = await up().attach('resume', big, { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(413);
  assert.match(tooBig.body.message, /too large/);
  // Unauthenticated upload.
  await request(app).post('/api/profile/resume/upload')
    .attach('resume', makePdf(RESUME_LINES), { filename: 'resume.pdf', contentType: 'application/pdf' }).expect(401);
});

test('uploads: DOCX zip-bomb shape rejected by archive guard (unit)', () => {
  const { validateDocxArchive, validateUploadMeta } = require('../src/routes/profile');
  assert.equal(validateDocxArchive(makeDocx(RESUME_LINES)), null);
  // Forge a central directory claiming a huge uncompressed size.
  const bomb = Buffer.from(makeDocx(RESUME_LINES));
  const cen = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bomb.writeUInt32LE(500 * 1024 * 1024, cen + 24);
  assert.match(validateDocxArchive(bomb), /expands too large/);
  assert.match(validateDocxArchive(Buffer.from('PK\x03\x04junk')), /malformed/);
  assert.equal(validateUploadMeta({ originalname: 'r.pdf', mimetype: 'application/octet-stream' }, 'pdf'), null);
  assert.match(validateUploadMeta({ originalname: 'r.pdf', mimetype: 'image/png' }, 'pdf'), /does not match/);
});

// ------------------------------------------------------------- redis policy
test('redis policy matrix: required vs dev fallback', () => {
  assert.equal(redisRequired({}), false);
  assert.equal(redisRequired({ NODE_ENV: 'development', REDIS_URL: 'redis://x' }), false);
  assert.equal(redisRequired({ NODE_ENV: 'production' }), false);
  assert.equal(redisRequired({ NODE_ENV: 'production', REDIS_URL: 'redis://x' }), true);
  assert.equal(redisRequired({ REDIS_REQUIRED: 'true' }), true);
  assert.equal(redisRequired({ REDIS_REQUIRED: 'false', NODE_ENV: 'production', REDIS_URL: 'redis://x' }), false);
});

test('redis fail-closed: enqueue/cache 503 when required+unavailable, dev fallback works', async () => {
  let ran = 0;
  queue.registerHandler('reliability-probe', async () => { ran += 1; return { ok: true }; });
  const saved = { ...process.env };
  try {
    // Required but not configured.
    process.env.REDIS_REQUIRED = 'true'; delete process.env.REDIS_URL;
    await assert.rejects(() => queue.enqueue('reliability-probe', {}), /REDIS_REQUIRED/);
    await assert.rejects(() => cache.cacheGet('companies'), /REDIS_REQUIRED/);
    assert.equal(ran, 0, 'job must not silently run in-process');
    // Required and configured but unreachable (closed port).
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    process.env.REDIS_CONNECT_TIMEOUT_MS = '500';
    process.env.REDIS_OP_TIMEOUT_MS = '1500';
    await cache.closeCache(); await queue.closeQueue();
    await assert.rejects(() => cache.cacheSet('k', { v: 1 }), /Redis is required/);
    const t0 = Date.now();
    await assert.rejects(() => queue.enqueue('reliability-probe', {}), /Redis/);
    assert.ok(Date.now() - t0 < 10000, 'enqueue must fail fast, not hang');
    assert.equal(ran, 0);
    await cache.closeCache(); await queue.closeQueue();
    // Dev fallback: not required, no Redis -> in-process execution + memory cache.
    delete process.env.REDIS_REQUIRED; delete process.env.REDIS_URL;
    const job = await queue.enqueue('reliability-probe', {});
    assert.equal(job.backend, 'in-process-fallback');
    for (let i = 0; i < 30 && (await queue.getJob(job.id))?.status !== 'completed'; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal((await queue.getJob(job.id)).status, 'completed');
    assert.equal(ran, 1);
    await cache.cacheSet('probe', { v: 2 }, 30);
    assert.deepEqual(await cache.cacheGet('probe'), { v: 2 });
  } finally {
    for (const k of ['REDIS_REQUIRED', 'REDIS_URL', 'REDIS_CONNECT_TIMEOUT_MS', 'REDIS_OP_TIMEOUT_MS']) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    await cache.closeCache(); await queue.closeQueue();
  }
});

// ------------------------------------------------------- health + readiness
test('health liveness vs readiness (mongo ok, redis/runner gating)', async () => {
  const live = await request(app).get('/api/health').expect(200);
  assert.equal(live.body.status, 'ok'); assert.equal(live.body.live, true);
  await request(app).get('/api/health/live').expect(200);
  const ready = await request(app).get('/api/health/readiness').expect(200);
  assert.equal(ready.body.ready, true);
  assert.equal(ready.body.checks.mongo, 'ok');
  assert.equal(ready.body.checks.redis, 'not-configured-fallback');
  assert.equal(ready.body.checks.runner, 'local-child-process-dev');

  // Runner configured but unreachable -> readiness 503, liveness still 200.
  process.env.RUNNER_URL = 'http://127.0.0.1:6398';
  try {
    const notReady = await request(app).get('/api/health/readiness').expect(503);
    assert.equal(notReady.body.ready, false);
    assert.equal(notReady.body.checks.runner, 'unreachable');
    await request(app).get('/api/health').expect(200);
  } finally { delete process.env.RUNNER_URL; }

  // Redis required but missing -> readiness 503.
  process.env.REDIS_REQUIRED = 'true';
  try {
    const notReady = await request(app).get('/api/health/readiness').expect(503);
    assert.equal(notReady.body.checks.redis, 'not-configured');
  } finally { delete process.env.REDIS_REQUIRED; }
});

// ------------------------------------------------------------ logging / CSP
test('logging uses req.path: query string never leaks; CSP headers on API', async () => {
  const lines = [];
  const original = console.log;
  process.env.LOG_IN_TEST = '1';
  console.log = (...a) => lines.push(a.join(' '));
  try {
    const r = await request(app).get('/api/health?token=supersecretvalue&email=a@b.c').expect(200);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['cache-control'], 'no-store');
    await new Promise((res) => setTimeout(res, 50)); // finish handler
  } finally { console.log = original; delete process.env.LOG_IN_TEST; }
  const joined = lines.join('\n');
  assert.ok(!joined.includes('supersecretvalue'), 'query token leaked into logs');
  assert.ok(!joined.includes('a@b.c'), 'query email leaked into logs');
  assert.ok(joined.includes('"path":"/api/health"'), 'path logged without query');
  // 404 body also must not echo the query string.
  const nf = await request(app).get('/api/nope?token=supersecretvalue').expect(404);
  assert.ok(!JSON.stringify(nf.body).includes('supersecretvalue'));
  // Docs page keeps a working (style-only) CSP.
  const docs = await request(app).get('/api/docs').expect(200);
  assert.match(docs.headers['content-security-policy'], /style-src 'unsafe-inline'/);
  assert.match(docs.text, /\/api\/health\/readiness/);
});

// ------------------------------------------------------------------ metrics
test('metrics persist across in-process reset and aggregate instances', async () => {
  const admin = await makeAdmin();
  await request(app).get('/api/health').expect(200);
  observability.recordAi('local-semantic', 100);
  observability.recordCodingRun();
  const beforeReset = await observability.persistedMetricsSnapshot();
  assert.equal(beforeReset.persisted, true);
  assert.ok(beforeReset.requests >= 1 && beforeReset.codingRuns >= 1);
  assert.ok(beforeReset.ai.localCalls >= 1);
  assert.ok(beforeReset.latencyMs.samples >= 1);
  // Simulate restart: in-process counters reset, persisted totals remain.
  observability.resetInProcessMetrics();
  assert.equal(observability.metricsSnapshot().requests, 0);
  const afterReset = await observability.persistedMetricsSnapshot();
  assert.ok(afterReset.requests >= beforeReset.requests, 'persisted requests survive restart');
  assert.ok(afterReset.codingRuns >= beforeReset.codingRuns);
  // A second instance flushing adds to the same global aggregate.
  observability.recordCodingRun();
  await observability.flushMetrics('instance-two');
  const merged = await observability.persistedMetricsSnapshot();
  assert.ok(merged.codingRuns >= afterReset.codingRuns + 1);
  assert.ok(merged.instances >= 2);
  // Admin endpoint serves the persisted view; students are rejected.
  const student = await register('metrics-student');
  await request(app).get('/api/metrics').set(auth(student.token)).expect(403);
  const m = await request(app).get('/api/metrics').set(auth(admin.token)).expect(200);
  assert.equal(m.body.metrics.persisted, true);
  assert.equal(m.body.metrics.scope, 'global-persisted');
});

// ------------------------------------------------------------- rate limits
test('per-user rate limits: AI grading, coding, resume (other user unaffected)', async () => {
  process.env.RATE_LIMIT_ENFORCE_IN_TEST = '1';
  try {
    // Coding run: limit 5/15m per user.
    const coder = await register('rl-coder');
    const bystander = await register('rl-bystander');
    const { problems } = require('../src/data/codingProblems');
    const p = problems[0];
    const code = 'function solution(){ return null; }';
    for (let i = 0; i < 5; i++) {
      await request(app).post('/api/coding/run').set(auth(coder.token))
        .send({ problemId: p.id, code }).expect(200);
    }
    const limited = await request(app).post('/api/coding/run').set(auth(coder.token))
      .send({ problemId: p.id, code }).expect(429);
    assert.match(limited.body.message, /Too many code runs/);
    // Same IP, different account: quota is per-user, not per-IP.
    await request(app).post('/api/coding/run').set(auth(bystander.token))
      .send({ problemId: p.id, code }).expect(200);

    // Resume analysis: limit 10/15m per user.
    const resumer = await register('rl-resume');
    const text = 'React Node MongoDB JavaScript project experience with REST APIs and testing.';
    for (let i = 0; i < 10; i++) {
      await request(app).post('/api/profile/resume').set(auth(resumer.token))
        .send({ resumeText: text, projectText: text }).expect(200);
    }
    await request(app).post('/api/profile/resume').set(auth(resumer.token))
      .send({ resumeText: text, projectText: text }).expect(429);

    // AI grading: limit 5 answers/15m per user.
    const grader = await register('rl-ai');
    const iv = await request(app).post('/api/interviews').set(auth(grader.token))
      .send({ type: 'Technical', questionCount: 10 }).expect(201);
    const id = iv.body.interview.id;
    const answer = 'I would use a hash map because lookup is fast, for example checking the complement in one pass with a clear tradeoff on space.';
    for (let i = 0; i < 5; i++) {
      await request(app).post(`/api/interviews/${id}/answer`).set(auth(grader.token)).send({ answer }).expect(200);
    }
    const aiLimited = await request(app).post(`/api/interviews/${id}/answer`).set(auth(grader.token))
      .send({ answer }).expect(429);
    assert.match(aiLimited.body.message, /Too many answer evaluations/);
  } finally { delete process.env.RATE_LIMIT_ENFORCE_IN_TEST; }
});

// ------------------------------------------------------ deletion + retention
test('delete-my-data erases queued/retained jobs; retention cleanup honours config', async () => {
  const u = await register('delete-me');
  await request(app).post('/api/profile/resume').set(auth(u.token))
    .send({ resumeText: 'React Node MongoDB project experience REST APIs testing deployment.', projectText: 'Built an app.' }).expect(200);
  const iv = await request(app).post('/api/interviews').set(auth(u.token))
    .send({ type: 'Technical', questionCount: 2 }).expect(201);
  const job = await request(app).post('/api/jobs/resume-reparse').set(auth(u.token)).send({}).expect(202);
  await waitJob(u.token, job.body.job.id);
  assert.ok(await Job.findById(job.body.job.id), 'durable job record exists before deletion');

  const del = await request(app).delete('/api/profile/data').set(auth(u.token)).expect(200);
  assert.ok(del.body.deletedInterviews >= 1);
  assert.ok(del.body.deletedJobs >= 1);
  assert.equal(await Job.findById(job.body.job.id), null, 'retained job record erased');
  await request(app).get(`/api/jobs/${job.body.job.id}`).set(auth(u.token)).expect(404);
  const list = await request(app).get('/api/jobs').set(auth(u.token)).expect(200);
  assert.ok(!list.body.jobs.some((j) => j.id === job.body.job.id));
  await request(app).get(`/api/interviews/${iv.body.interview.id}`).set(auth(u.token)).expect(404);

  // Retention: old interview/resume/submission/job removed, fresh kept.
  const old = await register('retention-old');
  const fresh = await register('retention-fresh');
  const oldIv = await Interview.create({ user: old.id, questions: [], answers: [] });
  // Raw collection update: mongoose treats createdAt as immutable.
  await mongoose.connection.collection('interviews').updateOne(
    { _id: oldIv._id }, { $set: { createdAt: new Date(Date.now() - 90 * 86400000) } });
  const freshIv = await Interview.create({ user: fresh.id, questions: [], answers: [] });
  await mongoose.connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(old.id) }, { $set: {
    resumeTextEncrypted: 'v1.old', resumeUpdatedAt: new Date(Date.now() - 90 * 86400000),
    codingAttempts: [{ problemId: 'two-sum', title: 'Two Sum', score: 100, createdAt: new Date(Date.now() - 90 * 86400000), updatedAt: new Date() }],
  } });
  await Job.create({ _id: 'retention-old-job', type: 'benchmark', ownerId: old.id, status: 'completed',
    expiresAt: new Date(Date.now() + 86400000) });
  await mongoose.connection.collection('jobs').updateOne(
    { _id: 'retention-old-job' }, { $set: { createdAt: new Date(Date.now() - 90 * 86400000) } });
  const { runRetentionCleanup } = require('../src/services/retention');
  const r = await runRetentionCleanup({ interviewDays: 30, resumeDays: 30, submissionDays: 30, jobDays: 30 });
  assert.ok(r.interviews >= 1 && r.resumes >= 1 && r.submissions >= 1 && r.jobs >= 1, JSON.stringify(r));
  assert.equal(await Interview.findById(oldIv._id), null);
  assert.ok(await Interview.findById(freshIv._id), 'fresh interview kept');
  const oldUser = await User.findById(old.id);
  assert.equal(oldUser.resumeTextEncrypted, '');
  assert.equal(oldUser.codingAttempts.length, 0);
  assert.equal(await Job.findById('retention-old-job'), null);
  // Disabled retention (0 days) deletes nothing.
  const none = await runRetentionCleanup({ interviewDays: 0, resumeDays: 0, submissionDays: 0, jobDays: 0 });
  assert.deepEqual([none.interviews, none.resumes, none.submissions, none.jobs], [0, 0, 0, 0]);
  assert.ok(await Interview.findById(freshIv._id));
});

// -------------------------------------------------------------- concurrency
test('concurrent + duplicate answers: exactly one wins, retry is 409', async () => {
  const u = await register('concurrent');
  const iv = await request(app).post('/api/interviews').set(auth(u.token))
    .send({ type: 'Technical', questionCount: 5 }).expect(201);
  const id = iv.body.interview.id;
  const qid = iv.body.interview.currentQuestion.id;
  const answer = 'A hash map gives fast complement lookup in one pass, trading space for time, which I verified with tests.';
  const [a, b] = await Promise.all([
    request(app).post(`/api/interviews/${id}/answer`).set(auth(u.token)).send({ answer, questionId: qid }),
    request(app).post(`/api/interviews/${id}/answer`).set(auth(u.token)).send({ answer, questionId: qid }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], `statuses ${a.status}/${b.status}`);
  const after = await Interview.findById(id);
  assert.equal(after.answers.length, 1, 'exactly one answer recorded');
  // Sequential duplicate retry of the same question: 409, no extra answer.
  await request(app).post(`/api/interviews/${id}/answer`).set(auth(u.token))
    .send({ answer, questionId: qid }).expect(409);
  assert.equal((await Interview.findById(id)).answers.length, 1);
  // Answering the actual current question still works.
  const currentQid = after.questions[after.currentIndex].qid;
  await request(app).post(`/api/interviews/${id}/answer`).set(auth(u.token))
    .send({ answer, questionId: currentQid }).expect(200);
  assert.equal((await Interview.findById(id)).answers.length, 2);
});

test('multi-user isolation: report, submission, dashboard; concurrent coding submits', async () => {
  const a = await register('iso-a');
  const b = await register('iso-b');
  const iv = await request(app).post('/api/interviews').set(auth(a.token))
    .send({ type: 'Technical', questionCount: 1 }).expect(201);
  const id = iv.body.interview.id;
  await request(app).post(`/api/interviews/${id}/end`).set(auth(a.token)).send({}).expect(200);
  await request(app).get(`/api/interviews/${id}`).set(auth(b.token)).expect(404);
  await request(app).post(`/api/interviews/${id}/answer`).set(auth(b.token)).send({ answer: 'x'.repeat(50) }).expect(404);
  const listB = await request(app).get('/api/interviews').set(auth(b.token)).expect(200);
  assert.ok(!listB.body.interviews.some((i) => i.id === id));

  const { problems } = require('../src/data/codingProblems');
  const p = problems.find((x) => x.id === 'two-sum') || problems[0];
  const code = 'function solution(nums, target){ const seen = new Map(); for (let i = 0; i < nums.length; i++) { const need = target - nums[i]; if (seen.has(need)) return [seen.get(need), i]; seen.set(nums[i], i); } return []; }';
  // Concurrent submissions from the same account: all recorded, no 500s.
  const submits = await Promise.all([1, 2, 3].map(() => request(app).post('/api/coding/submit')
    .set(auth(a.token)).send({ problemId: p.id, code })));
  assert.deepEqual(submits.map((s) => s.status), [200, 200, 200]);
  const subsA = await request(app).get('/api/coding/submissions').set(auth(a.token)).expect(200);
  assert.equal(subsA.body.pagination.total, 3);
  const submissionId = subsA.body.submissions[0].id;
  await request(app).get(`/api/coding/submissions/${submissionId}`).set(auth(a.token)).expect(200);
  await request(app).get(`/api/coding/submissions/${submissionId}`).set(auth(b.token)).expect(404);
  const subsB = await request(app).get('/api/coding/submissions').set(auth(b.token)).expect(200);
  assert.equal(subsB.body.pagination.total, 0);
  const dashB = await request(app).get('/api/dashboard').set(auth(b.token)).expect(200);
  assert.equal(dashB.body.dashboard.totalInterviews, 0);
  assert.equal(dashB.body.dashboard.codingAttempts, 0);
});

// ------------------------------------------------------------ restart recovery
test('restart while queued/running: in-process jobs recovered from Mongo record', async () => {
  const u = await register('restart');
  // Simulate a crashed process: durable records stuck queued/running,
  // nothing in the in-process cache.
  await Job.create([
    { _id: 'restart-queued-job', type: 'resume-reparse', ownerId: u.id, status: 'queued',
      payload: { userId: u.id }, expiresAt: new Date(Date.now() + 86400000) },
    { _id: 'restart-running-job', type: 'resume-reparse', ownerId: u.id, status: 'running',
      payload: { userId: u.id }, expiresAt: new Date(Date.now() + 86400000) },
  ]);
  const recovered = await queue.recoverJobs();
  assert.ok(recovered >= 2);
  for (const jobId of ['restart-queued-job', 'restart-running-job']) {
    const done = await waitJob(u.token, jobId);
    assert.equal(done.body.job.status, 'completed');
    const record = await Job.findById(jobId);
    assert.equal(record.status, 'completed');
  }
  // Ownership still enforced for recovered jobs.
  const other = await register('restart-other');
  await request(app).get('/api/jobs/restart-queued-job').set(auth(other.token)).expect(404);
});
