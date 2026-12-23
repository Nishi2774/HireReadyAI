// AI evaluation + resume/JD + benchmark: rubrics, paraphrase/partial credit,
// substance/repetition caps, misconception negation, per-dimension benchmark,
// local-vs-LLM harness, resume/JD parsing, structuredProfile encryption.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'evaluation-test-secret-1234567890-ABCD';
delete process.env.OPENAI_API_KEY;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { questions, publicQuestion } = require('../src/data/questions');
const { scoreAnswer, feedbackFor, detectMisconceptions, conceptCredit } = require('../src/services/scoring');
const benchmark = require('../src/services/benchmark');
const { parseStructured, matchJobDescription, classifyJobDescription } = require('../src/services/resumeParser');
const { extractSkills } = require('../src/data/skills');
const { encryptStructuredProfile, decryptStructuredProfile } = require('../src/services/crypto');
const { buildReport } = require('../src/services/report');

let mongo; let app; let token;
const auth = () => ({ Authorization: `Bearer ${token}` });
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require('../src/app');
  const reg = await request(app).post('/api/auth/register')
    .send({ name: 'Eval Student', email: 'eval@hireready.dev', password: 'Secret@123', targetRole: 'Full Stack' })
    .expect(201);
  token = reg.body.token;
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

// --- 1. Rubrics stored with the question bank, returned in feedback ---------
test('every question stores a marking rubric; public view does not leak it', () => {
  assert.ok(questions.length >= 60);
  for (const q of questions) {
    assert.ok(q.rubric, q.id);
    assert.ok(q.rubric.requiredConcepts.length >= 2, q.id);
    assert.ok(Array.isArray(q.rubric.optionalConcepts), q.id);
    assert.ok(Array.isArray(q.rubric.advancedConcepts), q.id);
    assert.ok(Array.isArray(q.rubric.misconceptions), q.id);
    assert.ok(q.rubric.exampleExpectation.length > 20, q.id);
    assert.ok(!('rubric' in publicQuestion(q)), q.id);
    assert.ok(!('keywords' in publicQuestion(q)), q.id);
  }
});

test('feedback returns rubric + assessment (required met/missed, example expectation)', () => {
  const q = questions[0]; // two-sum
  const scored = scoreAnswer(q, 'I use a hash map of seen values and check the complement in one pass.');
  assert.equal(scored.rubric, q.rubric);
  assert.deepEqual(scored.rubricAssessment.requiredMet, ['hash map', 'complement', 'one pass']);
  assert.deepEqual(scored.rubricAssessment.requiredMissed, []);
  assert.equal(scored.rubricAssessment.exampleGiven, false);
  assert.match(scored.rubricAssessment.exampleExpectation, /concrete input/);
  const fb = feedbackFor(q, 'I use a hash map.', scored);
  assert.ok(fb.strengths.some((s) => /required rubric concepts/.test(s)));
  assert.ok(fb.improvements.some((s) => /Marker expectation/.test(s)));
});

// --- 2. Partial credit for alternative explanations -------------------------
test('paraphrased explanation earns concept credit without the keywords', () => {
  const q = questions[0];
  const paraphrase = 'I walk through the array only once and remember the values I have seen in a dictionary. '
    + 'For each number I check whether target minus that number was already seen, so the pair is found '
    + 'in linear time while storing previous values costs extra memory.';
  const scored = scoreAnswer(q, paraphrase);
  assert.deepEqual(scored.missedKeywords, []);
  assert.equal(scored.breakdown.keywordStuffing, false);
  assert.ok(scored.overall >= 50, `paraphrase overall ${scored.overall}`);
});

test('neighbouring ideas earn half credit, absent concepts earn none', () => {
  const lower = ' i keep a map and look for the pair that reaches the target ';
  assert.equal(conceptCredit('hash map', lower, lower), 0.5);
  assert.equal(conceptCredit('complement', lower, lower), 0.5);
  assert.equal(conceptCredit('deadlock', lower, lower), 0);
  const q = questions[0];
  const partial = scoreAnswer(q, 'I keep a map of numbers and look for a pair reaching the target because that avoids checking every combination again and again in nested loops.');
  const absent = scoreAnswer(q, 'I would try every combination because that is the simplest approach to write quickly.');
  assert.ok(partial.breakdown.conceptCoverage > absent.breakdown.conceptCoverage);
  assert.ok(partial.partialKeywords.length >= 1);
});

