process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-1234567890!Ab';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { scoreAnswer } = require('../src/services/scoring');
const { runTests } = require('../src/services/codingRunner');
const { encryptText, decryptText, validateJwtSecret } = require('../src/services/crypto');
const { parseStructured, matchJobDescription, detectUploadKind } = require('../src/services/resumeParser');
const { problems } = require('../src/data/codingProblems');

let mongo; let app; let token;
const auth = () => ({ Authorization: `Bearer ${token}` });
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require('../src/app');
  const reg = await request(app).post('/api/auth/register')
    .send({ name: 'Improve Student', email: 'improve@hireready.dev', password: 'Secret@123', targetRole: 'Full Stack' }).expect(201);
  token = reg.body.token;
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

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
const RESUME_LINES = ['Nishi Agarwal', 'Skills', 'React Node.js MongoDB JavaScript Express Git REST',
  'Projects', 'SkillSwap - peer skill exchange platform', 'Built with React Express Socket.io and JWT authentication',
  'Experience', 'Software Intern built REST APIs', 'Education', 'B.E. Computer Engineering Pune'];

// --- unit: semantic scoring ------------------------------------------------
test('semantic scoring: long keyword-stuffed WRONG answer scores low', () => {
  const q = { keywords: ['hash map', 'complement', 'one pass', 'o(n)', 'space'] };
  const wrong = 'Hash map complement one pass O(n) space. A hash map always guarantees O(1) lookup because hash map complement one pass space. '.repeat(5);
  const scored = scoreAnswer(q, wrong);
  assert.ok(scored.overall <= 42, `overall ${scored.overall}`);
  assert.ok(scored.misconceptions.length >= 1);
  assert.equal(scored.breakdown.keywordStuffing, true);
  const good = scoreAnswer(q, 'First I use a hash map of seen values because checking the complement, target minus the current number, is fast. For example in my project this became one pass with O(n) time. The tradeoff is O(n) space, however it beats nested loops.');
  assert.ok(good.overall >= 70, `good ${good.overall}`);
});

test('crypto: AES-GCM roundtrip, tamper fails, JWT strength validation', () => {
  const { ciphertext } = encryptText('secret resume text');
  assert.ok(!ciphertext.includes('secret resume'));
  assert.equal(decryptText(ciphertext), 'secret resume text');
  const parts = ciphertext.split('.'); parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1);
  assert.equal(decryptText(parts.join('.')), '');
  assert.equal(validateJwtSecret({ JWT_SECRET: 'short' }).ok, false);
  assert.equal(validateJwtSecret({ JWT_SECRET: 'change-me-please-this-is-long-enough-123!' }).ok, false);
  assert.equal(validateJwtSecret({ JWT_SECRET: 'A7f!kQ9zX2mP8vR4tY6wE3uI0oS5dG1h' }).ok, true);
});

test('structured resume + JD match + magic bytes', () => {
  const s = parseStructured(RESUME_LINES.join('\n'));
  assert.ok(s.projects.some((p) => p.name === 'SkillSwap'));
  assert.ok(s.skills.some((x) => x.skill === 'React' && x.evidence));
  assert.ok(s.education.length >= 1);
  const jd = matchJobDescription({ resumeText: RESUME_LINES.join('\n'), jobDescription: 'We need React, TypeScript, Docker, SQL and REST experience for this role.' });
  assert.ok(jd.matchedSkills.includes('React'));
  assert.ok(jd.missingSkills.includes('Docker'));
  assert.equal(detectUploadKind(makePdf(['hi']), 'r.pdf'), 'pdf');
  assert.equal(detectUploadKind(makeDocx(['hi']), 'r.docx'), 'docx');
  assert.equal(detectUploadKind(Buffer.from('not a pdf'), 'r.pdf'), null);
});

test('sandbox isolation: attacks, loop, memory, hidden redaction', async () => {
  const twoSum = problems.find((p) => p.id === 'two-sum');
  const attacks = [
    "function solution(){ return require('fs').readFileSync('/etc/passwd','utf8'); }",
    'function solution(){ return process.env.JWT_SECRET; }',
    "function solution(){ return require('child_process').execSync('id').toString(); }",
    'function solution(){ return this.constructor.constructor("return process")().env; }',
    'function solution(){ return fetch("https://example.com"); }',
  ];
  for (const code of attacks) {
    const r = await runTests(twoSum, code, [twoSum.sampleTests[0]]);
    assert.equal(r.passedCount, 0, code);
    assert.ok(!JSON.stringify(r).includes('root:'), 'no /etc/passwd leak');
  }
  const loop = await runTests(twoSum, 'function solution(){ while(true){} }', [twoSum.sampleTests[0]]);
  assert.match(loop.results[0].error, /Time limit/);
  const mem = await runTests(twoSum, 'function solution(){ const a=[]; while(true) a.push(new Array(1000000).fill(1)); }', [twoSum.sampleTests[0]]);
  assert.equal(mem.passedCount, 0);
  const hidden = await runTests(twoSum, 'function solution(){ return [9,9]; }', twoSum.hiddenTests, { reveal: false });
  assert.ok(hidden.results.every((r) => r.hidden && !('input' in r) && !('expected' in r)));
});

