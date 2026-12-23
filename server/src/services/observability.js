// Structured JSON logging + metrics (errors, latency, AI usage).
//
// Metrics live in two layers:
//   * in-process counters (exact latency samples for this instance), and
//   * a Mongo-backed aggregate (models/Metrics 'global' doc) updated with
//     buffered $inc deltas, so totals survive restarts and sum across
//     instances. persistedMetricsSnapshot() flushes then reads the
//     aggregate; metricsSnapshot() stays the sync in-process view.
// Deltas buffer in memory and flush every METRICS_FLUSH_MS (default 5s,
// unref'd timer) or on demand; if Mongo is disconnected the buffer is
// kept and retried on the next flush (bounded by counter growth only).
//
// Logging: request path is req.path — NEVER req.originalUrl — so query
// strings (tokens, emails, search terms) cannot leak into logs.
const crypto = require('node:crypto');
const mongoose = require('mongoose');

const INSTANCE_ID = process.env.INSTANCE_ID || crypto.randomUUID();
const LATENCY_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];

const metrics = {
  startedAt: new Date().toISOString(), requests: 0, errors: 0,
  latencyMs: [], aiCalls: 0, aiLocalCalls: 0, aiEstimatedCostUsd: 0,
  codingRuns: 0, uploads: 0,
};
// Unflushed deltas destined for the Mongo aggregate.
let pending = freshPending();
function freshPending() {
  return {
    requests: 0, errors: 0, latencyCount: 0, latencySumMs: 0,
    latencyBuckets: LATENCY_BUCKETS_MS.map(() => 0),
    aiExternalCalls: 0, aiLocalCalls: 0, aiEstimatedCostUsd: 0,
    codingRuns: 0, uploads: 0,
  };
}
function bucketIndex(ms) {
  const i = LATENCY_BUCKETS_MS.findIndex((b) => ms <= b);
  return i === -1 ? LATENCY_BUCKETS_MS.length - 1 : i;
}

function log(level, msg, fields = {}) {
  if (process.env.NODE_ENV === 'test' && !process.env.LOG_IN_TEST) return;
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields }));
}

function requestLogger(req, res, next) {
  const givenId = String(req.headers['x-request-id'] || '');
  req.id = /^[A-Za-z0-9._-]{1,64}$/.test(givenId) ? givenId : crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
    metrics.requests += 1;
    pending.requests += 1;
    if (res.statusCode >= 400) { metrics.errors += 1; pending.errors += 1; }
    metrics.latencyMs.push(latencyMs);
    if (metrics.latencyMs.length > 1000) metrics.latencyMs.shift();
    pending.latencyCount += 1;
    pending.latencySumMs += latencyMs;
    pending.latencyBuckets[bucketIndex(latencyMs)] += 1;
    scheduleFlush();
    log(res.statusCode >= 500 ? 'error' : 'info', 'request', {
      requestId: req.id, method: req.method,
      // req.path excludes the query string; originalUrl must never be logged.
      path: req.path || String(req.url || '').split('?')[0],
      status: res.statusCode, latencyMs: Math.round(latencyMs * 10) / 10,
      userId: req.user?._id?.toString(),
    });
  });
  next();
}

function recordAi(provider, answerChars = 0) {
  if (provider && provider.startsWith('openai')) {
    metrics.aiCalls += 1;
    pending.aiExternalCalls += 1;
    // Rough estimate: ~4 chars/token, gpt-4o-mini-class pricing placeholder.
    const cost = ((answerChars / 4) / 1e6) * 0.15 + 0.0002;
    metrics.aiEstimatedCostUsd += cost;
    pending.aiEstimatedCostUsd += cost;
  } else { metrics.aiLocalCalls += 1; pending.aiLocalCalls += 1; }
  scheduleFlush();
}
function recordCodingRun() { metrics.codingRuns += 1; pending.codingRuns += 1; scheduleFlush(); }
function recordUpload() { metrics.uploads += 1; pending.uploads += 1; scheduleFlush(); }

let flushTimer = null;
function scheduleFlush() {
  if (flushTimer || process.env.NODE_ENV === 'test') return;
  const ms = Number(process.env.METRICS_FLUSH_MS || 5000);
  flushTimer = setTimeout(() => { flushTimer = null; flushMetrics().catch(() => {}); }, ms);
  if (flushTimer.unref) flushTimer.unref();
}