// --- 3. Long low-substance answers are not rewarded --------------------------
test('long repetitive filler: substance density, repetition, communication cap', () => {
  const q = questions.find((x) => x.topic === 'HR');
  const filler = 'Communication is very important in today\'s world and teamwork is very important '
    + 'for every company and every project and every team. '.repeat(8);
  const scored = scoreAnswer(q, filler);
  assert.equal(scored.breakdown.lowSubstance, true);
  assert.ok(scored.breakdown.repetitionRatio > 0.5, `rep ${scored.breakdown.repetitionRatio}`);
  assert.ok(scored.breakdown.fillerCount >= 3);
  assert.ok(scored.scores.communication <= 45, `comm ${scored.scores.communication}`);
  assert.ok(scored.overall <= 40, `overall ${scored.overall}`);

  const concise = scoreAnswer(q, 'My background is final-year CSE with React and Node.js skills. '
    + 'For example I built SkillSwap for 200 students and owned the real-time chat. '
    + 'My goal is an SDE role where I can grow into owning features end to end.');
  assert.ok(concise.overall > scored.overall + 20, `${concise.overall} vs ${scored.overall}`);
  assert.ok(concise.scores.communication > scored.scores.communication);
});

test('communication is capped relative to technical depth', () => {
  const q = questions.find((x) => x.topic === 'DSA' && x.question.includes('binary search'));
  const fluentEmpty = scoreAnswer(q, 'First, this is a very interesting topic. Second, I have studied '
    + 'it in college and practised many problems. For example, in my project we cared a lot about '
    + 'performance. However, there is a tradeoff in every approach. Therefore, in practice, the result '
    + 'depends on the situation and the approach we choose step by step.');
  assert.ok(fluentEmpty.scores.technicalDepth < 40, `tech ${fluentEmpty.scores.technicalDepth}`);
  assert.ok(fluentEmpty.scores.communication <= fluentEmpty.breakdown.communicationCap);
  assert.ok(fluentEmpty.scores.communication <= 58, `comm ${fluentEmpty.scores.communication}`);
});

// --- 4. Misconception false positives: negation / context --------------------
test('correct negations and refutations are not misconceptions; wrong claims are', () => {
  const correct = [
    'A JWT is not encrypted by default; the payload is readable.',
    'UDP is not reliable and does not guarantee delivery; TCP does.',
    'Unlike UDP, TCP is reliable and ordered.',
    '=== does not coerce types, whereas == does.',
    '=== compares type and value without coercion; == coerces types first.',
    'const does not make an object immutable; you can still change its contents.',
    'A hash map does not always guarantee O(1) lookup; worst case is O(n).',
    'Binary search does not work on an unsorted array; it requires sorted input.',
    'It is a common misconception that JavaScript is multi-threaded.',
    'Some people think let is not hoisted. That is false; it is in the temporal dead zone.',
    'Indexes do not always speed up writes; they slow inserts.',
    'HTTPS does not make a website trustworthy; it only encrypts transport.',
    'You cannot prevent SQL injection by hiding table names; use parameterised queries.',
    'CORS does not protect your API from non-browser clients.',
  ];
  for (const t of correct) assert.deepEqual(detectMisconceptions(t), [], t);
  const wrong = [
    'A JWT is encrypted by default so the payload is secret.',
    'UDP is reliable and guarantees delivery.',
    '=== coerces types before comparing.',
    '== checks type and value.',
    'const makes the object immutable.',
    'const means you cannot change the object contents.',
    'A hash map always guarantees O(1) lookup.',
    'Binary search works on an unsorted array.',
    'Binary search does not need sorted input.',
    'JavaScript is multi-threaded.',
    'let is not hoisted.',
    'Prevent SQL injection by hiding table names.',
  ];
  for (const t of wrong) assert.ok(detectMisconceptions(t).length >= 1, t);
});

