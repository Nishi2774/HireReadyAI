const router = require('express').Router();
const Interview = require('../models/Interview');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, badRequest } = require('../middleware/error');
const { questions, buildRubric } = require('../data/questions');
const { problems } = require('../data/codingProblems');
const { normalizeRole } = require('../data/skills');
const { evaluateAnswer } = require('../services/aiProvider');
const { buildReport } = require('../services/report');
const { COMPANIES, normalizeCompany } = require('../data/companies');
const { decryptText } = require('../services/crypto');
const crypto = require('node:crypto');
const { perUserLimiter } = require('../middleware/rateLimit');
// Stricter per-user limit: each answer may call the external AI grader.
const aiLimiter = perUserLimiter({
  envName: 'RATE_LIMIT_AI_PER_15M', limit: 60,
  message: 'Too many answer evaluations. Please retry shortly.',
});

const TYPES = ['Technical', 'Project Viva', 'HR', 'Coding', 'Mixed'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const shuffle = (arr) => [...arr].sort(() => Math.random() - 0.5);

function snapshot(q, extra = {}) {
  return {
    qid: q.id, question: q.question, topic: q.topic, difficulty: q.difficulty, type: q.type,
    hint: q.hint, keywords: q.keywords, idealPoints: q.idealPoints, followUp: q.followUp,
    rubric: q.rubric || buildRubric(q),
    isFollowUp: false, isPersonalized: false, codingProblemId: null, ...extra,
  };
}

function personalizedQuestions(user, type) {
  if (!['Technical', 'Project Viva', 'Mixed'].includes(type)) return [];
  const out = [];
  const projects = user.structuredProfile?.projects || [];
  for (const proj of projects.slice(0, 2)) {
    const tech = (proj.tech || []).slice(0, 3).join(', ') || 'your stack';
    out.push(snapshot({
      id: `personal-project-${proj.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      question: `In your project ${proj.name} (${tech}), walk me through the architecture, your exact contribution, one hard tradeoff, and how you verified it works.`,
      topic: 'Project Viva', difficulty: 'Medium', type: 'Project Viva',
      hint: `Name your role in ${proj.name}, a concrete decision, and evidence it worked.`,
      keywords: ['architecture', 'tradeoff', 'testing', 'contribution', ...(proj.tech || []).map((t) => t.toLowerCase())].slice(0, 7),
      idealPoints: [`Clear architecture/data flow for ${proj.name}`, 'Your exact contribution vs teammates', 'A real tradeoff and how you verified end to end'],
      followUp: `What breaks first in ${proj.name} if 10,000 users join, and how would you fix it?`,
    }, { isPersonalized: true }));
  }
  const skills = (user.extractedSkills?.length ? user.extractedSkills : user.skills) || [];
  for (const skill of skills.slice(0, 2)) {
    if (out.length >= 2) break;
    out.push(snapshot({
      id: `personal-${skill.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      question: `You mentioned ${skill} in your profile. Explain how you actually used ${skill} in a project, one tradeoff you faced, and what you would improve.`,
      topic: 'Project Viva', difficulty: 'Medium', type: 'Project Viva',
      hint: `Name the project, your role, and a concrete ${skill} decision.`,
      keywords: [skill.toLowerCase(), 'project', 'tradeoff', 'example', 'improve'],
      idealPoints: [`Concrete project where ${skill} was used`, 'A real tradeoff or limitation faced', 'What you would improve next time'],
      followUp: `What was the hardest ${skill} problem you debugged, and how did you find the root cause?`,
    }, { isPersonalized: true }));
  }
  const projectText = decryptText(user.projectTextEncrypted);
  if (!out.length && projectText.trim().length >= 30) {
    const snippet = projectText.trim().replace(/\s+/g, ' ').slice(0, 140);
    out.push(snapshot({
      id: 'personal-project',
      question: `Based on your project ("${snippet}..."), walk me through the architecture, your exact contribution, and how you verified it works.`,
      topic: 'Project Viva', difficulty: 'Medium', type: 'Project Viva',
      hint: 'Architecture, your ownership, testing/verification.',
      keywords: ['architecture', 'api', 'database', 'testing', 'contribution'],
      idealPoints: ['Clear architecture and data flow', 'Your exact contribution vs teammates', 'How you tested/verified end to end'],
      followUp: 'What breaks first if 10,000 users join, and how would you fix it?',
    }, { isPersonalized: true }));
  }
  return out;
}

function selectQuestions(user, { role, type, difficulty, questionCount, company = 'General' }) {
  const roleMatch = (q) => q.roles.some((r) => r.toLowerCase() === role.toLowerCase());
  let pool = questions.filter(roleMatch);
  if (type === 'HR') pool = pool.filter((q) => q.topic === 'HR');
  else if (type === 'Project Viva') pool = pool.filter((q) => q.topic === 'Project Viva');
  else if (type === 'Coding') pool = pool.filter((q) => q.topic === 'DSA' || q.type === 'Coding');
  else if (type === 'Technical') pool = pool.filter((q) => !['HR', 'Project Viva'].includes(q.topic));
  // Mixed: whole role pool.
  if (pool.length < questionCount) pool = [...pool, ...questions.filter((q) => !pool.includes(q))];

  const focus = COMPANIES[company]?.focus || {};
  const weighted = (arr) => shuffle(arr).sort((a, b) => (focus[b.topic] || 0) - (focus[a.topic] || 0));
  const exact = weighted(pool.filter((q) => q.difficulty === difficulty));
  const rest = weighted(pool.filter((q) => q.difficulty !== difficulty));
  // Prefer topic variety: round-robin by topic within the exact-difficulty set.
  const picked = [];
  const seenTopics = new Set();
  for (const q of [...exact, ...rest]) {
    if (picked.length >= questionCount) break;
    if (seenTopics.has(q.topic) && picked.length < questionCount - 1 && exact.length > questionCount) continue;
    picked.push(q); seenTopics.add(q.topic);
  }
  for (const q of [...exact, ...rest]) {
    if (picked.length >= questionCount) break;
    if (!picked.includes(q)) picked.push(q);
  }

  let selected = picked.slice(0, questionCount).map((q) => snapshot(q));
  // Personalize: swap in up to 2 profile-based questions (keep total count).
  const personal = personalizedQuestions(user, type).slice(0, Math.min(2, questionCount));
  if (personal.length && questionCount >= 3) {
    selected = [...personal, ...selected.slice(0, questionCount - personal.length)];
  }
  return selected;
}

async function loadOwnInterview(req, res) {
  const interview = await Interview.findOne({ _id: req.params.id, user: req.user._id }).catch(() => null);
  if (!interview) { res.status(404).json({ success: false, message: 'Interview not found.' }); return null; }
  return interview;
}

// Atomic per-interview claim: exactly one concurrent answer/skip/end
// proceeds; the rest get 409 instead of double-answering a question or
// version-conflicting into a 500. Stale locks (crashed request) expire.
const LOCK_TTL_MS = Number(process.env.INTERVIEW_LOCK_TTL_MS || 60000);
async function claimInterview(req, res) {
  const token = crypto.randomUUID();
  const staleBefore = new Date(Date.now() - LOCK_TTL_MS);
  const claimed = await Interview.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id, status: 'in_progress',
      $or: [{ 'processingLock.token': null }, { 'processingLock.at': { $lt: staleBefore } }, { processingLock: { $exists: false } }] },
    { $set: { 'processingLock.token': token, 'processingLock.at': new Date() } },
    { new: true },
  ).catch(() => null);
  if (claimed) { claimed._lockToken = token; return claimed; }
  const existing = await loadOwnInterview(req, res);
  if (!existing) return null; // 404 already sent
  if (existing.status === 'completed') {
    res.status(400).json({ success: false, message: 'This interview is already completed.' });
    return null;
  }
  res.status(409).json({ success: false, message: 'Another submission for this interview is in progress. Please retry in a moment.' });
  return null;
}
async function releaseClaim(interview) {
  if (!interview?._lockToken) return;
  await Interview.updateOne(
    { _id: interview._id, 'processingLock.token': interview._lockToken },
    { $set: { 'processingLock.token': null, 'processingLock.at': null } },
  ).catch(() => {});
  interview._lockToken = null;
}
function clearClaimOnSave(interview) {
  interview.processingLock = { token: null, at: null };
  interview._lockToken = null;
}