// Push buffered deltas to the Mongo aggregate (+ this instance's
// heartbeat row). No-op (buffer retained) while Mongo is disconnected.
async function flushMetrics(instanceId = INSTANCE_ID) {
  if (mongoose.connection.readyState !== 1) return { flushed: false, reason: 'mongo-disconnected' };
  const delta = pending;
  pending = freshPending();
  const inc = {
    requests: delta.requests, errors: delta.errors,
    latencyCount: delta.latencyCount, latencySumMs: delta.latencySumMs,
    aiExternalCalls: delta.aiExternalCalls, aiLocalCalls: delta.aiLocalCalls,
    aiEstimatedCostUsd: delta.aiEstimatedCostUsd,
    codingRuns: delta.codingRuns, uploads: delta.uploads,
  };
  delta.latencyBuckets.forEach((n, i) => { if (n) inc[`latencyBuckets.${i}`] = n; });
  try {
    const Metrics = require('../models/Metrics');
    const now = new Date();
    for (const id of ['global', `instance:${instanceId}`]) {
      // Ensure the doc (and bucket array) exists before $inc on
      // latencyBuckets.<i> — combining both in one upsert conflicts.
      await Metrics.updateOne({ _id: id },
        { $setOnInsert: { firstSeenAt: now, latencyBuckets: LATENCY_BUCKETS_MS.map(() => 0) } },
        { upsert: true });
      await Metrics.updateOne({ _id: id }, { $inc: inc, $set: { lastSeenAt: now } });
    }
    return { flushed: true };
  } catch (err) {
    // Restore deltas so a transient Mongo failure does not lose counts.
    for (const k of Object.keys(delta)) {
      if (k === 'latencyBuckets') delta[k].forEach((n, i) => { pending.latencyBuckets[i] += n; });
      else pending[k] += delta[k];
    }
    return { flushed: false, reason: err.message };
  }
}

function histogramPercentile(buckets, count, p) {
  if (!count) return 0;
  const target = p * count;
  let seen = 0;
  for (let i = 0; i < buckets.length; i++) {
    seen += buckets[i] || 0;
    if (seen >= target) {
      const bound = LATENCY_BUCKETS_MS[i];
      return bound === Infinity ? LATENCY_BUCKETS_MS[i - 1] : bound;
    }
  }
  return LATENCY_BUCKETS_MS[LATENCY_BUCKETS_MS.length - 2];
}

function shapeSnapshot({ startedAt, requests, errors, latency, ai, codingRuns, uploads }) {
  return {
    startedAt, requests, errors,
    errorRate: requests ? Math.round((errors / requests) * 1000) / 10 : 0,
    latencyMs: latency,
    ai: { externalCalls: ai.externalCalls, localCalls: ai.localCalls, estimatedCostUsd: Math.round(ai.estimatedCostUsd * 10000) / 10000 },
    codingRuns, uploads,
    uptimeSec: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576),
  };
}

function metricsSnapshot() {
  const sorted = [...metrics.latencyMs].sort((a, b) => a - b);
  const pct = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] * 10) / 10 : 0);
  return {
    ...shapeSnapshot({
      startedAt: metrics.startedAt, requests: metrics.requests, errors: metrics.errors,
      latency: { avg: sorted.length ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10) / 10 : 0, p50: pct(0.5), p95: pct(0.95) },
      ai: { externalCalls: metrics.aiCalls, localCalls: metrics.aiLocalCalls, estimatedCostUsd: metrics.aiEstimatedCostUsd },
      codingRuns: metrics.codingRuns, uploads: metrics.uploads,
    }),
    scope: 'instance', instanceId: INSTANCE_ID,
  };
}

// Cross-restart / cross-instance view: flush this instance's deltas, then
// read the Mongo aggregate. Falls back to the in-process snapshot (with
// persisted:false) when Mongo is unavailable.
async function persistedMetricsSnapshot() {
  const local = metricsSnapshot();
  if (mongoose.connection.readyState !== 1) return { ...local, persisted: false };
  await flushMetrics();
  try {
    const Metrics = require('../models/Metrics');
    const [global, instances] = await Promise.all([
      Metrics.findById('global').lean(),
      Metrics.countDocuments({ _id: /^instance:/ }),
    ]);
    if (!global) return { ...local, persisted: false };
    const buckets = global.latencyBuckets || [];
    return {
      ...shapeSnapshot({
        startedAt: (global.firstSeenAt || new Date()).toISOString?.() || global.firstSeenAt,
        requests: global.requests || 0, errors: global.errors || 0,
        latency: {
          avg: global.latencyCount ? Math.round((global.latencySumMs / global.latencyCount) * 10) / 10 : 0,
          p50: histogramPercentile(buckets, global.latencyCount, 0.5),
          p95: histogramPercentile(buckets, global.latencyCount, 0.95),
          samples: global.latencyCount || 0,
        },
        ai: { externalCalls: global.aiExternalCalls || 0, localCalls: global.aiLocalCalls || 0, estimatedCostUsd: global.aiEstimatedCostUsd || 0 },
        codingRuns: global.codingRuns || 0, uploads: global.uploads || 0,
      }),
      scope: 'global-persisted', persisted: true, instances,
      instance: { instanceId: INSTANCE_ID, requests: local.requests, errors: local.errors, uptimeSec: local.uptimeSec },
      lastSeenAt: global.lastSeenAt,
    };
  } catch { return { ...local, persisted: false }; }
}

// Test helper: simulate a process restart for the in-process layer.
function resetInProcessMetrics() {
  metrics.startedAt = new Date().toISOString();
  metrics.requests = 0; metrics.errors = 0; metrics.latencyMs = [];
  metrics.aiCalls = 0; metrics.aiLocalCalls = 0; metrics.aiEstimatedCostUsd = 0;
  metrics.codingRuns = 0; metrics.uploads = 0;
}

module.exports = {
  log, requestLogger, recordAi, recordCodingRun, recordUpload,
  metricsSnapshot, persistedMetricsSnapshot, flushMetrics, resetInProcessMetrics,
  metrics, INSTANCE_ID, LATENCY_BUCKETS_MS,
};