test('a correct answer containing trigger words is not score-capped', () => {
  const q = questions.find((x) => x.question.includes('secure a REST'));
  const good = scoreAnswer(q, 'A JWT is not encrypted by default; it is signed and the payload is '
    + 'readable, so I never put secrets in it. I hash passwords with bcrypt, check authorization '
    + 'per resource, validate input, rate limit login, and use HTTPS. For example in my project '
    + 'an admin-only route returned 403 for a normal user, however the tradeoff is more checks per request.');
  assert.deepEqual(good.misconceptions, []);
  assert.ok(good.overall >= 65, `overall ${good.overall}`);
});

// --- clarityAssertiveness rename + alias --------------------------------------
test('clarityAssertiveness is primary, confidence is an identical alias', () => {
  const scored = scoreAnswer(questions[0], 'I use a hash map because checking the complement is fast.');
  assert.equal(typeof scored.scores.clarityAssertiveness, 'number');
  assert.equal(scored.scores.confidence, scored.scores.clarityAssertiveness);
  const report = buildReport({ answers: [
    { topic: 'DSA', overall: 80, scores: { technicalDepth: 80, relevance: 80, communication: 80, clarityAssertiveness: 70, confidence: 70 } },
    { topic: 'DSA', overall: 60, scores: { technicalDepth: 60, relevance: 60, communication: 60, confidence: 50 } }, // legacy record
  ] });
  assert.equal(report.categoryScores.clarityAssertiveness, 60);
  assert.equal(report.categoryScores.confidence, 60);
});

// --- 5/6. Benchmark per-dimension + local-vs-LLM harness ----------------------
test('synthetic benchmark reports per-dimension accuracy; human labels pending', () => {
  const result = benchmark.runBenchmark();
  assert.equal(result.labelSource, 'synthetic');
  assert.equal(result.humanLabels.status, 'pending');
  for (const dim of benchmark.DIMENSIONS) {
    const v = result.perDimension[dim];
    assert.ok(v && v.count === 100, dim);
    assert.ok(v.mae >= 0 && v.correlation > 0.5, `${dim} mae=${v.mae} r=${v.correlation}`);
    assert.ok(v.bandAccuracy > 50, dim);
  }
  assert.ok(result.bandAccuracy >= 90 && result.mae < 8 && result.correlation > 0.85,
    `acc=${result.bandAccuracy} mae=${result.mae} r=${result.correlation}`);
});

test('human labels: per-dimension accuracy only when dimension targets supplied', () => {
  const blind = benchmark.blindDataset();
  assert.ok(blind.every((i) => !('dimensionTargets' in i) && !('band' in i)));
  const withDims = blind.slice(0, 10).map((i) => ({
    id: i.id, band: 'good', target: 60,
    technicalDepth: 60, relevance: 60, communication: 60, clarityAssertiveness: 55,
  }));
  const evaluated = benchmark.evaluateLabels(withDims);
  assert.equal(evaluated.labelSource, 'human');
  assert.equal(evaluated.perDimension.technicalDepth.count, 10);
  assert.equal(evaluated.perDimension.clarityAssertiveness.avgTarget, 55);
  const withoutDims = benchmark.evaluateLabels(blind.slice(0, 10).map((i) => ({ id: i.id, band: 'good' })));
  assert.equal(withoutDims.perDimension, null);
  assert.match(withoutDims.perDimensionNote, /pending/);
  // Legacy confidence key in labels maps to clarityAssertiveness.
  const legacy = benchmark.evaluateLabels(blind.slice(0, 3).map((i) => ({ id: i.id, band: 'good', confidence: 50 })));
  assert.equal(legacy.perDimension.clarityAssertiveness.avgTarget, 50);
});