async function completeInterview(interview) {
  clearClaimOnSave(interview);
  interview.status = 'completed';
  interview.completedAt = new Date();
  interview.report = buildReport(interview);
  await interview.save();
  return interview.report;
}

router.use(requireAuth);

router.post('/', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const role = normalizeRole(body.role || req.user.targetRole);
  const typeMap = { technical: 'Technical', behavioral: 'HR', hr: 'HR', mixed: 'Mixed', coding: 'Coding', 'project viva': 'Project Viva' };
  const rawType = typeof body.type === 'string' ? (typeMap[body.type.toLowerCase()] || body.type) : body.type;
  const type = TYPES.includes(rawType) ? rawType : (body.type ? null : 'Mixed');
  if (!type) throw badRequest(`type must be one of: ${TYPES.join(', ')}`);
  const rawDiff = typeof body.difficulty === 'string' ? body.difficulty[0].toUpperCase() + body.difficulty.slice(1).toLowerCase() : body.difficulty;
  const difficulty = DIFFICULTIES.includes(rawDiff) ? rawDiff : (body.difficulty ? null : 'Medium');
  const company = normalizeCompany(body.company);
  if (!difficulty) throw badRequest(`difficulty must be one of: ${DIFFICULTIES.join(', ')}`);
  let questionCount = Number(body.questionCount ?? 5);
  if (!Number.isFinite(questionCount) || questionCount < 1 || questionCount > 20) throw badRequest('questionCount must be between 1 and 20.');
  questionCount = Math.round(questionCount);

  const selected = selectQuestions(req.user, { role, type, difficulty, questionCount, company });
  let codingProblem = null;
  if (type === 'Coding') {
    const pool = problems.filter((p) => p.difficulty === difficulty);
    const problem = (pool.length ? pool : problems)[Math.floor(Math.random() * (pool.length ? pool.length : problems.length))];
    codingProblem = { id: problem.id, title: problem.title, difficulty: problem.difficulty, topic: problem.topic };
    if (selected[0]) selected[0].codingProblemId = problem.id;
  }
  const bias = COMPANIES[company]?.difficultyBias || 0;
  const baseLevel = difficulty === 'Easy' ? 2 : difficulty === 'Hard' ? 4 : 3;
  const interview = await Interview.create({
    user: req.user._id, role, company, type, difficulty, questions: selected, codingProblem,
    adaptiveLevel: Math.max(1, Math.min(5, baseLevel + bias)),
    interviewerLog: [`Welcome! This is a ${company} style ${type} interview (${COMPANIES[company].style}). Rounds: ${COMPANIES[company].rounds.join(' -> ')}. Difficulty adapts to your answers.`],
  });
  res.status(201).json({ success: true, interview: interview.toPublic(),
    interviewerMessage: interview.interviewerLog[0], companyPattern: COMPANIES[company] });
}));

