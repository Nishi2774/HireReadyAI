require('dotenv').config();
const app = require('./app');
const { connectDB } = require('./config/db');
const { validateJwtSecret } = require('./services/crypto');
const { redisRequired } = require('./services/redisPolicy');

const PORT = process.env.PORT || 5000;
const jwtCheck = validateJwtSecret();
if (process.env.NODE_ENV === 'production' && !jwtCheck.ok) {
  console.error(`Refusing to start in production: ${jwtCheck.problems.join('; ')}. Generate one with: openssl rand -base64 48`);
  process.exit(1);
}
if (!jwtCheck.ok) console.warn(`[security] ${jwtCheck.problems.join('; ')} (allowed outside production only).`);
if (process.env.NODE_ENV === 'production' && !process.env.DATA_ENCRYPTION_KEY) {
  console.warn('[security] DATA_ENCRYPTION_KEY not set: resume encryption key is derived from JWT_SECRET. Set a dedicated 32-byte key (openssl rand -hex 32).');
}

// Fail-closed Redis: when policy requires Redis (REDIS_REQUIRED=true, or
// production with REDIS_URL configured), refuse to start without it
// rather than silently losing queued jobs to the in-process fallback.
// Set REDIS_REQUIRED=false to explicitly opt out (single-instance).
async function assertRedisIfRequired() {
  if (!redisRequired()) return;
  if (!process.env.REDIS_URL) {
    throw new Error('REDIS_REQUIRED is set but REDIS_URL is not configured. Set REDIS_URL, or REDIS_REQUIRED=false to explicitly allow in-process fallback.');
  }
  const { cachePing } = require('./services/cache');
  if (!(await cachePing())) {
    throw new Error('Redis is required (REDIS_REQUIRED / production queue) but unreachable at REDIS_URL. Refusing to start in degraded mode; fix Redis or set REDIS_REQUIRED=false to explicitly allow fallback.');
  }
  require('./services/queue').initBull();
}

connectDB()
  .then(async () => {
    await assertRedisIfRequired();
    try { await require('./services/adminBootstrap').bootstrapAdmin(); }
    catch (err) { console.error('[admin-bootstrap] failed (continuing):', err.message); }
    // In-process fallback mode: re-execute jobs queued/running at shutdown.
    try {
      const recovered = await require('./services/queue').recoverJobs();
      if (recovered) console.log(`[queue] recovered ${recovered} job(s) from before restart`);
    } catch (err) { console.error('[queue] job recovery failed (continuing):', err.message); }
    require('./services/retention').scheduleRetentionCleanup();
    const server = app.listen(PORT, () => console.log(`HireReady AI server listening on port ${PORT} (docs: /api/docs)`));
    const shutdown = (signal) => {
      console.log(`[shutdown] ${signal}: flushing metrics, closing server`);
      require('./services/observability').flushMetrics()
        .catch(() => {})
        .finally(() => server.close(() => process.exit(0)));
      setTimeout(() => process.exit(0), 5000).unref();
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  })
  .catch((err) => { console.error('Failed to start:', err.message); process.exit(1); });
