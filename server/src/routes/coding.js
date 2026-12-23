const router = require('express').Router();
const { problems, publicProblem } = require('../data/codingProblems');
const { runTests } = require('../services/codingRunner');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, badRequest } = require('../middleware/error');
const { perUserLimiter } = require('../middleware/rateLimit');
const { recordCodingRun } = require('../services/observability');
// Stricter per-user limits: runner time is the scarce resource. Submit
// (sample+hidden tests, saved) is tighter than run (sample only).
const codingRunLimiter = perUserLimiter({
  envName: 'RATE_LIMIT_CODING_RUN_PER_15M', limit: 60,
  message: 'Too many code runs. Please retry shortly.',
});
const codingSubmitLimiter = perUserLimiter({
  envName: 'RATE_LIMIT_CODING_SUBMIT_PER_15M', limit: 30,
  message: 'Too many code submissions. Please retry shortly.',
});

router.get('/problems', (req, res) => {
  res.json({ success: true, problems: problems.map((p) => publicProblem(p)) });
});

router.get('/problems/:id', (req, res) => {
  const problem = problems.find((p) => p.id === req.params.id);
  if (!problem) return res.status(404).json({ success: false, message: 'Coding problem not found.' });
  // Detail exposes sample tests only — hidden tests never leave the server.
  res.json({ success: true, problem: publicProblem(problem, { detail: true }) });
});

function validateRun(body) {
  const { problemId, code } = body || {};
  if (!problemId) throw badRequest('problemId is required.');
  if (typeof code !== 'string' || !code.trim()) throw badRequest('code is required.');
  const problem = problems.find((p) => p.id === problemId);
  if (!problem) throw Object.assign(new Error('Coding problem not found.'), { status: 404 });
  return { problem, code };
}

// Run = sample tests only (quick check). Auth required so attempts are attributable.
router.post('/run', requireAuth, codingRunLimiter, asyncHandler(async (req, res) => {
  const { problem, code } = validateRun(req.body);
  recordCodingRun();
  const outcome = await runTests(problem, code, problem.sampleTests);
  res.json({ success: true, problemId: problem.id, mode: 'run', ...outcome });
}));

// Submit = sample + hidden tests, and the attempt is saved to the user.
router.post('/submit', requireAuth, codingSubmitLimiter, asyncHandler(async (req, res) => {
  const { problem, code } = validateRun(req.body);
  const sample = await runTests(problem, code, problem.sampleTests);
  const hidden = await runTests(problem, code, problem.hiddenTests, { reveal: false });
  const outcome = { results: [...sample.results, ...hidden.results],
    passedCount: sample.passedCount + hidden.passedCount,
    total: sample.total + hidden.total,
    score: Math.round(((sample.passedCount + hidden.passedCount) / Math.max(1, sample.total + hidden.total)) * 100) };
  const solved = outcome.passedCount === outcome.total && outcome.total > 0;
  recordCodingRun();
  const attempt = {
    problemId: problem.id, title: problem.title, code: code.slice(0, 20000), score: outcome.score,
    passedCount: outcome.passedCount, total: outcome.total, solved, results: outcome.results,
  };
  // Atomic $push: concurrent submissions from the same account must all
  // be recorded, not version-conflict into a 500.
  const User = require('../models/User');
  await User.updateOne({ _id: req.user._id }, { $push: { codingAttempts: attempt } });
  req.user.codingAttempts.push(attempt);
  res.json({ success: true, problemId: problem.id, mode: 'submit', solved, ...outcome });
}));

module.exports = router;

// Submission history + test reports (paginated).
router.get('/submissions', requireAuth, (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
  const all = [...(req.user.codingAttempts || [])].reverse();
  const items = all.slice((page - 1) * limit, page * limit).map((a) => ({
    id: a._id?.toString(), problemId: a.problemId, title: a.title, score: a.score,
    passedCount: a.passedCount, total: a.total, solved: a.solved, createdAt: a.createdAt,
  }));
  res.json({ success: true, submissions: items, pagination: { page, limit, total: all.length, pages: Math.ceil(all.length / limit) } });
});
router.get('/submissions/:id', requireAuth, (req, res) => {
  const attempt = (req.user.codingAttempts || []).find((a) => a._id?.toString() === req.params.id);
  if (!attempt) return res.status(404).json({ success: false, message: 'Submission not found.' });
  res.json({ success: true, submission: {
    id: attempt._id.toString(), problemId: attempt.problemId, title: attempt.title,
    code: attempt.code, score: attempt.score, passedCount: attempt.passedCount,
    total: attempt.total, solved: attempt.solved, results: attempt.results, createdAt: attempt.createdAt,
  } });
});
