// Background jobs: BullMQ + Redis when REDIS_URL is set (durable: payload
// lives in Redis, retries with exponential backoff, survives worker
// restarts), else an in-process async queue with the same status API
// (free-tier fallback). BullMQ 6.x requires maxRetriesPerRequest: null on
// blocking connections — set explicitly below.
//
// Redis policy (services/redisPolicy.js): when Redis is REQUIRED
// (REDIS_REQUIRED=true, or production with REDIS_URL configured) enqueue
// fails closed with 503 — a job is never silently accepted into the
// in-process fallback where a restart would lose it. Dev / explicit
// opt-out keeps the fallback.
//
// Every job also gets a durable Mongo record (models/Job) when Mongo is
// connected: ownership/status/result survive restarts and are shared
// across instances, delete-my-data can erase queued+retained jobs, a TTL
// index expires retained data, and in fallback mode queued/running
// records are re-executed on startup via recoverJobs().
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { redisRequired, RedisUnavailableError } = require('./redisPolicy');

const jobs = new Map(); // status cache / fallback store (last 100)
const handlers = {};
let bullQueue = null; let bullWorker = null; let bullConnection = null;

function registerHandler(type, fn) { handlers[type] = fn; }
const queueBackend = () => (bullQueue ? 'bullmq-redis'
  : redisRequired() ? 'redis-unavailable-required' : 'in-process-fallback');
const jobRetentionMs = () => Math.max(1, Number(process.env.JOB_RETENTION_DAYS || 30)) * 24 * 3600 * 1000;
const mongoReady = () => mongoose.connection.readyState === 1;

async function execute(type, payload) {
  if (!handlers[type]) throw new Error(`No handler for job type ${type}`);
  return handlers[type](payload);
}

function remember(job) {
  jobs.set(job.id, job);
  if (jobs.size > 100) jobs.delete(jobs.keys().next().value);
}

// Results can be large (benchmark); cap what we retain durably.
function capResult(result) {
  if (result === undefined) return null;
  try {
    const json = JSON.stringify(result);
    if (json && json.length > 256 * 1024) return { truncated: true, bytes: json.length };
  } catch { return { truncated: true }; }
  return result;
}

async function persistJob(job) {
  if (!mongoReady()) return;
  try {
    const Job = require('../models/Job');
    await Job.updateOne({ _id: job.id }, {
      $set: {
        type: job.type, ownerId: job.ownerId, adminOnly: job.adminOnly,
        status: job.status, backend: job.backend || queueBackend(),
        payload: job.payload || {}, result: capResult(job.result),
        error: job.error || null, attemptsMade: job.attemptsMade || 0,
        startedAt: job.startedAt ? new Date(job.startedAt) : null,
        finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
        expiresAt: new Date(Date.now() + jobRetentionMs()),
      },
      $setOnInsert: { createdAt: job.createdAt ? new Date(job.createdAt) : new Date() },
    }, { upsert: true });
  } catch { /* durable record is best-effort; execution path unaffected */ }
}

function jobView(record) {
  if (!record) return null;
  const created = record.createdAt instanceof Date ? record.createdAt.toISOString() : record.createdAt;
  return {
    id: record.id || String(record._id), type: record.type,
    backend: record.backend, ownerId: record.ownerId || null,
    adminOnly: Boolean(record.adminOnly), status: record.status,
    attemptsMade: record.attemptsMade || 0,
    result: record.result ?? undefined, error: record.error || undefined,
    createdAt: created,
    startedAt: record.startedAt instanceof Date ? record.startedAt.toISOString() : record.startedAt,
    finishedAt: record.finishedAt instanceof Date ? record.finishedAt.toISOString() : record.finishedAt,
  };
}

