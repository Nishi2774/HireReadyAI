const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const codingAttemptSchema = new mongoose.Schema({
  problemId: String, title: String, code: { type: String, default: '' },
  score: Number, passedCount: Number, total: Number,
  solved: { type: Boolean, default: false },
  results: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  password: { type: String, required: true, minlength: 6, select: false },
  targetRole: { type: String, default: 'SDE', trim: true },
  role: { type: String, enum: ['student', 'admin'], default: 'student', index: true },
  refreshTokens: { type: [{ tokenHash: String, familyId: String, expiresAt: Date, rotatedAt: { type: Date, default: null }, revokedAt: { type: Date, default: null }, createdAt: { type: Date, default: Date.now } }], default: [], select: false },
  skills: { type: [String], default: [] },
  // Resume/profile analysis
  // Raw resume/project text is stored AES-256-GCM encrypted (services/crypto),
  // as are structuredProfile project descriptions / skill evidence /
  // experience responsibilities and jdAnalysis skill evidence (pre-save hook
  // below; routes/profile.js decrypts for the owner API only). Only minimised
  // metadata (project name/tech, skill names, scores) stays plaintext.
  resumeTextEncrypted: { type: String, default: '' },
  projectTextEncrypted: { type: String, default: '' },
  encryptionSource: { type: String, default: '' },
  structuredProfile: { type: mongoose.Schema.Types.Mixed, default: null },
  jdAnalysis: { type: mongoose.Schema.Types.Mixed, default: null },
  extractedSkills: { type: [String], default: [] },
  matchedSkills: { type: [String], default: [] },
  gaps: { type: [String], default: [] },
  readinessScore: { type: Number, default: 0 },
  // Latest 30-day plan: { generatedAt, focusAreas:[], plan30:[{week,focus,tasks}] }
  plan: { type: mongoose.Schema.Types.Mixed, default: null },
  // Last resume/profile save; drives RETENTION_RESUME_DAYS cleanup.
  resumeUpdatedAt: { type: Date, default: null },
  codingAttempts: { type: [codingAttemptSchema], default: [] },
}, { timestamps: true });

userSchema.pre('save', function encryptStructuredProfileFields(next) {
  try {
    const { encryptStructuredProfile, encryptJdAnalysis } = require('../services/crypto');
    if (this.structuredProfile) {
      this.structuredProfile = encryptStructuredProfile(this.structuredProfile);
      this.markModified('structuredProfile');
    }
    if (this.jdAnalysis) {
      this.jdAnalysis = encryptJdAnalysis(this.jdAnalysis);
      this.markModified('jdAnalysis');
    }
    next();
  } catch (err) { next(err); }
});
userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});
userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(), name: this.name, email: this.email,
    targetRole: this.targetRole, role: this.role || 'student', skills: this.skills,
    readinessScore: this.readinessScore, createdAt: this.createdAt,
  };
};

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
