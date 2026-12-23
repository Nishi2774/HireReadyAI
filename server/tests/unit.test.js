const { test } = require('node:test');
const assert = require('node:assert/strict');
const { questions } = require('../src/data/questions');
const { problems, publicProblem } = require('../src/data/codingProblems');
const { extractSkills, analyzeProfile } = require('../src/data/skills');
const { scoreAnswer } = require('../src/services/scoring');
const { runTests } = require('../src/services/codingRunner');

test('question bank has >=60 questions across all required topics', () => {
  assert.ok(questions.length >= 60, `got ${questions.length}`);
  const topics = new Set(questions.map((q) => q.topic));
  for (const t of ['DSA', 'JavaScript', 'React', 'Node', 'DBMS', 'OS', 'CN', 'OOP', 'System Design', 'HR', 'Project Viva']) {
    assert.ok(topics.has(t), `missing topic ${t}`);
  }
  for (const q of questions) {
    assert.ok(q.keywords.length >= 3 && q.idealPoints.length >= 2 && q.followUp && q.hint, q.id);
  }
});

test('skill extraction + gaps + readiness', () => {
  const skills = extractSkills('I know JavaScript, React and Node.js with MongoDB. Used Git daily.');
  for (const s of ['JavaScript', 'React', 'Node.js', 'MongoDB', 'Git']) assert.ok(skills.includes(s), s);
  const a = analyzeProfile({ resumeText: 'HTML CSS JavaScript React Git REST', projectText: 'Built a React app with REST APIs and Git, deployed for 200 students with dashboards and testing.', targetRole: 'Frontend' });
  assert.ok(a.matchedSkills.includes('React'));
  assert.ok(a.gaps.includes('TypeScript'));
  assert.ok(a.readinessScore > 40 && a.readinessScore <= 100);
  const empty = analyzeProfile({ resumeText: 'hello world', targetRole: 'DevOps' });
  assert.equal(empty.matchedSkills.length, 0);
  assert.ok(empty.gaps.includes('Docker'));
});

test('scoring: strong answer beats shallow answer', () => {
  const q = questions.find((x) => x.topic === 'JavaScript' && x.question.includes('closure'));
  const strong = scoreAnswer(q, 'A closure is an inner function that remembers its lexical scope and private variables after the outer function returns. For example, in my project I used a closure counter for 3 event handlers because it encapsulates state. The tradeoff is memory retention, however it is cleaner than a global variable.');
  const weak = scoreAnswer(q, 'Closure is a function thing.');
  assert.ok(strong.overall > weak.overall + 25, `${strong.overall} vs ${weak.overall}`);
  assert.ok(strong.scores.technicalDepth >= 50);
  assert.equal(scoreAnswer(q, '').overall, 0);
});

test('coding problems: >=6, hidden tests never in public view', () => {
  assert.ok(problems.length >= 6);
  for (const p of problems) {
    const pub = JSON.stringify(publicProblem(p, { detail: true }));
    assert.ok(!pub.includes('hiddenTests'), p.id);
    assert.ok(p.sampleTests.length >= 1 && p.hiddenTests.length >= 1);
  }
});

test('coding runner: pass, fail, blocked, timeout, missing solution', async () => {
  const twoSum = problems.find((p) => p.id === 'two-sum');
  const good = 'function solution(nums,target){const m=new Map();for(let i=0;i<nums.length;i++){const c=target-nums[i];if(m.has(c))return[m.get(c),i];m.set(nums[i],i);}return[];}';
  const pass = await runTests(twoSum, good, [...twoSum.sampleTests, ...twoSum.hiddenTests]);
  assert.equal(pass.passedCount, pass.total);
  assert.equal(pass.score, 100);

  const fail = await runTests(twoSum, 'function solution(){return [0,0];}', twoSum.sampleTests);
  assert.ok(fail.passedCount < fail.total);

  for (const evil of [
    'function solution(){ return require("fs"); }',
    'function solution(){ return process.env; }',
    'function solution(){ return eval("1+1"); }',
    'function solution(){ return this.constructor; }',
  ]) {
    const r = await runTests(twoSum, evil, twoSum.sampleTests);
    assert.equal(r.passedCount, 0, evil);
    assert.match(r.results[0].error, /not defined|Wrong answer|Error/);
  }

  const loop = await runTests(twoSum, 'function solution(){ while(true){} }', [twoSum.sampleTests[0]]);
  assert.equal(loop.passedCount, 0);
  assert.match(loop.results[0].error, /Time limit/);

  const none = await runTests(twoSum, 'const x = 1;', twoSum.sampleTests);
  assert.match(none.results[0].error, /solution/);
});

test('benchmark inter-rater agreement: agreement % and Cohen kappa', () => {
  const { interRaterAgreement } = require('../src/services/benchmark');
  const a = [{ id: '1', band: 'good' }, { id: '2', band: 'weak' }, { id: '3', band: 'wrong' }, { id: '4', band: 'excellent' }];
  const b = [{ id: '1', band: 'good' }, { id: '2', band: 'weak' }, { id: '3', band: 'weak' }, { id: '4', band: 'excellent' }];
  const r = interRaterAgreement([a, b]);
  assert.equal(r.pairs[0].common, 4);
  assert.equal(r.pairs[0].agreementPct, 75);
  assert.ok(r.pairs[0].cohensKappa > 0.6 && r.pairs[0].cohensKappa < 0.75);
  assert.equal(interRaterAgreement([a]), null);
});
