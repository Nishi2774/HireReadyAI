const router = require('express').Router();
const { questions, publicQuestion } = require('../data/questions');
const { cacheGet, cacheSet } = require('../services/cache');

// Public bank listing (keywords/idealPoints are scoring internals, not leaked).
router.get('/', async (req, res) => {
  const { topic, role, difficulty, type } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 100));
  const cacheKey = `questions:${topic || ''}:${role || ''}:${difficulty || ''}:${type || ''}`;
  let list = await cacheGet(cacheKey);
  if (!list) {
    list = questions;
    if (topic) list = list.filter((q) => q.topic.toLowerCase() === String(topic).toLowerCase());
    if (difficulty) list = list.filter((q) => q.difficulty.toLowerCase() === String(difficulty).toLowerCase());
    if (type) list = list.filter((q) => q.type.toLowerCase() === String(type).toLowerCase());
    if (role) list = list.filter((q) => q.roles.some((r) => r.toLowerCase() === String(role).toLowerCase()));
    list = list.map(publicQuestion);
    await cacheSet(cacheKey, list, 3600);
  }
  const total = list.length;
  res.json({ success: true, count: total, questions: list.slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

module.exports = router;
