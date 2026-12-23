const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { rateLimit } = require('express-rate-limit');
const { notFound, errorHandler } = require('./middleware/error');
const { requestLogger, persistedMetricsSnapshot } = require('./services/observability');
const { perUserLimiter } = require('./middleware/rateLimit');
const { cacheGet, cacheSet, cacheBackend } = require('./services/cache');

const app = express();
app.set('trust proxy', 1);

// API security headers. The API serves JSON (plus the /api/docs HTML page,
// which overrides CSP for its inline <style>), so the default policy
// allows nothing to load/embed. HSTS only in production (HTTPS deploys).
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const clientOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({
  origin(origin, cb) {
    if (!origin || clientOrigins.includes(origin) || clientOrigins.includes('*')) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));
app.use(requestLogger);

const skipInTest = () => process.env.NODE_ENV === 'test';
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false, skip: skipInTest,
  message: { success: false, message: 'Too many requests. Please slow down and retry shortly.' },
}));
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, skip: skipInTest,
  message: { success: false, message: 'Too many auth attempts. Please retry in a few minutes.' },
});

// Liveness: the process is up. Always 200 while serving, even if a
// dependency is down (orchestrators must not kill-loop the API for a
// Mongo/Redis outage). Dependency detail is informational here.
app.get('/api/health', async (req, res) => {
  const { runnerMode } = require('./services/codingRunner');
  let runner = runnerMode();
  if (process.env.RUNNER_URL) {
    try {
      const r = await fetch(`${String(process.env.RUNNER_URL).replace(/\/$/, '')}/health`,
        { signal: AbortSignal.timeout(2000) });
      runner = r.ok ? 'remote-runner:ok' : 'remote-runner:unhealthy';
    } catch { runner = 'remote-runner:unreachable'; }
  }
  res.json({
    success: true, status: 'ok', live: true,
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    cache: cacheBackend(),
    queue: require('./services/queue').queueBackend(),
    runner,
    node: process.versions.node,
    timestamp: new Date().toISOString(),
    uptime: Math.round(process.uptime()),
  });
});
app.get('/api/health/live', (req, res) => res.json({ success: true, status: 'ok', live: true }));

// Readiness: can this instance actually serve traffic? 503 when a
// required dependency is down so load balancers stop routing here.
//   Mongo  - always required (ping with timeout).
//   Redis  - required per redisPolicy (REDIS_REQUIRED, or production
//            with REDIS_URL); otherwise reported, not gating.
//   Runner - required when RUNNER_URL is configured (must answer
//            /health ok) or RUNNER_REQUIRED=true; otherwise the local
//            dev child-process mode is reported, not gating.
app.get('/api/health/readiness', async (req, res) => {
  const { redisRequired } = require('./services/redisPolicy');
  const checks = {};
  let ready = true;
  try {
    if (mongoose.connection.readyState !== 1) throw new Error('not connected');
    await Promise.race([
      mongoose.connection.db.admin().ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('ping timeout')), 2000)),
    ]);
    checks.mongo = 'ok';
  } catch { checks.mongo = 'down'; ready = false; }

  const { cachePing } = require('./services/cache');
  if (process.env.REDIS_URL) {
    const ok = await cachePing().catch(() => false);
    checks.redis = ok ? 'ok' : 'down';
    if (!ok && redisRequired()) ready = false;
  } else {
    checks.redis = redisRequired() ? 'not-configured' : 'not-configured-fallback';
    if (redisRequired()) ready = false;
  }
  checks.queue = require('./services/queue').queueBackend();

  if (process.env.RUNNER_URL) {
    try {
      const r = await fetch(`${String(process.env.RUNNER_URL).replace(/\/$/, '')}/health`,
        { signal: AbortSignal.timeout(2000) });
      checks.runner = r.ok ? 'ok' : 'unhealthy';
      if (!r.ok) ready = false;
    } catch { checks.runner = 'unreachable'; ready = false; }
  } else if (/^(1|true|yes)$/i.test(process.env.RUNNER_REQUIRED || '')) {
    checks.runner = 'not-configured'; ready = false;
  } else {
    checks.runner = 'local-child-process-dev';
  }

  res.status(ready ? 200 : 503).json({
    success: ready, status: ready ? 'ready' : 'not_ready', ready, checks,
    timestamp: new Date().toISOString(),
  });
});

