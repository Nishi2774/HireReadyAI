process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongo; let app; let token; let interviewId;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require('../src/app');
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

const auth = () => ({ Authorization: `Bearer ${token}` });

test('health + docs', async () => {
  const h = await request(app).get('/api/health').expect(200);
  assert.equal(h.body.success, true);
  assert.equal(h.body.status, 'ok');
  assert.equal(h.body.database, 'connected');
  assert.ok(h.body.timestamp && typeof h.body.uptime === 'number');
  const docs = await request(app).get('/api/docs').expect(200);
  assert.match(docs.text, /\/api\/interviews/);
});

test('auth required -> 401, validation -> 400', async () => {
  await request(app).get('/api/auth/me').expect(401);
  await request(app).get('/api/dashboard').expect(401);
  await request(app).post('/api/interviews').send({}).expect(401);
  const bad = await request(app).post('/api/auth/register').send({ name: '', email: 'nope', password: 'x' }).expect(400);
  assert.equal(bad.body.success, false);
  assert.ok(bad.body.message);
});

test('register, duplicate, login invalid, login, me, patch', async () => {
  const reg = await request(app).post('/api/auth/register')
    .send({ name: 'Test Student', email: 'test@hireready.dev', password: 'Secret@123', targetRole: 'Frontend' }).expect(201);
  assert.equal(reg.body.success, true);
  assert.ok(reg.body.token);
  assert.equal(reg.body.user.email, 'test@hireready.dev');
  assert.equal(reg.body.user.targetRole, 'Frontend');
  assert.ok(Array.isArray(reg.body.user.skills));
  token = reg.body.token;

  await request(app).post('/api/auth/register')
    .send({ name: 'Dup', email: 'test@hireready.dev', password: 'Secret@123' }).expect(409);
  await request(app).post('/api/auth/login')
    .send({ email: 'test@hireready.dev', password: 'wrong-password' }).expect(401);
  const login = await request(app).post('/api/auth/login')
    .send({ email: 'test@hireready.dev', password: 'Secret@123' }).expect(200);
  token = login.body.token;

  const me = await request(app).get('/api/auth/me').set(auth()).expect(200);
  assert.equal(me.body.user.name, 'Test Student');
  const patched = await request(app).patch('/api/auth/me').set(auth())
    .send({ name: 'Test S', skills: ['React', 'JavaScript'] }).expect(200);
  assert.equal(patched.body.user.name, 'Test S');
  assert.deepEqual(patched.body.user.skills, ['React', 'JavaScript']);
});

test('resume analysis extracts skills, gaps, readiness; profile persists', async () => {
  await request(app).post('/api/profile/resume').set(auth()).send({}).expect(400);
  const res = await request(app).post('/api/profile/resume').set(auth()).send({
    resumeText: 'Skills: HTML, CSS, JavaScript, React, Git. Built responsive UIs.',
    projectText: 'Built a React dashboard consuming REST APIs, with Git workflow, used by 120 students. Added Jest testing.',
    targetRole: 'Frontend',
  }).expect(200);
  const p = res.body.profile;
  assert.ok(p.extractedSkills.includes('React'));
  assert.ok(p.matchedSkills.includes('JavaScript'));
  assert.ok(p.gaps.includes('TypeScript'));
  assert.ok(p.readinessScore > 0 && p.readinessScore <= 100);
  assert.equal(p.targetRole, 'Frontend');

  const got = await request(app).get('/api/profile').set(auth()).expect(200);
  assert.deepEqual(got.body.profile.gaps, p.gaps);
});

test('questions bank filters, no scoring internals leaked', async () => {
  const all = await request(app).get('/api/questions').expect(200);
  assert.ok(all.body.questions.length >= 60);
  assert.ok(!('keywords' in all.body.questions[0]));
  const react = await request(app).get('/api/questions?topic=React&difficulty=Easy').expect(200);
  assert.ok(react.body.questions.length >= 1);
  assert.ok(react.body.questions.every((q) => q.topic === 'React' && q.difficulty === 'Easy' && q.hint));
  const hr = await request(app).get('/api/questions?role=Data%20Analyst').expect(200);
  assert.ok(hr.body.questions.length >= 1);
});

test('interview flow: create (personalized), shallow answer -> follow-up, complete -> report', async () => {
  await request(app).post('/api/interviews').set(auth()).send({ type: 'Bogus' }).expect(400);
  const created = await request(app).post('/api/interviews').set(auth())
    .send({ role: 'Frontend', type: 'Technical', difficulty: 'Medium', questionCount: 3 }).expect(201);
  const iv = created.body.interview;
  interviewId = iv.id;
  assert.equal(iv.status, 'in_progress');
  assert.equal(iv.totalQuestions, 3);
  assert.equal(iv.currentIndex, 0);
  assert.ok(iv.currentQuestion.question);
  assert.deepEqual(iv.answers, []);

  // Shallow answer triggers a follow-up probe on the same topic.
  const shallow = await request(app).post(`/api/interviews/${interviewId}/answer`).set(auth())
    .send({ answer: 'I do not know much.', timeTakenSec: 10 }).expect(200);
  assert.equal(shallow.body.completed, false);
  assert.ok(shallow.body.feedback.scores);
  assert.ok(Array.isArray(shallow.body.feedback.idealPoints));
  assert.equal(shallow.body.nextQuestion.isFollowUp, true);

  // Answer the rest well; loop until completed (follow-up added one question).
  let last; let guard = 0;
  const goodAnswer = 'First, the core idea is to separate concerns because it keeps the system maintainable. For example, in my project I used React with JavaScript, REST APIs and Git for 120 users, and measured a 40 percent improvement. The tradeoff is extra complexity, however testing with Jest and structured state management made it reliable, so I would keep this approach and improve caching next.';
  do {
    last = await request(app).post(`/api/interviews/${interviewId}/answer`).set(auth())
      .send({ answer: goodAnswer, timeTakenSec: 120 }).expect(200);
    guard += 1;
  } while (!last.body.completed && guard < 10);
  assert.equal(last.body.completed, true);
  assert.equal(last.body.nextQuestion, null);
  const report = last.body.report;
  assert.ok(typeof report.overallScore === 'number');
  for (const k of ['technicalDepth', 'relevance', 'communication', 'confidence']) assert.ok(k in report.categoryScores, k);
  assert.ok(Array.isArray(report.strengths) && Array.isArray(report.gaps));
  assert.ok(report.verdict);
  assert.equal(report.plan30.length, 4);
  assert.ok(report.plan30.every((w) => w.week && w.focus && w.tasks.length >= 2));

  // Answering a completed interview is a 400.
  await request(app).post(`/api/interviews/${interviewId}/answer`).set(auth()).send({ answer: goodAnswer }).expect(400);

  const history = await request(app).get('/api/interviews').set(auth()).expect(200);
  assert.equal(history.body.interviews.length, 1);
  assert.equal(typeof history.body.interviews[0].overallScore, 'number');
  const detail = await request(app).get(`/api/interviews/${interviewId}`).set(auth()).expect(200);
  assert.ok(detail.body.interview.report);
  await request(app).get('/api/interviews/507f1f77bcf86cd799439011').set(auth()).expect(404);
});