router.get('/', asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const total = await Interview.countDocuments({ user: req.user._id });
  const list = await Interview.find({ user: req.user._id }).sort({ createdAt: -1 })
    .skip((page - 1) * limit).limit(limit);
  res.json({
    success: true,
    interviews: list.map((i) => ({
      id: i._id.toString(), role: i.role, company: i.company || 'General', adaptiveLevel: i.adaptiveLevel || 3, type: i.type, difficulty: i.difficulty,
      status: i.status, totalQuestions: i.questions.length, answeredCount: i.answers.length,
      overallScore: i.report?.overallScore ?? null, createdAt: i.createdAt, completedAt: i.completedAt,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const interview = await loadOwnInterview(req, res);
  if (!interview) return;
  res.json({ success: true, interview: interview.toPublic({ full: true }) });
}));

router.post('/:id/answer', aiLimiter, asyncHandler(async (req, res) => {
  const { answer, timeTakenSec = 0 } = req.body || {};
  if (typeof answer !== 'string' || !answer.trim()) throw badRequest('answer is required. Use skip if you want to pass.');
  if (answer.length > 10000) throw badRequest('Answer is too long (max 10000 characters).');
  const interview = await claimInterview(req, res);
  if (!interview) return;
  const current = interview.questions[interview.currentIndex];
  if (!current) { await releaseClaim(interview); throw badRequest('No current question.'); }
  // Duplicate/stale submission guard: clients may send the question id
  // they are answering (questionId/qid/expectedQuestionId). A retry of an
  // already-answered question is a 409, not an answer to the next one.
  const expectedQid = req.body?.questionId || req.body?.qid || req.body?.expectedQuestionId;
  if (expectedQid && String(expectedQid) !== current.qid) {
    await releaseClaim(interview);
    return res.status(409).json({ success: false, message: 'That question was already answered (duplicate or stale submission).' });
  }
  let feedback;
  try { feedback = await evaluateAnswer(current, answer); }
  catch (err) { await releaseClaim(interview); throw err; }
  interview.answers.push({
    qid: current.qid, question: current.question, topic: current.topic, answer,
    timeTakenSec: Number(timeTakenSec) || 0, skipped: false, isFollowUp: !!current.isFollowUp,
    scores: feedback.scores, overall: feedback.overall,
    strengths: feedback.strengths, improvements: feedback.improvements, idealPoints: feedback.idealPoints,
    misconceptions: feedback.misconceptions || [], breakdown: feedback.breakdown || null,
    provider: feedback.provider, difficulty: current.difficulty, evidence: feedback.evidence || [],
    rubric: feedback.rubric || null, rubricAssessment: feedback.rubricAssessment || null,
  });

  // Follow-up logic: shallow answer -> probe the same topic once per question
  // (max follow-ups = original question count), inserted as the next question.
  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  const shallow = feedback.overall < 40 || words < 15;
  const maxFollowUps = Math.max(1, interview.questions.filter((q) => !q.isFollowUp).length);
  let isFollowUpNext = false;
  if (shallow && !current.isFollowUp && current.followUp && interview.followUpsUsed < maxFollowUps) {
    const quote = (feedback.evidence?.[0]?.quote || answer.trim().split(/(?<=[.!?])\s+/)[0] || '').slice(0, 120);
    const contextQ = feedback.misconceptions?.length
      ? `You said: "${quote}" — that contains a misconception (${feedback.misconceptions[0]}) Can you correct it and explain why?`
      : `You mentioned "${quote}" — ${current.followUp}`;
    interview.questions.splice(interview.currentIndex + 1, 0, {
      ...current.toObject(), qid: `${current.qid}-followup`,
      question: contextQ, isFollowUp: true, isPersonalized: false,
      hint: 'Go deeper: give a concrete example and the reasoning behind it.',
    });
    interview.followUpsUsed += 1;
    isFollowUpNext = true;
  }

  // Adaptive difficulty: strong -> harder next, weak -> easier next.
  const prevLevel = interview.adaptiveLevel || 3;
  if (feedback.overall >= 75) interview.adaptiveLevel = Math.min(5, prevLevel + 1);
  else if (feedback.overall < 40) interview.adaptiveLevel = Math.max(1, prevLevel - 1);
  const levelDiff = interview.adaptiveLevel <= 2 ? 'Easy' : interview.adaptiveLevel >= 4 ? 'Hard' : 'Medium';
  interview.currentIndex += 1;
  // Swap the upcoming (non-follow-up) question for one at the adapted level.
  const upcoming = interview.questions[interview.currentIndex];
  if (upcoming && !upcoming.isFollowUp && upcoming.difficulty !== levelDiff) {
    const used = new Set(interview.questions.map((q) => q.qid));
    const replacement = shuffle(questions.filter((q) => q.difficulty === levelDiff && !used.has(q.id)
      && (q.topic === upcoming.topic || (COMPANIES[interview.company]?.focus || {})[q.topic])))[0]
      || shuffle(questions.filter((q) => q.difficulty === levelDiff && !used.has(q.id)))[0];
    if (replacement) interview.questions[interview.currentIndex] = snapshot(replacement);
  }
  const ack = feedback.overall >= 75 ? 'Strong answer — let me push you a bit harder.'
    : feedback.overall >= 55 ? 'Good, that covers the core. Building on that…'
    : feedback.misconceptions?.length ? 'I spotted a misconception there — check the correction below. Let us recalibrate.'
    : 'Thanks — that area needs more depth, so I will adjust the level.';
  const covered = [...new Set(interview.answers.map((a) => a.topic))];
  interview.memory = { topicsCovered: covered, lastTopic: current.topic,
    strengths: interview.answers.filter((a) => a.overall >= 70).map((a) => a.topic),
    weak: interview.answers.filter((a) => a.overall < 45).map((a) => a.topic) };
  const memoryNote = covered.length > 1 ? ` So far we covered ${covered.join(', ')}.` : '';
  const interviewerMessage = `${ack}${memoryNote} (Adaptive level ${prevLevel} -> ${interview.adaptiveLevel}/5, next: ${levelDiff}.)`;
  interview.interviewerLog = [...(interview.interviewerLog || []), interviewerMessage].slice(-30);
  let report = null;
  const completed = interview.currentIndex >= interview.questions.length;
  if (completed) report = await completeInterview(interview);
  else { clearClaimOnSave(interview); await interview.save(); }

  res.json({
    success: true, interviewerMessage, adaptiveLevel: interview.adaptiveLevel,
    feedback: {
      scores: feedback.scores, overall: feedback.overall,
      strengths: feedback.strengths, improvements: feedback.improvements, idealPoints: feedback.idealPoints,
      misconceptions: feedback.misconceptions || [], breakdown: feedback.breakdown || null,
      evidence: feedback.evidence || [], provider: feedback.provider, disclosure: feedback.disclosure,
      rubric: feedback.rubric || null, rubricAssessment: feedback.rubricAssessment || null,
    },
    nextQuestion: completed ? null : { ...interview.currentQuestion(), isFollowUp: isFollowUpNext || !!interview.currentQuestion()?.isFollowUp },
    completed,
    ...(report ? { report } : {}),
    interview: interview.toPublic({ full: completed }),
  });
}));

router.post('/:id/skip', asyncHandler(async (req, res) => {
  const interview = await claimInterview(req, res);
  if (!interview) return;
  const current = interview.questions[interview.currentIndex];
  if (!current) { await releaseClaim(interview); throw badRequest('No current question.'); }
  const expectedQid = req.body?.questionId || req.body?.qid || req.body?.expectedQuestionId;
  if (expectedQid && String(expectedQid) !== current.qid) {
    await releaseClaim(interview);
    return res.status(409).json({ success: false, message: 'That question was already answered (duplicate or stale submission).' });
  }
  interview.answers.push({
    qid: current.qid, question: current.question, topic: current.topic, answer: '',
    skipped: true, isFollowUp: !!current.isFollowUp,
    scores: { technicalDepth: 0, relevance: 0, communication: 0, clarityAssertiveness: 0, confidence: 0 }, overall: 0,
    strengths: [], improvements: [`Skipped — revise ${current.topic} and retry this question.`],
    idealPoints: current.idealPoints, rubric: current.rubric || null,
  });
  interview.currentIndex += 1;
  let report = null;
  const completed = interview.currentIndex >= interview.questions.length;
  if (completed) report = await completeInterview(interview);
  else { clearClaimOnSave(interview); await interview.save(); }
  res.json({
    success: true,
    feedback: { scores: { technicalDepth: 0, relevance: 0, communication: 0, clarityAssertiveness: 0, confidence: 0 }, overall: 0, strengths: [], improvements: [`Skipped — revise ${current.topic}.`], idealPoints: current.idealPoints, rubric: current.rubric || null },
    nextQuestion: completed ? null : interview.currentQuestion(),
    completed,
    ...(report ? { report } : {}),
    interview: interview.toPublic({ full: completed }),
  });
}));

router.post('/:id/end', asyncHandler(async (req, res) => {
  const existing = await loadOwnInterview(req, res);
  if (!existing) return;
  if (existing.status === 'completed') {
    return res.json({ success: true, completed: true, report: existing.report, interview: existing.toPublic({ full: true }) });
  }
  const interview = await claimInterview(req, res);
  if (!interview) return;
  await completeInterview(interview);
  res.json({ success: true, completed: true, report: interview.report, interview: interview.toPublic({ full: true }) });
}));

module.exports = router;