const ENDPOINTS = [
  ['GET', '/api/health', 'Liveness (always 200 while process serves)'],
  ['GET', '/api/health/readiness', 'Readiness: Mongo/Redis/runner checks, 503 when a required dependency is down'],
  ['POST', '/api/auth/register', 'Register {name,email,password,targetRole?}'],
  ['POST', '/api/auth/login', 'Login {email,password}'],
  ['GET', '/api/auth/me', 'Current user (Bearer token)'],
  ['PATCH', '/api/auth/me', 'Update {name,targetRole,skills[]}'],
  ['POST', '/api/profile/resume', 'Analyze {resumeText,projectText,targetRole} -> structured profile, gaps, readiness'],
  ['POST', '/api/profile/resume/upload', 'Upload PDF/DOCX resume (multipart field: resume, max 2MB)'],
  ['POST', '/api/profile/jd-match', 'Job-description match {jobDescription}'],
  ['DELETE', '/api/profile/data', 'Delete my data (resume, interviews, coding, plan)'],
  ['GET', '/api/companies', 'Company interview patterns (TCS, Amazon, ...)'],
  ['POST', '/api/auth/refresh', 'Rotate refresh token (HttpOnly cookie + X-Requested-With header)'],
  ['POST', '/api/auth/logout', 'Revoke refresh token'],
  ['GET', '/api/benchmark', 'AI evaluator benchmark (100 SYNTHETIC labelled answers)'],
  ['GET', '/api/benchmark/dataset', 'Blind labelling dataset (no scores/labels shown)'],
  ['POST', '/api/benchmark/evaluate', 'Evaluate blind human labels {labels:[{id,band,target?}]}'],
  ['GET', '/api/metrics', 'Admin: errors/latency/AI usage metrics'],
  ['POST', '/api/jobs/:type', 'Background job: benchmark|resume-reparse|report-regenerate'],
  ['GET', '/api/jobs/:id', 'Job status/result'],
  ['GET', '/api/coding/submissions?page=&limit=', 'Coding submission history (paginated)'],
  ['GET', '/api/profile', 'Saved profile analysis'],
  ['GET', '/api/questions?topic=&role=&difficulty=', 'Question bank listing'],
  ['POST', '/api/interviews', 'Start mock {role,type,difficulty,questionCount}'],
  ['GET', '/api/interviews', 'Interview history with scores'],
  ['GET', '/api/interviews/:id', 'Interview detail incl. report when completed'],
  ['POST', '/api/interviews/:id/answer', 'Answer {answer,timeTakenSec} -> feedback, nextQuestion, report'],
  ['POST', '/api/interviews/:id/skip', 'Skip current question (score 0)'],
  ['POST', '/api/interviews/:id/end', 'End early and generate report'],
  ['GET', '/api/coding/problems', 'Coding problems list'],
  ['GET', '/api/coding/problems/:id', 'Problem detail (sample tests only)'],
  ['POST', '/api/coding/run', 'Run code against sample tests {problemId,code}'],
  ['POST', '/api/coding/submit', 'Submit against sample+hidden tests (saves attempt)'],
  ['GET', '/api/dashboard', 'Scores, trend, weak/strong topics, coding stats'],
  ['GET', '/api/plan', 'Latest 30-day plan (generated if none)'],
  ['POST', '/api/plan/generate', 'Regenerate 30-day plan from gaps/weak topics'],
];
app.get('/api/docs', (req, res) => {
  // Only HTML page: allow its inline <style>, nothing else.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const rows = ENDPOINTS.map(([m, p, d]) => `<tr><td><b>${m}</b></td><td><code>${p}</code></td><td>${d}</td></tr>`).join('');
  res.type('html').send(`<!doctype html><html><head><title>HireReady AI API</title><style>body{font-family:system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #ddd;padding:.5rem}</style></head><body><h1>HireReady AI API</h1><p>Base <code>/api</code> · JSON <code>{success,...}</code> · errors <code>{success:false,message}</code> · Auth: <code>Authorization: Bearer &lt;token&gt;</code></p><table>${rows}</table></body></html>`);
});

