// Redis cache with in-memory fallback — subject to the Redis policy
// (services/redisPolicy.js): when Redis is REQUIRED (REDIS_REQUIRED=true,
// or production with REDIS_URL configured) cache operations fail closed
// with a 503 RedisUnavailableError instead of silently serving from
// per-instance memory. In dev / explicit opt-out, absence or failure of
// Redis degrades to the in-memory map (free-tier friendly).
// Connection is created lazily so tests/CI can set REDIS_URL dynamically.
const { redisRequired, RedisUnavailableError } = require('./redisPolicy');

let redis = null; let redisReady = false; let initPromise = null;
const memory = new Map();

function initCache() {
  if (!process.env.REDIS_URL) return Promise.resolve(false);
  if (redisReady) return Promise.resolve(true);
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const Redis = require('ioredis');
      redis = new Redis(process.env.REDIS_URL, {
        lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false,
        connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS || 3000),
        retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
      });
      redis.on('ready', () => { redisReady = true; });
      redis.on('error', () => { redisReady = false; });
      // On disconnect, clear cached client/promise so the NEXT call
      // reconnects from scratch (Redis restart recovery) instead of
      // pinning a dead client forever. Fail-closed policy still applies
      // while Redis is down.
      redis.on('end', () => { redisReady = false; redis = null; initPromise = null; });
      // Bound the initial connect: with a retry strategy ioredis may
      // otherwise keep the connect() promise pending indefinitely,
      // hanging the first cache call instead of failing closed fast.
      const connectTimeoutMs = Number(process.env.REDIS_CONNECT_TIMEOUT_MS || 3000);
      await Promise.race([
        redis.connect(),
        new Promise((_, reject) => setTimeout(
          () => reject(new Error('redis connect timeout')), connectTimeoutMs + 1000)),
      ]);
      redisReady = redis.status === 'ready';
      if (!redisReady) { try { redis.disconnect(); } catch { /* ignore */ } redis = null; initPromise = null; }
      return redisReady;
    } catch {
      redisReady = false;
      try { redis?.disconnect(); } catch { /* ignore */ }
      redis = null; initPromise = null;
      return false;
    }
  })();
  return initPromise;
}

// Throws RedisUnavailableError when policy requires Redis but it is not
// configured/reachable. Callers on request paths let it bubble to the
// error handler (503) — that is the fail-closed behaviour.
async function requireRedisIfNeeded() {
  if (!redisRequired()) return false;
  if (!process.env.REDIS_URL) {
    throw new RedisUnavailableError('REDIS_REQUIRED is set but REDIS_URL is not configured.');
  }
  await initCache();
  if (!redis || !redisReady) throw new RedisUnavailableError();
  return true;
}

async function cacheGet(key) {
  const required = await requireRedisIfNeeded();
  if (!required) await initCache();
  if (redis && redisReady) {
    try { const v = await redis.get(key); return v ? JSON.parse(v) : null; }
    catch (err) { if (redisRequired()) throw new RedisUnavailableError(); }
  }
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) { memory.delete(key); return null; }
  return hit.value;
}
async function cacheSet(key, value, ttlSec = 60) {
  const required = await requireRedisIfNeeded();
  if (!required) await initCache();
  if (redis && redisReady) {
    try { await redis.set(key, JSON.stringify(value), 'EX', ttlSec); return; }
    catch (err) { if (redisRequired()) throw new RedisUnavailableError(); }
  }
  memory.set(key, { value, expires: Date.now() + ttlSec * 1000 });
}
async function cacheDel(prefix) {
  for (const k of [...memory.keys()]) if (k.startsWith(prefix)) memory.delete(k);
  const required = await requireRedisIfNeeded();
  if (!required) await initCache();
  if (redis && redisReady) {
    try {
      // SCAN instead of KEYS so a large keyspace cannot block Redis.
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
        cursor = next;
        if (keys.length) await redis.del(...keys);
      } while (cursor !== '0');
    } catch (err) { if (redisRequired()) throw new RedisUnavailableError(); }
  }
}
async function cachePing() {
  if (!process.env.REDIS_URL) return false;
  await initCache();
  if (redis && redisReady) { try { return (await redis.ping()) === 'PONG'; } catch { return false; } }
  return false;
}
async function closeCache() {
  if (redis) { try { redis.disconnect(); } catch { /* ignore */ } }
  redis = null; redisReady = false; initPromise = null;
}
const cacheBackend = () => (redis && redisReady ? 'redis'
  : redisRequired() ? 'redis-unavailable-required' : 'in-memory-fallback');
module.exports = { cacheGet, cacheSet, cacheDel, cacheBackend, cachePing, initCache, closeCache, requireRedisIfNeeded };
