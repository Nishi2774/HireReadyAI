// Per-user rate limiting for expensive endpoints (AI grading, coding
// runs, resume analysis). Keyed by authenticated user id so one student
// behind a shared campus NAT cannot exhaust everyone else's quota, and
// one account cannot burn AI/runner budget from many IPs. Unauthenticated
// requests (limiter mounted after requireAuth, so this is just a guard)
// fall back to the client IP via express-rate-limit's IPv6-safe helper.
//
// Limits are env-tunable at process start, e.g. RATE_LIMIT_AI_PER_15M=60.
// Tests skip limiting unless RATE_LIMIT_ENFORCE_IN_TEST=1, so the suite
// can exercise the limiter deterministically with tiny env limits.
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

function envLimit(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function perUserLimiter({ envName, limit, windowMs = 15 * 60 * 1000, message }) {
  return rateLimit({
    windowMs,
    limit: envName ? envLimit(envName, limit) : limit,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' && process.env.RATE_LIMIT_ENFORCE_IN_TEST !== '1',
    keyGenerator: (req) => (req.user?._id ? `user:${req.user._id.toString()}` : ipKeyGenerator(req.ip || '')),
    message: { success: false, message },
  });
}

module.exports = { perUserLimiter, envLimit };