app.get('/api/companies', async (req, res, next) => { try {
  const cached = await cacheGet('companies');
  if (cached) return res.json({ success: true, companies: cached, cache: cacheBackend() });
  const { COMPANIES } = require('./data/companies');
  const companies = Object.entries(COMPANIES).map(([id, c]) => ({ id, ...c }));
  await cacheSet('companies', companies, 3600);
  res.json({ success: true, companies, cache: cacheBackend() });
  } catch (err) { next(err); }
});
app.get('/api/benchmark', async (req, res, next) => { try {
  const cached = await cacheGet('benchmark');
  if (cached) return res.json({ success: true, benchmark: cached });
  const benchmark = require('./services/benchmark').runBenchmark();
  await cacheSet('benchmark', benchmark, 3600);
  res.json({ success: true, benchmark });
  } catch (err) { next(err); }
});
app.get('/api/benchmark/dataset', (req, res) => {
  res.json({ success: true, items: require('./services/benchmark').blindDataset(),
    instructions: 'Label each answer excellent|good|weak|wrong (optional target 0-100) without looking at evaluator output, then POST /api/benchmark/evaluate.' });
});
app.post('/api/benchmark/evaluate', (req, res) => {
  try {
    const svc = require('./services/benchmark');
    // One labeller: {labels:[...]}. Two+ independent labellers:
    // {labelSets:[[...],[...]]} -> per-labeller metrics + inter-rater
    // agreement (agreement % and Cohen's kappa).
    if (Array.isArray(req.body?.labelSets) && req.body.labelSets.length) {
      const perLabeller = req.body.labelSets.map((labels) => svc.evaluateLabels(labels));
      return res.json({ success: true, benchmark: perLabeller[0], perLabeller,
        interRater: svc.interRaterAgreement(req.body.labelSets) });
    }
    const benchmark = svc.evaluateLabels(req.body?.labels);
    return res.json({ success: true, benchmark });
  } catch (err) { return res.status(400).json({ success: false, message: err.message }); }
});
const { requireAuth, requireRole } = require('./middleware/auth');
app.get('/api/metrics', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    res.json({ success: true, metrics: { ...(await persistedMetricsSnapshot()), cacheBackend: cacheBackend() } });
  } catch (err) { next(err); }
});
// Background jobs (BullMQ+Redis or in-process fallback)
const queue = require('./services/queue');
queue.registerHandler('benchmark', async () => require('./services/benchmark').runBenchmark());
queue.registerHandler('resume-reparse', async ({ userId }) => {
  const User = require('./models/User');
  const { decryptText } = require('./services/crypto');
  const { parseStructured } = require('./services/resumeParser');
  const user = await User.findById(userId);
  if (!user) throw new Error('User not found');
  user.structuredProfile = parseStructured(`${decryptText(user.resumeTextEncrypted)}\nProjects\n${decryptText(user.projectTextEncrypted)}`);
  await user.save();
  return { projects: user.structuredProfile.projects.length, skills: user.structuredProfile.skills.length };
});
queue.registerHandler('report-regenerate', async ({ interviewId, userId, isAdmin }) => {
  const Interview = require('./models/Interview');
  const interview = await Interview.findOne(isAdmin ? { _id: interviewId } : { _id: interviewId, user: userId });
  if (!interview) throw new Error('Interview not found');
  interview.report = require('./services/report').buildReport(interview);
  await interview.save();
  return { overallScore: interview.report.overallScore };
});
const jobCreateLimiter = perUserLimiter({
  envName: 'RATE_LIMIT_JOBS_PER_15M', limit: 30,
  message: 'Too many background jobs. Please retry in a few minutes.',
});
app.post('/api/jobs/:type', requireAuth, jobCreateLimiter, async (req, res, next) => {
  try {
    const type = req.params.type;
    if (!['benchmark', 'resume-reparse', 'report-regenerate'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Unknown job type.' });
    }
    if (type === 'benchmark' && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Benchmark jobs require admin.' });
    }
    let payload = {};
    if (type === 'resume-reparse') {
      // Always the caller's own resume; a userId in the body is ignored.
      payload = { userId: req.user._id.toString() };
    } else if (type === 'report-regenerate') {
      // Validate ownership at creation (404, no existence leak) instead
      // of enqueueing a job that can only fail later. Admins may
      // regenerate any report.
      const Interview = require('./models/Interview');
      const interviewId = req.body?.interviewId;
      const interview = interviewId
        ? await Interview.findOne(req.user.role === 'admin'
          ? { _id: interviewId } : { _id: interviewId, user: req.user._id }).catch(() => null)
        : null;
      if (!interview) return res.status(404).json({ success: false, message: 'Interview not found.' });
      payload = { interviewId: interview._id.toString(), userId: req.user._id.toString(), isAdmin: req.user.role === 'admin' };
    }
    const job = await queue.enqueue(type, payload,
      { ownerId: req.user._id.toString(), adminOnly: type === 'benchmark' });
    return res.status(202).json({ success: true, job: { id: job.id, type: job.type, status: job.status, backend: job.backend } });
  } catch (err) { return next(err); }
});
app.get('/api/jobs', requireAuth, async (req, res, next) => {
  try {
    res.json({ success: true, jobs: await queue.listJobs({ id: req.user._id.toString(), role: req.user.role }) });
  } catch (err) { next(err); }
});
app.get('/api/jobs/:id', requireAuth, async (req, res, next) => {
  try {
    const job = await queue.getJob(req.params.id);
    // 404 (not 403) for non-owners so job existence is not leaked.
    if (!queue.canViewJob(job, { id: req.user._id.toString(), role: req.user.role })) {
      return res.status(404).json({ success: false, message: 'Job not found.' });
    }
    const { payload, ...view } = job;
    return res.json({ success: true, job: view });
  } catch (err) { return next(err); }
});
app.use('/api/auth', authLimiter, require('./routes/auth'));
app.use('/api/profile', require('./routes/profile'));
app.use('/api/questions', require('./routes/questions'));
app.use('/api/interviews', require('./routes/interviews'));
app.use('/api/coding', require('./routes/coding'));
app.use('/api', require('./routes/dashboard')); // mounts /api/dashboard, /api/plan

app.use(notFound);
app.use(errorHandler);

module.exports = app;
