// Data-retention cleanup. Configurable via env (days; 0 = keep forever,
// the default for user content so nothing is deleted by surprise):
//   RETENTION_INTERVIEW_DAYS   delete interviews older than N days
//   RETENTION_RESUME_DAYS      clear stored resume/profile older than N
//                              days (by User.resumeUpdatedAt)
//   RETENTION_SUBMISSION_DAYS  drop coding attempts older than N days
//   JOB_RETENTION_DAYS         retained job records (default 30; also
//                              enforced continuously by the Job TTL index)
// runRetentionCleanup() is called at startup and on an interval from
// server.js (RETENTION_CLEANUP_INTERVAL_MS, default 24h). It is safe to
// run from multiple instances: every operation is a conditional delete.
const DAY_MS = 24 * 3600 * 1000;

function retentionConfig(env = process.env) {
  const days = (name, fallback) => {
    const n = Number(env[name]);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    interviewDays: days('RETENTION_INTERVIEW_DAYS', 0),
    resumeDays: days('RETENTION_RESUME_DAYS', 0),
    submissionDays: days('RETENTION_SUBMISSION_DAYS', 0),
    jobDays: days('JOB_RETENTION_DAYS', 30),
  };
}

async function runRetentionCleanup(config = retentionConfig(), now = new Date()) {
  const Interview = require('../models/Interview');
  const User = require('../models/User');
  const Job = require('../models/Job');
  const cutoff = (d) => new Date(now.getTime() - d * DAY_MS);
  const result = { interviews: 0, resumes: 0, submissions: 0, jobs: 0, config };

  if (config.interviewDays > 0) {
    const r = await Interview.deleteMany({ createdAt: { $lt: cutoff(config.interviewDays) } });
    result.interviews = r.deletedCount || 0;
  }
  if (config.resumeDays > 0) {
    const r = await User.updateMany(
      { resumeUpdatedAt: { $lt: cutoff(config.resumeDays) }, resumeTextEncrypted: { $ne: '' } },
      { $set: {
        resumeTextEncrypted: '', projectTextEncrypted: '', structuredProfile: null,
        jdAnalysis: null, extractedSkills: [], matchedSkills: [], gaps: [],
        readinessScore: 0, resumeUpdatedAt: null,
      } },
    );
    result.resumes = r.modifiedCount || 0;
  }
  if (config.submissionDays > 0) {
    // codingAttempts is an embedded array; pull expired attempts per user.
    const users = await User.find({ 'codingAttempts.createdAt': { $lt: cutoff(config.submissionDays) } })
      .select('_id codingAttempts').lean();
    for (const u of users) {
      const kept = (u.codingAttempts || []).filter((a) => !a.createdAt || new Date(a.createdAt) >= cutoff(config.submissionDays));
      const removed = (u.codingAttempts || []).length - kept.length;
      if (removed > 0) {
        await User.updateOne({ _id: u._id }, { $set: { codingAttempts: kept } });
        result.submissions += removed;
      }
    }
  }
  if (config.jobDays > 0) {
    // TTL index handles this continuously; explicit sweep covers records
    // written before the TTL existed / with a since-shortened policy.
    const r = await Job.deleteMany({ createdAt: { $lt: cutoff(config.jobDays) } });
    result.jobs = r.deletedCount || 0;
  }
  return result;
}

function scheduleRetentionCleanup() {
  const intervalMs = Number(process.env.RETENTION_CLEANUP_INTERVAL_MS || DAY_MS);
  const run = () => runRetentionCleanup()
    .then((r) => { if (r.interviews || r.resumes || r.submissions || r.jobs) console.log('[retention]', JSON.stringify(r)); })
    .catch((err) => console.error('[retention] cleanup failed:', err.message));
  run();
  if (intervalMs > 0) {
    const timer = setInterval(run, intervalMs);
    if (timer.unref) timer.unref();
    return timer;
  }
  return null;
}

module.exports = { retentionConfig, runRetentionCleanup, scheduleRetentionCleanup };
