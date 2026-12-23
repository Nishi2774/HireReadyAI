const mongoose = require('mongoose');

// Questions are snapshotted into the interview so scoring/reporting stays
// stable even if the built-in bank changes later.
const questionSnapshot = new mongoose.Schema({
  qid: String, question: String, topic: String, difficulty: String, type: String,
  hint: String, keywords: [String], idealPoints: [String], followUp: String,
  // Marking rubric snapshot (required/optional/advanced concepts,
  // misconceptions, example expectation) — returned with feedback, never
  // exposed in currentQuestion() before answering.
  rubric: { type: mongoose.Schema.Types.Mixed, default: null },
  isFollowUp: { type: Boolean, default: false },
  isPersonalized: { type: Boolean, default: false },
  codingProblemId: { type: String, default: null },
}, { _id: false });

const answerSchema = new mongoose.Schema({
  qid: String, question: String, topic: String, answer: { type: String, default: '' },
  timeTakenSec: { type: Number, default: 0 },
  skipped: { type: Boolean, default: false },
  isFollowUp: { type: Boolean, default: false },
  scores: {
    technicalDepth: { type: Number, default: 0 }, relevance: { type: Number, default: 0 },
    communication: { type: Number, default: 0 },
    clarityAssertiveness: { type: Number, default: 0 },
    // Deprecated alias of clarityAssertiveness (same value), kept so old
    // records/clients keep working.
    confidence: { type: Number, default: 0 },
  },
  overall: { type: Number, default: 0 },
  strengths: [String], improvements: [String], idealPoints: [String],
  misconceptions: [String], breakdown: { type: mongoose.Schema.Types.Mixed, default: null },
  provider: { type: String, default: 'local-semantic' }, difficulty: String,
  evidence: { type: [mongoose.Schema.Types.Mixed], default: [] },
  rubric: { type: mongoose.Schema.Types.Mixed, default: null },
  rubricAssessment: { type: mongoose.Schema.Types.Mixed, default: null },
}, { _id: false, timestamps: true });

const interviewSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  role: { type: String, default: 'SDE' },
  company: { type: String, default: 'General' },
  adaptiveLevel: { type: Number, default: 3 }, // 1..5, moves with performance
  interviewerLog: { type: [String], default: [] },
  memory: { type: mongoose.Schema.Types.Mixed, default: null },
  type: { type: String, enum: ['Technical', 'Project Viva', 'HR', 'Coding', 'Mixed'], default: 'Mixed' },
  difficulty: { type: String, enum: ['Easy', 'Medium', 'Hard'], default: 'Medium' },
  status: { type: String, enum: ['in_progress', 'completed'], default: 'in_progress' },
  questions: { type: [questionSnapshot], default: [] },
  currentIndex: { type: Number, default: 0 },
  answers: { type: [answerSchema], default: [] },
  followUpsUsed: { type: Number, default: 0 },
  codingProblem: { type: mongoose.Schema.Types.Mixed, default: null },
  report: { type: mongoose.Schema.Types.Mixed, default: null },
  completedAt: { type: Date, default: null },
  // Atomic claim for answer/skip/end so concurrent submissions cannot
  // double-answer the same question (see routes/interviews.js). A lock
  // older than the claim TTL is treated as abandoned (crashed request).
  processingLock: {
    token: { type: String, default: null },
    at: { type: Date, default: null },
  },
}, { timestamps: true });

interviewSchema.methods.currentQuestion = function currentQuestion() {
  const q = this.questions[this.currentIndex];
  if (!q || this.status === 'completed') return null;
  return {
    id: q.qid, question: q.question, topic: q.topic, difficulty: q.difficulty,
    type: q.type, hint: q.hint, isFollowUp: !!q.isFollowUp,
    isPersonalized: !!q.isPersonalized, codingProblemId: q.codingProblemId || null,
  };
};
interviewSchema.methods.toPublic = function toPublic({ full = false } = {}) {
  const base = {
    id: this._id.toString(), role: this.role, company: this.company || 'General', adaptiveLevel: this.adaptiveLevel || 3, type: this.type, difficulty: this.difficulty,
    status: this.status, totalQuestions: this.questions.length,
    currentIndex: this.currentIndex, currentQuestion: this.currentQuestion(),
    answers: this.answers, codingProblem: this.codingProblem,
    createdAt: this.createdAt, completedAt: this.completedAt,
  };
  if (full || this.status === 'completed') base.report = this.report;
  if (this.report) base.overallScore = this.report.overallScore;
  return base;
};

interviewSchema.index({ user: 1, createdAt: -1 });
interviewSchema.index({ user: 1, status: 1 });
module.exports = mongoose.models.Interview || mongoose.model('Interview', interviewSchema);