test('compare harness: LLM unavailable without a key, real metrics with a grader', async () => {
  const noKey = await benchmark.compareEvaluators({});
  assert.equal(noKey.llm.available, false);
  assert.match(noKey.llm.reason, /OPENAI_API_KEY is not set/);
  assert.equal(noKey.agreement, null);
  assert.equal(noKey.labelSource, 'synthetic');
  assert.equal(noKey.humanLabels.status, 'pending');
  assert.ok(noKey.local.perDimension.technicalDepth.mae >= 0);

  const fakeGrader = async () => ({
    scores: { technicalDepth: 70, relevance: 70, communication: 70, clarityAssertiveness: 70 },
    overall: 70,
  });
  const compared = await benchmark.compareEvaluators({ limit: 12, llmGrader: fakeGrader });
  assert.equal(compared.llm.available, true);
  assert.equal(compared.llm.gradedCount, 12);
  assert.ok(compared.llm.perDimension.communication);
  assert.equal(compared.agreement.count, 12);
  assert.ok(compared.agreement.maeBetween >= 0);
  assert.ok(compared.agreement.perDimensionMaeBetween.clarityAssertiveness >= 0);

  const blind = benchmark.blindDataset();
  const human = await benchmark.compareEvaluators({
    labels: blind.slice(0, 4).map((i) => ({ id: i.id, band: 'weak', target: 35 })),
    llmGrader: fakeGrader,
  });
  assert.equal(human.labelSource, 'human');
  assert.equal(human.humanLabels.status, 'supplied');
});

// --- 7. Resume parsing ---------------------------------------------------------
const RESUME = [
  'Nishi Agarwal',
  '## TECHNICAL SKILLS & TOOLS',
  'ReactJS, NodeJS, ECMAScript, Postgres, version control',
  '1. Personal Projects:',
  '• **SkillSwap** (React, Socket.io) — peer skill exchange for 200 students',
  '- Built real-time chat with Socket.io and JWT authentication for 200 users.',
  '- Deployed on Vercel and Render with MongoDB Atlas.',
  '2) hire-ready-ai | Jan 2025 – Mar 2025',
  'AI mock interview coach. Implemented rubric scoring in Node.js because keyword matching was too shallow.',
  'PROJECT: Campus Eats: food ordering app',
  'Developed RESTful APIs with Express and MySQL.',
  'Work History',
  'Software Intern at Frigga Cloud (Jun 2024 – Aug 2024)',
  '- Built REST APIs with Express and PostgreSQL, cutting response time by 30%.',
  '- Wrote unit tests with Jest.',
  'Backend Developer, Acme Labs | 2023 - Present',
  '- Own Node.js services and Docker deployments.',
  'Education',
  'B.E. Computer Engineering, Pune University (2022 - 2026)',
].join('\n');

test('resume: unusual project-title formatting, sections, dates', () => {
  const s = parseStructured(RESUME);
  assert.deepEqual(s.projects.map((p) => p.name), ['SkillSwap', 'hire-ready-ai', 'Campus Eats']);
  assert.match(s.projects[0].description, /peer skill exchange/);
  assert.match(s.projects[0].description, /real-time chat/);
  assert.ok(s.projects[0].tech.includes('React') && s.projects[0].tech.includes('Socket.io'));
  assert.equal(s.projects[1].dates, 'Jan 2025 – Mar 2025');
  assert.ok(s.sectionsFound.includes('skills') && s.sectionsFound.includes('projects'));
  assert.ok(s.education.length >= 1);
});

test('resume: skill synonyms/alt names and evidence sentence per skill', () => {
  const skills = extractSkills('Built MERN apps with ReactJS, NodeJS and ECMAScript; Postgres, '
    + 'k8s, containerisation, RESTful APIs, version control, unit testing');
  for (const expected of ['JavaScript', 'React', 'Node.js', 'Express', 'MongoDB', 'PostgreSQL',
    'Kubernetes', 'Docker', 'REST', 'Git', 'Testing']) {
    assert.ok(skills.includes(expected), expected);
  }
  const s = parseStructured(RESUME);
  const react = s.skills.find((x) => x.skill === 'React');
  assert.ok(react.evidence && react.evidenceSource === 'project', JSON.stringify(react));
  const express = s.skills.find((x) => x.skill === 'Express');
  // Evidence prefers an action sentence over the skills-list line.
  assert.match(express.evidence, /Built REST APIs with Express/);
  assert.ok(s.skills.every((x) => x.evidence), 'every skill has an evidence sentence');
});