test('skip + end early produce a report; coding interview references a problem', async () => {
  const created = await request(app).post('/api/interviews').set(auth())
    .send({ role: 'SDE', type: 'Coding', difficulty: 'Easy', questionCount: 2 }).expect(201);
  assert.ok(created.body.interview.codingProblem?.id);
  assert.equal(created.body.interview.currentQuestion.codingProblemId, created.body.interview.codingProblem.id);
  const id = created.body.interview.id;
  const skipped = await request(app).post(`/api/interviews/${id}/skip`).set(auth()).send({}).expect(200);
  assert.equal(skipped.body.feedback.overall, 0);
  assert.equal(skipped.body.completed, false);
  const ended = await request(app).post(`/api/interviews/${id}/end`).set(auth()).send({}).expect(200);
  assert.equal(ended.body.completed, true);
  assert.ok(ended.body.report.plan30.length === 4);
});

test('coding: list/detail hide hidden tests, run pass/fail, submit saves, malicious blocked', async () => {
  const list = await request(app).get('/api/coding/problems').expect(200);
  assert.ok(list.body.problems.length >= 6);
  assert.ok(!JSON.stringify(list.body).includes('hiddenTests'));
  const detail = await request(app).get('/api/coding/problems/two-sum').expect(200);
  assert.ok(detail.body.problem.sampleTests.length >= 1);
  assert.ok(!('hiddenTests' in detail.body.problem));
  await request(app).get('/api/coding/problems/nope').expect(404);

  const good = 'function solution(nums,target){const m=new Map();for(let i=0;i<nums.length;i++){const c=target-nums[i];if(m.has(c))return[m.get(c),i];m.set(nums[i],i);}return[];}';
  const run = await request(app).post('/api/coding/run').set(auth()).send({ problemId: 'two-sum', code: good }).expect(200);
  assert.equal(run.body.passedCount, run.body.total);
  assert.equal(run.body.score, 100);

  const badRun = await request(app).post('/api/coding/run').set(auth())
    .send({ problemId: 'two-sum', code: 'function solution(){return [9,9];}' }).expect(200);
  assert.ok(badRun.body.passedCount < badRun.body.total);
  assert.ok(badRun.body.results[0].error);

  const evil = await request(app).post('/api/coding/run').set(auth())
    .send({ problemId: 'two-sum', code: 'function solution(){ return process.exit(1); }' }).expect(200);
  assert.equal(evil.body.passedCount, 0);
  assert.match(evil.body.results[0].error, /not defined|Error/);

  await request(app).post('/api/coding/run').set(auth()).send({ problemId: 'two-sum' }).expect(400);
  await request(app).post('/api/coding/run').send({ problemId: 'two-sum', code: good }).expect(401);

  const submit = await request(app).post('/api/coding/submit').set(auth()).send({ problemId: 'two-sum', code: good }).expect(200);
  assert.equal(submit.body.solved, true);
  assert.ok(submit.body.total > run.body.total, 'submit includes hidden tests');
});

test('dashboard + plan reflect activity', async () => {
  const dash = await request(app).get('/api/dashboard').set(auth()).expect(200);
  const d = dash.body.dashboard;
  assert.equal(d.totalInterviews, 2);
  assert.ok(d.avgScore >= 0 && d.bestScore >= d.avgScore);
  assert.equal(d.scoreTrend.length, 2);
  assert.ok(Array.isArray(d.weakTopics) && Array.isArray(d.strongTopics));
  assert.equal(d.codingAttempts, 1);
  assert.equal(d.codingSolved, 1);
  assert.ok(d.readinessScore > 0);

  const plan = await request(app).get('/api/plan').set(auth()).expect(200);
  assert.equal(plan.body.plan.plan30.length, 4);
  assert.equal(plan.body.plan.weeks.length, 4);
  const regen = await request(app).post('/api/plan/generate').set(auth()).send({}).expect(200);
  assert.equal(regen.body.plan.plan30.length, 4);
  assert.ok(regen.body.plan.focusAreas.includes('TypeScript'), 'plan built from profile gaps');
});

test('unknown route -> 404 JSON', async () => {
  const res = await request(app).get('/api/does-not-exist').expect(404);
  assert.equal(res.body.success, false);
});
