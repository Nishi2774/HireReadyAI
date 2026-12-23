// Live Redis/BullMQ integration. Runs only when REDIS_URL is set (CI provides
// a redis service container; locally: REDIS_URL=redis://localhost:6379 npm test).
process.env.NODE_ENV = 'test';
// Unique queue per test process: stale jobs from an earlier run against
// the same Redis must never leak into this run.
process.env.BULLMQ_QUEUE_NAME = `hireready-jobs-it-${process.pid}`;
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const hasRedis = Boolean(process.env.REDIS_URL);
const maybe = hasRedis ? test : test.skip;

after(async () => {
  try { await require('../src/services/queue').closeQueue(); } catch { /* ignore */ }
  try { await require('../src/services/cache').closeCache(); } catch { /* ignore */ }
});

maybe('real Redis: cache ping/set/get/del + TTL', async () => {
  const cache = require('../src/services/cache');
  assert.equal(await cache.cachePing(), true);
  assert.equal(cache.cacheBackend(), 'redis');
  await cache.cacheSet('it:key', { hello: 'redis' }, 30);
  assert.deepEqual(await cache.cacheGet('it:key'), { hello: 'redis' });
  await cache.cacheDel('it:');
  assert.equal(await cache.cacheGet('it:key'), null);
});

maybe('BullMQ: job completes, failing job retries then succeeds, status from Redis', async () => {
  const queue = require('../src/services/queue');
  let attempts = 0;
  queue.registerHandler('it-flaky', async () => {
    attempts += 1;
    if (attempts < 3) throw new Error('flaky failure');
    return { ok: true, attempts };
  });
  const job = await queue.enqueue('it-flaky', {}, { attempts: 3, backoffMs: 100 });
  assert.equal(job.backend, 'bullmq-redis');
  let view;
  for (let i = 0; i < 50; i++) {
    view = await queue.getJob(job.id);
    if (view.status === 'completed' || view.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(view.status, 'completed');
  assert.equal(attempts, 3, 'retried with backoff until success');
  assert.equal(view.result.ok, true);
});

maybe('BullMQ: queued job survives worker restart (payload durable in Redis)', async () => {
  const queue = require('../src/services/queue');
  const { Queue } = require('bullmq');
  let ran = false;
  queue.registerHandler('it-restart', async (payload) => { ran = payload.marker; return { marker: payload.marker }; });
  // Stop the worker FIRST, then enqueue directly into Redis. (Enqueueing
  // while the previous test's worker is still running lets it pick the
  // job up immediately; force-closing then strands it 'active' until
  // BullMQ stalled-job detection — a different scenario, and the cause
  // of the CI failure this ordering fixes.)
  await queue.closeQueue();
  const rawQueue = new Queue(process.env.BULLMQ_QUEUE_NAME, {
    connection: { url: process.env.REDIS_URL, maxRetriesPerRequest: null },
  });
  const jobId = `it-restart-${Date.now()}`;
  await rawQueue.add('it-restart', { jobId, type: 'it-restart', payload: { marker: 'survived' } },
    { jobId, attempts: 2, backoff: { type: 'exponential', delay: 100 } });
  await rawQueue.close();
  assert.equal(ran, false, 'no worker ran the job before restart');
  // Restart worker: it must pick the durable queued job up from Redis.
  queue.initBull();
  let view;
  for (let i = 0; i < 50; i++) {
    view = await queue.getJob(jobId);
    if (view?.status === 'completed' || view?.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(view.status, 'completed');
  assert.equal(ran, 'survived');
});

maybe('BullMQ: delayed (queued) job survives worker restart before it runs', async () => {
  const queue = require('../src/services/queue');
  let ran = null;
  queue.registerHandler('it-delayed-restart', async (payload) => { ran = payload.marker; return { marker: payload.marker }; });
  const job = await queue.enqueue('it-delayed-restart', { marker: 'after-restart' }, { delayMs: 1500, attempts: 2, backoffMs: 100 });
  assert.equal(job.backend, 'bullmq-redis');
  // Restart the worker while the job is still queued/delayed.
  await queue.closeQueue();
  queue.initBull();
  let view;
  for (let i = 0; i < 60; i++) {
    view = await queue.getJob(job.id);
    if (view?.status === 'completed' || view?.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(view.status, 'completed');
  assert.equal(ran, 'after-restart');
});

maybe('Redis required + unavailable during processing: enqueue fails closed, no in-process run', async () => {
  const queue = require('../src/services/queue');
  let ran = 0;
  queue.registerHandler('it-must-not-run-locally', async () => { ran += 1; return {}; });
  const savedUrl = process.env.REDIS_URL;
  const savedRequired = process.env.REDIS_REQUIRED;
  try {
    await queue.closeQueue();
    process.env.REDIS_REQUIRED = 'true';
    process.env.REDIS_URL = 'redis://127.0.0.1:6399'; // closed port
    process.env.REDIS_OP_TIMEOUT_MS = '1500';
    await assert.rejects(
      () => queue.enqueue('it-must-not-run-locally', {}),
      /Redis/,
    );
    assert.equal(ran, 0, 'handler must not run via in-process fallback');
  } finally {
    await queue.closeQueue();
    process.env.REDIS_URL = savedUrl;
    if (savedRequired === undefined) delete process.env.REDIS_REQUIRED;
    else process.env.REDIS_REQUIRED = savedRequired;
    delete process.env.REDIS_OP_TIMEOUT_MS;
    queue.initBull();
  }
});