test('resume: experience separates title, company, dates, responsibilities', () => {
  const s = parseStructured(RESUME);
  assert.equal(s.experienceEntries.length, 2);
  const [intern, dev] = s.experienceEntries;
  assert.equal(intern.title, 'Software Intern');
  assert.equal(intern.company, 'Frigga Cloud');
  assert.equal(intern.dates.start, '2024-06');
  assert.equal(intern.dates.end, '2024-08');
  assert.equal(intern.dates.current, false);
  assert.ok(intern.responsibilities.some((r) => /cutting response time/.test(r)));
  assert.equal(dev.title, 'Backend Developer');
  assert.equal(dev.company, 'Acme Labs');
  assert.equal(dev.dates.current, true);
  assert.ok(dev.responsibilities.some((r) => /Docker/.test(r)));
});

test('JD: required vs preferred, negation, evidence per skill, weighted readiness', () => {
  const jd = [
    'Requirements:',
    '- Strong experience with ReactJS and NodeJS.',
    '- Must have RESTful APIs and Postgres.',
    'Nice to have:',
    '- Docker and Kubernetes experience is a plus.',
    '- GraphQL preferred.',
    'No Java required for this role.',
    'React (required), Redis (nice to have)',
  ].join('\n');
  const classified = classifyJobDescription(jd);
  for (const s of ['React', 'Node.js', 'REST', 'PostgreSQL']) assert.ok(classified.required.includes(s), s);
  for (const s of ['Docker', 'Kubernetes', 'GraphQL', 'Redis']) assert.ok(classified.preferred.includes(s), s);
  assert.ok(!classified.required.includes('Java') && !classified.preferred.includes('Java'));

  const match = matchJobDescription({ resumeText: RESUME, jobDescription: jd });
  assert.deepEqual(match.missingRequired, []);
  assert.equal(match.requiredReadiness, 100);
  assert.ok(match.preferredReadiness < 100);
  // Weighted: perfect required + partial preferred still scores high.
  assert.ok(match.readinessScore >= 80, `readiness ${match.readinessScore}`);
  const reactEvidence = match.skillEvidence.find((e) => e.skill === 'React');
  assert.equal(reactEvidence.requirement, 'required');
  assert.equal(reactEvidence.matched, true);
  assert.ok(reactEvidence.evidence.length > 0);
  const k8s = match.skillEvidence.find((e) => e.skill === 'Kubernetes');
  assert.equal(k8s.requirement, 'preferred');
  assert.equal(k8s.matched, false);
  assert.ok(match.matchedSkills.includes('React') && match.missingSkills.includes('Kubernetes'));
});

// --- 8. structuredProfile privacy ----------------------------------------------
test('structuredProfile encryption: ciphertext at rest shape, decrypt, idempotent, legacy', () => {
  const profile = {
    projects: [{ name: 'SkillSwap', description: 'SENTINEL-DESC peer exchange', tech: ['React'] }],
    skills: [{ skill: 'React', evidence: 'SENTINEL-EVIDENCE built the UI' }],
    experience: ['SENTINEL-LINE intern'],
    experienceEntries: [{ title: 'Intern', company: 'Acme', responsibilities: ['SENTINEL-RESP built APIs'] }],
    education: ['B.E.'], sectionsFound: ['projects'],
  };
  const enc = encryptStructuredProfile(profile);
  const stored = JSON.stringify(enc);
  assert.ok(!stored.includes('SENTINEL'), stored);
  assert.ok(enc.projects[0].descriptionEncrypted.startsWith('v1.'));
  assert.ok(enc.skills[0].evidenceEncrypted.startsWith('v1.'));
  assert.equal(enc.projects[0].name, 'SkillSwap'); // minimised metadata stays readable
  assert.deepEqual(decryptStructuredProfile(enc), { ...profile, summary: [], certifications: [] });
  assert.deepEqual(encryptStructuredProfile(enc), enc); // idempotent
  // Legacy plaintext profiles pass through decrypt unchanged.
  assert.equal(decryptStructuredProfile(profile).projects[0].description, 'SENTINEL-DESC peer exchange');
});