function initBull() {
  if (!process.env.REDIS_URL || bullQueue) return Boolean(bullQueue);
  try {
    const { Queue, Worker } = require('bullmq');
    // BullMQ docs: blocking connections must use maxRetriesPerRequest: null.
    bullConnection = { url: process.env.REDIS_URL, maxRetriesPerRequest: null };
    const queueName = process.env.BULLMQ_QUEUE_NAME || (process.env.NODE_ENV === 'test' ? `hireready-jobs-test-${process.pid}` : 'hireready-jobs');
    bullQueue = new Queue(queueName, { connection: bullConnection });
    bullWorker = new Worker(queueName, async (bullJob) => {
      const { jobId, type, payload, ownerId, adminOnly } = bullJob.data;
      const record = jobs.get(jobId) || { id: jobId, type, payload, ownerId: ownerId || null, adminOnly: Boolean(adminOnly), backend: 'bullmq-redis', createdAt: new Date(bullJob.timestamp).toISOString() };
      record.status = 'running'; record.startedAt = new Date().toISOString();
      record.attemptsMade = bullJob.attemptsMade;
      remember(record);
      await persistJob(record);
      try {
        record.result = await execute(type, payload);
        record.status = 'completed';
      } catch (err) {
        record.status = 'failed'; record.error = err.message;
        record.finishedAt = new Date().toISOString();
        await persistJob(record);
        throw err; // let BullMQ retry with backoff
      }
      record.finishedAt = new Date().toISOString();
      await persistJob(record);
      return capResult(record.result);
    }, {
      connection: bullConnection,
      // Faster crash recovery than BullMQ defaults (30s lock + 30s stalled
      // check): a worker that dies mid-job leaves the job 'active' until
      // its lock expires and the stalled checker requeues it. A live
      // worker renews the lock automatically, so a shorter lock only
      // matters if the event loop is blocked longer than lockDuration.
      lockDuration: Number(process.env.BULLMQ_LOCK_DURATION_MS || 15000),
      stalledInterval: Number(process.env.BULLMQ_STALLED_INTERVAL_MS || 5000),
      maxStalledCount: Number(process.env.BULLMQ_MAX_STALLED_COUNT || 2),
    });
    bullWorker.on('error', () => { /* keep queue; jobs remain durable in Redis */ });
    bullQueue.on('error', () => { /* surfaced on enqueue */ });
    return true;
  } catch { bullQueue = null; bullWorker = null; return false; }
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new RedisUnavailableError(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function runInProcess(job) {
  job.status = 'running'; job.startedAt = new Date().toISOString();
  await persistJob(job);
  try { job.result = await execute(job.type, job.payload); job.status = 'completed'; }
  catch (err) { job.status = 'failed'; job.error = err.message; }
  job.finishedAt = new Date().toISOString();
  await persistJob(job);
  return job;
}

async function enqueue(type, payload = {}, opts = {}) {
  if (!handlers[type]) throw new Error(`No handler for job type ${type}`);
  // Every job is owned. ownerId/adminOnly travel with the durable BullMQ
  // payload and the Mongo record so ownership survives restarts.
  const job = { id: crypto.randomUUID(), type, payload, status: 'queued',
    ownerId: opts.ownerId ? String(opts.ownerId) : null,
    adminOnly: Boolean(opts.adminOnly),
    createdAt: new Date().toISOString() };
  const required = redisRequired();
  if (required && !process.env.REDIS_URL) {
    throw new RedisUnavailableError('REDIS_REQUIRED is set but REDIS_URL is not configured; job not accepted.');
  }
  remember(job);
  initBull();
  if (bullQueue) {
    try {
      const opTimeout = Number(process.env.REDIS_OP_TIMEOUT_MS || 5000);
      await withTimeout(bullQueue.waitUntilReady(), opTimeout, 'Redis queue is unavailable; job not accepted.');
      await withTimeout(bullQueue.add(type, { jobId: job.id, type, payload, ownerId: job.ownerId, adminOnly: job.adminOnly }, {
        jobId: job.id,
        attempts: opts.attempts ?? 3,
        backoff: { type: 'exponential', delay: opts.backoffMs ?? 1000 },
        delay: opts.delayMs ?? 0,
        removeOnComplete: 100, removeOnFail: 100,
      }), opTimeout, 'Redis queue is unavailable; job not accepted.');
      job.backend = 'bullmq-redis';
      await persistJob(job);
      return job;
    } catch (err) {
      jobs.delete(job.id);
      if (required) {
        throw err instanceof RedisUnavailableError ? err
          : new RedisUnavailableError('Redis queue is unavailable; job not accepted.');
      }
      // Dev fallback only: Redis configured but broken and not required.
      bullQueue = null; bullWorker = null;
      remember(job);
    }
  } else if (required) {
    jobs.delete(job.id);
    throw new RedisUnavailableError('Redis queue is unavailable; job not accepted.');
  }
  job.backend = 'in-process-fallback';
  await persistJob(job);
  setImmediate(() => { runInProcess(job).catch(() => {}); });
  return job;
}

async function getJob(id) {
  const cached = jobs.get(id);
  initBull();
  if (bullQueue) {
    try {
      const bullJob = await withTimeout(bullQueue.getJob(id),
        Number(process.env.REDIS_OP_TIMEOUT_MS || 5000), 'Redis queue is unavailable.');
      if (bullJob) {
        const state = await bullJob.getState();
        return {
          id, type: bullJob.data.type, backend: 'bullmq-redis',
          ownerId: bullJob.data.ownerId || cached?.ownerId || null,
          adminOnly: Boolean(bullJob.data.adminOnly ?? cached?.adminOnly),
          status: state === 'completed' ? 'completed'
            : state === 'failed' ? 'failed'
              : state === 'active' ? 'running' : 'queued',
          attemptsMade: bullJob.attemptsMade,
          result: bullJob.returnvalue ?? cached?.result,
          error: bullJob.failedReason || cached?.error,
          createdAt: cached?.createdAt || new Date(bullJob.timestamp).toISOString(),
          startedAt: cached?.startedAt, finishedAt: cached?.finishedAt,
        };
      }
    } catch (err) {
      if (redisRequired() && !cached) throw err instanceof RedisUnavailableError ? err : new RedisUnavailableError();
      /* else fall through to cache / Mongo record */
    }
  }
  if (cached) return cached;
  if (mongoReady()) {
    try {
      const Job = require('../models/Job');
      const record = await Job.findById(id).lean();
      if (record) return jobView(record);
    } catch { /* fall through */ }
  }
  return null;
}

// Scoped listing: owners see their jobs; admins see all. Admin-only jobs
// are hidden from non-admins even in lists. Merges in-process cache,
// BullMQ (survives restarts / other instances) and Mongo records.
async function listJobs(viewer = {}) {
  const byId = new Map();
  for (const j of jobs.values()) byId.set(j.id, j);
  initBull();
  if (bullQueue) {
    try {
      const bullJobs = await withTimeout(
        bullQueue.getJobs(['waiting', 'active', 'completed', 'failed', 'delayed'], 0, 99),
        Number(process.env.REDIS_OP_TIMEOUT_MS || 5000), 'Redis queue is unavailable.');
      for (const bj of bullJobs) {
        const id = bj.data.jobId || String(bj.id);
        if (!byId.has(id)) {
          byId.set(id, {
            id, type: bj.data.type, backend: 'bullmq-redis',
            ownerId: bj.data.ownerId || null, adminOnly: Boolean(bj.data.adminOnly),
            status: bj.finishedOn ? (bj.failedReason ? 'failed' : 'completed') : (bj.processedOn ? 'running' : 'queued'),
            attemptsMade: bj.attemptsMade, result: bj.returnvalue ?? undefined,
            error: bj.failedReason || undefined,
            createdAt: new Date(bj.timestamp).toISOString(),
          });
        }
      }
    } catch (err) {
      if (redisRequired() && byId.size === 0) throw err instanceof RedisUnavailableError ? err : new RedisUnavailableError();
    }
  }
  if (mongoReady()) {
    try {
      const Job = require('../models/Job');
      const query = viewer.role === 'admin' ? {} : { ownerId: String(viewer.id), adminOnly: { $ne: true } };
      const records = await Job.find(query).sort({ createdAt: -1 }).limit(50).lean();
      for (const r of records) if (!byId.has(String(r._id))) byId.set(String(r._id), jobView(r));
    } catch { /* cache/BullMQ view still returned */ }
  }
  return [...byId.values()]
    .filter((j) => viewer.role === 'admin' || ((j.ownerId && j.ownerId === String(viewer.id)) && !j.adminOnly))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 20)
    .map(({ payload, ...rest }) => rest);
}

// Ownership gate shared by status/result reads. Returns true only if the
// viewer owns the job or is admin; admin-only jobs require admin
// regardless of owner. Callers respond 404 on false so existence is not
// leaked.
function canViewJob(job, viewer = {}) {
  if (!job) return false;
  if (job.adminOnly) return viewer.role === 'admin';
  if (viewer.role === 'admin') return true;
  return Boolean(job.ownerId) && job.ownerId === String(viewer.id);
}

// Delete-my-data / account deletion: erase the owner's queued, running
// and retained jobs from every store (in-process, BullMQ, Mongo).
// A job already executing may finish its handler, but its record/result
// is removed and handlers re-check ownership of the underlying data.
async function deleteJobsForOwner(ownerId) {
  const oid = String(ownerId);
  let deleted = 0;
  for (const [id, j] of [...jobs.entries()]) {
    if (j.ownerId === oid) { jobs.delete(id); deleted += 1; }
  }
  initBull();
  if (bullQueue) {
    try {
      const bullJobs = await withTimeout(
        bullQueue.getJobs(['waiting', 'active', 'completed', 'failed', 'delayed', 'paused'], 0, 499),
        Number(process.env.REDIS_OP_TIMEOUT_MS || 5000), 'Redis queue is unavailable.');
      for (const bj of bullJobs) {
        if (String(bj.data.ownerId || '') === oid) {
          try { await bj.remove(); deleted += 1; } catch { /* active job: record still erased below */ }
        }
      }
    } catch { /* Mongo/memory erasure still proceeds */ }
  }
  if (mongoReady()) {
    try {
      const Job = require('../models/Job');
      const r = await Job.deleteMany({ ownerId: oid });
      deleted = Math.max(deleted, r.deletedCount || 0);
    } catch { /* ignore */ }
  }
  return deleted;
}

// Restart recovery for in-process fallback mode: jobs that were queued or
// running when the process died are re-executed from their Mongo record.
// Handlers must be idempotent (resume-reparse / report-regenerate /
// benchmark all are). In Redis mode BullMQ owns recovery, so this is a
// no-op. Returns the number of jobs recovered.
async function recoverJobs() {
  if (!mongoReady() || process.env.REDIS_URL) return 0;
  const Job = require('../models/Job');
  const stale = await Job.find({ status: { $in: ['queued', 'running'] } })
    .sort({ createdAt: 1 }).limit(50).lean();
  let recovered = 0;
  for (const record of stale) {
    if (!handlers[record.type]) continue;
    const job = {
      id: String(record._id), type: record.type, payload: record.payload || {},
      ownerId: record.ownerId, adminOnly: record.adminOnly, status: 'queued',
      backend: 'in-process-fallback', createdAt: record.createdAt?.toISOString?.() || new Date().toISOString(),
    };
    remember(job);
    recovered += 1;
    setImmediate(() => { runInProcess(job).catch(() => {}); });
  }
  return recovered;
}

async function closeQueue() {
  // Bounded: Worker/Queue close() can hang forever when Redis is
  // unreachable; shutdown and fail-closed recovery must not hang with it.
  const bounded = (p) => Promise.race([
    Promise.resolve(p).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (bullWorker) await bounded(bullWorker.close(true));
  if (bullQueue) await bounded(bullQueue.close());
  bullWorker = null; bullQueue = null; bullConnection = null;
}

module.exports = {
  enqueue, getJob, listJobs, canViewJob, registerHandler, queueBackend,
  initBull, closeQueue, deleteJobsForOwner, recoverJobs, persistJob,
};
