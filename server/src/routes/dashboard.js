const router = require('express').Router();
const Interview = require('../models/Interview');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/error');
const { generatePlan, avg } = require('../services/report');
const { COMPANIES } = require('../data/companies');

async function topicStats(userId) {
  const interviews = await Interview.find({ user: userId, status: 'completed' });
  const byTopic = {};
  for (const i of interviews) for (const a of i.answers) (byTopic[a.topic] = byTopic[a.topic] || []).push(a.overall || 0);
  const stats = Object.entries(byTopic).map(([topic, xs]) => ({ topic, score: avg(xs), count: xs.length }));
  return {
    weakTopics: stats.filter((s) => s.score < 55).sort((a, b) => a.score - b.score).map((s) => s.topic),
    strongTopics: stats.filter((s) => s.score >= 65).sort((a, b) => b.score - a.score).map((s) => s.topic),
    stats,
  };
}

router.get('/dashboard', requireAuth, asyncHandler(async (req, res) => {
  const completed = await Interview.find({ user: req.user._id, status: 'completed' }).sort({ completedAt: 1, createdAt: 1 });
  const scores = completed.map((i) => i.report?.overallScore ?? 0);
  const { weakTopics, strongTopics } = await topicStats(req.user._id);
  const attempts = req.user.codingAttempts || [];
  const { stats } = await topicStats(req.user._id);
  const allAnswers = completed.flatMap((i) => i.answers || []);
  const timed = allAnswers.filter((a) => a.timeTakenSec > 0);
  const byDifficulty = {};
  for (const a of allAnswers) if (a.difficulty) (byDifficulty[a.difficulty] = byDifficulty[a.difficulty] || []).push(a.overall || 0);
  const topicScore = Object.fromEntries(stats.map((x) => [x.topic, x.score]));
  const companyReadiness = Object.entries(COMPANIES).filter(([k]) => k !== 'General').map(([company, pat]) => {
    let wsum = 0; let total = 0;
    for (const [topic, w] of Object.entries(pat.focus)) { wsum += (topicScore[topic] ?? (req.user.readinessScore || 0)) * w; total += w; }
    return { company, readiness: total ? Math.round(wsum / total) : 0, style: pat.style, rounds: pat.rounds };
  }).sort((a, b) => b.readiness - a.readiness);
  res.json({
    success: true,
    dashboard: {
      totalInterviews: completed.length,
      avgScore: avg(scores),
      bestScore: scores.length ? Math.max(...scores) : 0,
      scoreTrend: completed.map((i) => ({ date: i.completedAt || i.createdAt, score: i.report?.overallScore ?? 0 })),
      weakTopics, strongTopics,
      codingAttempts: attempts.length,
      codingSolved: new Set(attempts.filter((a) => a.solved).map((a) => a.problemId)).size,
      readinessScore: req.user.readinessScore || 0,
      topicMastery: stats.sort((a, b) => b.score - a.score),
      avgTimePerQuestionSec: timed.length ? Math.round(timed.reduce((x, a) => x + a.timeTakenSec, 0) / timed.length) : 0,
      difficultyPerformance: Object.entries(byDifficulty).map(([difficulty, xs]) => ({ difficulty, score: avg(xs), count: xs.length })),
      companyReadiness,
      misconceptionsFlagged: allAnswers.reduce((n, a) => n + (a.misconceptions?.length || 0), 0),
    },
  });
}));

async function buildAndSavePlan(user) {
  const { weakTopics } = await topicStats(user._id);
  const focusAreas = [...new Set([...(user.gaps || []), ...weakTopics])];
  const plan30 = generatePlan(focusAreas);
  user.plan = { generatedAt: new Date(), focusAreas, plan30 };
  await user.save();
  return user.plan;
}
const planView = (plan) => ({ ...plan, weeks: plan.plan30 });

router.get('/plan', requireAuth, asyncHandler(async (req, res) => {
  const plan = req.user.plan?.plan30?.length ? req.user.plan : await buildAndSavePlan(req.user);
  res.json({ success: true, plan: planView(plan) });
}));

router.post('/plan/generate', requireAuth, asyncHandler(async (req, res) => {
  const plan = await buildAndSavePlan(req.user);
  res.json({ success: true, plan: planView(plan) });
}));

module.exports = router;