test('API: ciphertext in DB, owner API decrypts; JD evidence encrypted; feedback has rubric', async () => {
  const resumeText = [
    'Eval Student', 'Skills', 'React Node.js Express MongoDB',
    'Projects', 'SecretProj - SENTINEL-DESC peer exchange platform',
    'Built SENTINEL-EVIDENCE React chat for 200 users with Express.',
    'Experience', 'Software Intern at Acme (Jun 2024 – Aug 2024)',
    '- SENTINEL-RESP built REST APIs with Express.',
    'Education', 'B.E. Computer Engineering',
  ].join('\n');
  const saved = await request(app).post('/api/profile/resume').set(auth())
    .send({ resumeText, projectText: '', targetRole: 'Full Stack' }).expect(200);
  // Owner response is decrypted.
  assert.match(JSON.stringify(saved.body.profile.structuredProfile), /SENTINEL-DESC/);

  const User = require('../src/models/User');
  const stored = await User.findOne({ email: 'eval@hireready.dev' }).lean();
  const storedJson = JSON.stringify(stored.structuredProfile);
  assert.ok(!storedJson.includes('SENTINEL'), storedJson);
  assert.ok(stored.structuredProfile.projects[0].descriptionEncrypted.startsWith('v1.'));
  assert.ok(stored.structuredProfile.skills.some((s) => (s.evidenceEncrypted || '').startsWith('v1.')));

  const fetched = await request(app).get('/api/profile').set(auth()).expect(200);
  assert.match(JSON.stringify(fetched.body.profile.structuredProfile), /SENTINEL-EVIDENCE/);
  assert.match(fetched.body.profile.privacy.stored, /encrypted/);

  const jd = await request(app).post('/api/profile/jd-match').set(auth())
    .send({ jobDescription: 'Requirements: React and Express experience required. Nice to have: Docker is a plus.' })
    .expect(200);
  assert.ok(jd.body.jdAnalysis.requiredSkills.includes('React'));
  assert.ok(jd.body.jdAnalysis.preferredSkills.includes('Docker'));
  assert.ok(jd.body.jdAnalysis.skillEvidence.find((e) => e.skill === 'React').evidence.length > 0);
  const storedAfterJd = await User.findOne({ email: 'eval@hireready.dev' }).lean();
  assert.ok(!JSON.stringify(storedAfterJd.jdAnalysis).includes('SENTINEL'));
  assert.ok(storedAfterJd.jdAnalysis.skillEvidence
    .filter((e) => e.matched)
    .every((e) => (e.evidenceEncrypted || '').startsWith('v1.') && !('evidence' in e)));

  const start = await request(app).post('/api/interviews').set(auth())
    .send({ role: 'Full Stack', type: 'Technical', difficulty: 'Easy', questionCount: 3 }).expect(201);
  assert.ok(!('rubric' in (start.body.interview.currentQuestion || {})));
  const id = start.body.interview.id;
  const ans = await request(app).post(`/api/interviews/${id}/answer`).set(auth())
    .send({ answer: 'First, the core idea works because each step checks the previous result. For example in my project I used it for 200 users and measured the result. However there is a tradeoff, so compared to the alternative I kept it simple.', timeTakenSec: 60 })
    .expect(200);
  assert.ok(ans.body.feedback.rubric.requiredConcepts.length >= 2);
  assert.ok(ans.body.feedback.rubric.exampleExpectation);
  assert.ok(ans.body.feedback.rubricAssessment);
  assert.equal(typeof ans.body.feedback.scores.clarityAssertiveness, 'number');
  assert.equal(ans.body.feedback.scores.confidence, ans.body.feedback.scores.clarityAssertiveness);
});