// --- API: upload, JD, company adaptive, analytics, delete -------------------
test('PDF + DOCX upload, fake file rejected, JD match, encrypted at rest', async () => {
  const pdf = await request(app).post('/api/profile/resume/upload').set(auth())
    .attach('resume', makePdf(RESUME_LINES), 'resume.pdf').expect(200);
  assert.equal(pdf.body.upload.kind, 'pdf');
  assert.ok(pdf.body.profile.extractedSkills.includes('React'));
  assert.ok(pdf.body.profile.structuredProfile.projects.some((p) => p.name === 'SkillSwap'));
  assert.ok(pdf.body.profile.privacy.stored.includes('encrypted'));

  const docx = await request(app).post('/api/profile/resume/upload').set(auth())
    .attach('resume', makeDocx(RESUME_LINES), 'resume.docx').expect(200);
  assert.equal(docx.body.upload.kind, 'docx');
  assert.ok(docx.body.profile.extractedSkills.includes('MongoDB'));

  await request(app).post('/api/profile/resume/upload').set(auth())
    .attach('resume', Buffer.from('plain text pretending'), 'resume.pdf').expect(400);

  const User = require('../src/models/User');
  const stored = await User.findOne({ email: 'improve@hireready.dev' });
  assert.ok(stored.resumeTextEncrypted.startsWith('v1.'));
  assert.ok(!stored.resumeTextEncrypted.includes('SkillSwap'));

  const jd = await request(app).post('/api/profile/jd-match').set(auth())
    .send({ jobDescription: 'Looking for React, Node.js, TypeScript, Docker and SQL experience in a product team.' }).expect(200);
  assert.ok(jd.body.jdAnalysis.matchedSkills.includes('React'));
  assert.ok(jd.body.jdAnalysis.missingSkills.includes('Docker'));
});

test('company interview: pattern, personalised project Q, adaptive level, breakdown', async () => {
  const companies = await request(app).get('/api/companies').expect(200);
  assert.ok(companies.body.companies.some((c) => c.id === 'Amazon'));
  const start = await request(app).post('/api/interviews').set(auth())
    .send({ role: 'Full Stack', type: 'Mixed', difficulty: 'Medium', questionCount: 5, company: 'Amazon' }).expect(201);
  assert.equal(start.body.interview.company, 'Amazon');
  assert.match(start.body.interviewerMessage, /Amazon/);
  assert.match(start.body.interview.currentQuestion.question, /SkillSwap/);
  const id = start.body.interview.id;
  const strong = 'In SkillSwap the architecture is React client, Express API and MongoDB database because document data fit the exchange model. For example I owned JWT authentication and Socket.io chat, and testing covered the full workflow end to end. The tradeoff was eventual consistency in chat, however verification with two accounts proved delivery, and my contribution was the auth and real-time layer.';
  const ans = await request(app).post(`/api/interviews/${id}/answer`).set(auth())
    .send({ answer: strong, timeTakenSec: 95 }).expect(200);
  assert.ok(ans.body.feedback.breakdown);
  assert.equal(ans.body.feedback.provider, 'local-semantic');
  assert.match(ans.body.feedback.disclosure, /not sent/);
  assert.ok(ans.body.adaptiveLevel >= start.body.interview.adaptiveLevel);
  assert.ok(ans.body.interviewerMessage);
  await request(app).post(`/api/interviews/${id}/end`).set(auth()).send({}).expect(200);

  const dash = await request(app).get('/api/dashboard').set(auth()).expect(200);
  assert.ok(Array.isArray(dash.body.dashboard.topicMastery));
  assert.ok(Array.isArray(dash.body.dashboard.companyReadiness));
  assert.ok(dash.body.dashboard.companyReadiness.some((c) => c.company === 'TCS'));
  assert.ok(dash.body.dashboard.avgTimePerQuestionSec >= 0);
});

test('delete my data erases profile + interviews, account remains', async () => {
  const del = await request(app).delete('/api/profile/data').set(auth()).expect(200);
  assert.ok(del.body.deletedInterviews >= 1);
  const profile = await request(app).get('/api/profile').set(auth()).expect(200);
  assert.equal(profile.body.profile.resumeText, '');
  assert.deepEqual(profile.body.profile.extractedSkills, []);
  const list = await request(app).get('/api/interviews').set(auth()).expect(200);
  assert.equal(list.body.interviews.length, 0);
  await request(app).get('/api/auth/me').set(auth()).expect(200);
});

