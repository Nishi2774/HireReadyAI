const mongoose = require('mongoose');

// Persisted metrics counters (single 'global' document, $inc-updated by
// every API instance). In-process metrics reset on restart and diverge
// between instances; this document is the cross-restart/cross-instance
// aggregate the admin /api/metrics endpoint reports. Latency is kept as
// a histogram so percentiles can be estimated after aggregation.
// Per-instance heartbeat rows (instanceId set) show which instances have
// reported and when, without affecting the global totals.
const metricsSchema = new mongoose.Schema({
  _id: { type: String }, // 'global' or `instance:<id>`
  requests: { type: Number, default: 0 },
  errors: { type: Number, default: 0 },
  latencyCount: { type: Number, default: 0 },
  latencySumMs: { type: Number, default: 0 },
  latencyBuckets: { type: [Number], default: [] }, // see observability.LATENCY_BUCKETS_MS
  aiExternalCalls: { type: Number, default: 0 },
  aiLocalCalls: { type: Number, default: 0 },
  aiEstimatedCostUsd: { type: Number, default: 0 },
  codingRuns: { type: Number, default: 0 },
  uploads: { type: Number, default: 0 },
  firstSeenAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
}, { timestamps: true, suppressReservedKeysWarning: true });

module.exports = mongoose.models.Metrics || mongoose.model('Metrics', metricsSchema);
