// Redis availability policy (fail-closed vs dev fallback).
//
//   REDIS_REQUIRED=true   -> Redis MUST be configured and reachable.
//                            Cache/queue operations fail with 503 instead
//                            of silently degrading to in-memory/in-process
//                            (which would lose queued jobs and diverge
//                            between instances). The server also refuses
//                            to start if Redis is unreachable (server.js).
//   REDIS_REQUIRED=false  -> explicit opt-out: fallbacks allowed even in
//                            production (single-instance free-tier deploys).
//   unset (default)       -> required when NODE_ENV=production AND a
//                            REDIS_URL is configured ("production queue
//                            configured"): an operator who wired Redis in
//                            production gets fail-closed behaviour if it
//                            later goes away, instead of silent job loss.
//                            Production without REDIS_URL and dev/test keep
//                            the documented in-memory/in-process fallback.
//
// docker-compose sets REDIS_REQUIRED=true; see server/.env.example.
function parseBool(v) {
  if (v === undefined || v === null || v === '') return null;
  if (/^(1|true|yes|on)$/i.test(String(v).trim())) return true;
  if (/^(0|false|no|off)$/i.test(String(v).trim())) return false;
  return null;
}

function redisRequired(env = process.env) {
  const explicit = parseBool(env.REDIS_REQUIRED);
  if (explicit !== null) return explicit;
  return env.NODE_ENV === 'production' && Boolean(env.REDIS_URL);
}

function redisConfigured(env = process.env) { return Boolean(env.REDIS_URL); }

class RedisUnavailableError extends Error {
  constructor(message = 'Redis is required but unavailable. Please retry shortly.') {
    super(message);
    this.name = 'RedisUnavailableError';
    this.status = 503;
    this.code = 'REDIS_UNAVAILABLE';
  }
}

module.exports = { redisRequired, redisConfigured, parseBool, RedisUnavailableError };