test('refresh rotation + revoke, RBAC metrics, benchmark, jobs, submissions', async () => {
  const login = await request(app).post('/api/auth/login')
    .send({ email: 'improve@hireready.dev', password: 'Secret@123' }).expect(200);
  assert.ok(!('refreshToken' in login.body), 'refresh token must not be in body');
  const cookie1 = (login.headers['set-cookie'] || []).find((c) => c.startsWith('hireready_refresh='));
  assert.ok(cookie1 && /HttpOnly/i.test(cookie1), 'HttpOnly refresh cookie set');
  const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
  await request(app).post('/api/auth/refresh').set('Cookie', cookie1).send({}).expect(403); // no CSRF header
  const rotated = await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie1).send({}).expect(200);
  assert.ok(rotated.body.token);
  const cookie2 = (rotated.headers['set-cookie'] || []).find((c) => c.startsWith('hireready_refresh='));
  assert.ok(cookie2 && cookie2 !== cookie1, 'cookie rotated');
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie1).send({}).expect(401); // reuse rejected
  await request(app).post('/api/auth/logout').set(csrf).set('Cookie', cookie2).send({}).expect(200);
  await request(app).post('/api/auth/refresh').set(csrf).set('Cookie', cookie2).send({}).expect(401);

  // Student cannot read admin metrics; admin can
  await request(app).get('/api/metrics').set(auth()).expect(403);
  const User = require('../src/models/User');
  await User.create({ name: 'Admin', email: 'admin-test@hireready.dev', password: 'Admin@123', role: 'admin' });
  const adminLogin = await request(app).post('/api/auth/login')
    .send({ email: 'admin-test@hireready.dev', password: 'Admin@123' }).expect(200);
  assert.equal(adminLogin.body.user.role, 'admin');
  const metrics = await request(app).get('/api/metrics')
    .set({ Authorization: `Bearer ${adminLogin.body.token}` }).expect(200);
  assert.ok(metrics.body.metrics.latencyMs);
  assert.ok('ai' in metrics.body.metrics);

  const bench = await request(app).get('/api/benchmark').expect(200);
  assert.equal(bench.body.benchmark.count, 100);
  assert.ok(bench.body.benchmark.bandAccuracy >= 80, `bandAccuracy ${bench.body.benchmark.bandAccuracy}`);
  assert.ok(bench.body.benchmark.perBand.wrong.avgPredicted <= 25, `wrong avg ${bench.body.benchmark.perBand.wrong.avgPredicted}`);
  assert.ok(bench.body.benchmark.perBand.weak.avgPredicted >= 25, `weak avg ${bench.body.benchmark.perBand.weak.avgPredicted}`);
  assert.ok(bench.body.benchmark.mae < 8, `mae ${bench.body.benchmark.mae}`);
  assert.ok(bench.body.benchmark.confusion && bench.body.benchmark.perClass);

  const job = await request(app).post('/api/jobs/resume-reparse').set(auth()).send({}).expect(202);
  let status;
  for (let i = 0; i < 20; i++) {
    const poll = await request(app).get(`/api/jobs/${job.body.job.id}`).set(auth()).expect(200);
    status = poll.body.job.status;
    if (status === 'completed' || status === 'failed') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(status, 'completed');

  // Coding submission history + report, hidden tests redacted
  const good = 'function solution(nums,target){const m=new Map();for(let i=0;i<nums.length;i++){const c=target-nums[i];if(m.has(c))return[m.get(c),i];m.set(nums[i],i);}return[];}';
  const submit = await request(app).post('/api/coding/submit').set(auth())
    .send({ problemId: 'two-sum', code: good }).expect(200);
  assert.equal(submit.body.solved, true);
  assert.ok(submit.body.results.some((r) => r.hidden && !('expected' in r)));
  const history = await request(app).get('/api/coding/submissions?page=1&limit=10').set(auth()).expect(200);
  assert.ok(history.body.submissions.length >= 1);
  assert.ok(history.body.pagination.total >= 1);
  const report = await request(app).get(`/api/coding/submissions/${history.body.submissions[0].id}`).set(auth()).expect(200);
  assert.ok(report.body.submission.code.includes('solution'));
  assert.ok(Array.isArray(report.body.submission.results));

  const page = await request(app).get('/api/questions?page=1&limit=5').expect(200);
  assert.equal(page.body.questions.length, 5);
  assert.ok(page.body.pagination.total >= 60);
});
