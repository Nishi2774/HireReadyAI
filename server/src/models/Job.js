const mongoose = require('mongoose');

// Durable background-job record. BullMQ/Redis owns execution when Redis is
// configured; this Mongo record is the ownership/status ledger that
// survives API restarts and is shared across instances, so job list/get,
// delete-my-data and retention work even after the in-process cache is
// gone. In in-process fallback mode it also enables restart recovery:
// queued/running records are re-executed on startup (queue.recoverJobs).
// Payloads are stored here (they contain only ids, never resume text) so
// recovery does not need the original request. Results are size-capped
// by the queue before persisting. expiresAt has a TTL index: retained
// job data self-deletes after JOB_RETENTION_DAYS (default 30).
const jobSchema = new mongoose.Schema({
  _id: { type: String }, // queue-generated UUID, same id as BullMQ jobId
  type: { type: String, required: true, index: true },
  ownerId: { type: String, default: null, index: true },
  adminOnly: { type: Boolean, default: false },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], default: 'queued', index: true },
  backend: { type: String, default: 'in-process-fallback' },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
  result: { type: mongoose.Schema.Types.Mixed, default: null },
  error: { type: String, default: null },
  attemptsMade: { type: Number, default: 0 },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

jobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
jobSchema.index({ ownerId: 1, createdAt: -1 });

module.exports = mongoose.models.Job || mongoose.model('Job', jobSchema);
