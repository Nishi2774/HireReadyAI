const router = require('express').Router();
const multer = require('multer');
const { perUserLimiter } = require('../middleware/rateLimit');
const { recordUpload } = require('../services/observability');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, badRequest } = require('../middleware/error');
const { analyzeProfile } = require('../data/skills');
const { parseStructured, matchJobDescription, extractTextFromUpload, detectUploadKind } = require('../services/resumeParser');
const { encryptText, decryptText, encryptStructuredProfile, decryptStructuredProfile, encryptJdAnalysis, decryptJdAnalysis } = require('../services/crypto');
const Interview = require('../models/Interview');

// Stricter per-user limit (resume analysis is CPU/parse heavy).
const uploadLimiter = perUserLimiter({
  envName: 'RATE_LIMIT_RESUME_PER_15M', limit: 20,
  message: 'Too many uploads/analyses. Please retry in a few minutes.',
});
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, fieldSize: 64 * 1024, parts: 6 },
});

// --- Upload validation (route-level; extraction lives in resumeParser) ---
const MIME_BY_KIND = {
  pdf: ['application/pdf'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};
// Generic binary MIME some browsers/OSes send; magic bytes + extension
// still must agree, so this does not weaken content verification.
const GENERIC_MIMES = ['application/octet-stream', 'binary/octet-stream', ''];
function validateUploadMeta(file, kind) {
  const name = String(file.originalname || '');
  if (kind === 'pdf' && !/\.pdf$/i.test(name)) return 'File extension must be .pdf for a PDF resume.';
  if (kind === 'docx' && !/\.docx$/i.test(name)) return 'File extension must be .docx for a DOCX resume.';
  const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (!GENERIC_MIMES.includes(mime) && !MIME_BY_KIND[kind].includes(mime)) {
    return `File type (${mime || 'unknown'}) does not match its ${kind.toUpperCase()} content.`;
  }
  return null;
}
// DOCX is a ZIP: reject zip-bomb shapes before the parser expands them.
// Reads only the central directory (entry count + declared uncompressed
// sizes); malformed archives are rejected here as a clean 400.
const MAX_DOCX_ENTRIES = 200;
const MAX_DOCX_UNCOMPRESSED = 20 * 1024 * 1024;
function validateDocxArchive(buffer) {
  // End-of-central-directory record is in the last 64KB (+ comment).
  const tailStart = Math.max(0, buffer.length - (65536 + 22));
  let eocd = -1;
  for (let i = buffer.length - 22; i >= tailStart; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return 'DOCX archive is malformed (no central directory).';
  const entries = buffer.readUInt16LE(eocd + 10);
  if (entries > MAX_DOCX_ENTRIES) return 'DOCX archive has too many entries.';
  let offset = buffer.readUInt32LE(eocd + 16);
  let totalUncompressed = 0;
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      return 'DOCX archive is malformed (bad central directory).';
    }
    totalUncompressed += buffer.readUInt32LE(offset + 24);
    if (totalUncompressed > MAX_DOCX_UNCOMPRESSED) return 'DOCX content expands too large (possible zip bomb).';
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  return null;
}
// Parser timeout: a malformed/hostile file must yield a clean 400, never
// hang the request. (The underlying parser may keep running in-process;
// the response is bounded regardless — see RESUME_PARSE_TIMEOUT_MS.)
async function extractWithTimeout(buffer, kind) {
  const timeoutMs = Number(process.env.RESUME_PARSE_TIMEOUT_MS || 8000);
  let timer;
  try {
    return await Promise.race([
      extractTextFromUpload(buffer, kind),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(
          new Error(`Could not parse that ${kind.toUpperCase()} file in time. Try exporting it again or paste the text.`),
          { status: 400 })), timeoutMs);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

const PRIVACY = {
  stored: 'Your raw resume/project text is stored AES-256-GCM encrypted, as are extracted project descriptions, skill evidence and experience responsibilities; only minimised metadata (project names/tech, skill names, scores) is stored readable to personalise interviews.',
  externalAI: process.env.OPENAI_API_KEY
    ? 'An external AI provider is configured: interview answers are sent to it for semantic grading (disclosed per answer).'
    : 'No external AI provider is configured: scoring happens locally on this server.',
  control: 'Use Delete my data to erase resume, interviews, coding attempts and plan.',
};

function profileView(user) {
  return {
    extractedSkills: user.extractedSkills || [], matchedSkills: user.matchedSkills || [],
    gaps: user.gaps || [], readinessScore: user.readinessScore || 0,
    targetRole: user.targetRole || 'SDE',
    resumeText: decryptText(user.resumeTextEncrypted), projectText: decryptText(user.projectTextEncrypted),
    skills: user.skills || [],
    // Owner-only decryption of extracted free text (ciphertext at rest).
    structuredProfile: user.structuredProfile ? decryptStructuredProfile(user.structuredProfile) : null,
    jdAnalysis: user.jdAnalysis ? decryptJdAnalysis(user.jdAnalysis) : null,
    encryptionSource: user.encryptionSource || '',
    privacy: PRIVACY,
  };
}

async function saveAnalysis(user, { resumeText, projectText, targetRole }) {
  const analysis = analyzeProfile({ resumeText, projectText, targetRole: targetRole || user.targetRole });
  const structured = parseStructured(`${resumeText}\nProjects\n${projectText}`);
  const encResume = encryptText(resumeText); const encProject = encryptText(projectText);
  const fields = {
    resumeTextEncrypted: encResume.ciphertext, projectTextEncrypted: encProject.ciphertext,
    encryptionSource: encResume.source, structuredProfile: encryptStructuredProfile(structured),
    targetRole: analysis.targetRole, extractedSkills: analysis.extractedSkills,
    matchedSkills: analysis.matchedSkills, gaps: analysis.gaps,
    readinessScore: analysis.readinessScore, skills: analysis.extractedSkills,
    resumeUpdatedAt: new Date(),
  };
  Object.assign(user, fields);
  // Atomic $set so concurrent analyses/submissions on the same account
  // cannot version-conflict each other into a 500.
  const User = require('../models/User');
  await User.updateOne({ _id: user._id }, { $set: fields });
  return { ...profileView(user), requiredSkills: analysis.requiredSkills };
}

router.post('/resume', requireAuth, uploadLimiter, asyncHandler(async (req, res) => {
  const { resumeText = '', projectText = '', targetRole } = req.body || {};
  if (typeof resumeText !== 'string' || typeof projectText !== 'string') throw badRequest('resumeText and projectText must be strings.');
  if (!resumeText.trim() && !projectText.trim()) throw badRequest('Paste your resume text or project description first.');
  if (resumeText.length > 30000 || projectText.length > 30000) throw badRequest('Text is too long (max 30000 characters each).');
  res.json({ success: true, profile: await saveAnalysis(req.user, { resumeText, projectText, targetRole }) });
}));

// PDF/DOCX upload: 2MB cap, magic-byte + MIME + extension agreement,
// DOCX zip-expansion guard, parser timeout, parsed in memory only.
// Every failure is a clean 400 (413 for oversize), never a hang/500.
router.post('/resume/upload', requireAuth, uploadLimiter, (req, res, next) => {
  upload.single('resume')(req, res, (err) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Resume file is too large (max 2MB).'
        : err.code === 'LIMIT_UNEXPECTED_FILE'
          ? 'Attach exactly one PDF or DOCX file (field name: resume).'
          : `Upload failed: ${err.message}`;
      return res.status(status).json({ success: false, message });
    }
    return next();
  });
}, asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('Attach a PDF or DOCX resume file (field name: resume).');
  if (!req.file.buffer?.length) throw badRequest('That file is empty. Attach a PDF or DOCX resume.');
  if (req.file.buffer.length > MAX_UPLOAD_BYTES) {
    return res.status(413).json({ success: false, message: 'Resume file is too large (max 2MB).' });
  }
  const kind = detectUploadKind(req.file.buffer, req.file.originalname || '');
  if (!kind) throw badRequest('File content is not a valid PDF or DOCX (magic-byte check failed).');
  const metaError = validateUploadMeta(req.file, kind);
  if (metaError) throw badRequest(metaError);
  if (kind === 'docx') {
    const zipError = validateDocxArchive(req.file.buffer);
    if (zipError) throw badRequest(zipError);
  }
  let text = '';
  try { text = await extractWithTimeout(req.file.buffer, kind); }
  catch (err) {
    throw badRequest(err.status === 400 && /in time/.test(err.message)
      ? err.message
      : `Could not parse that ${kind.toUpperCase()} file. Try exporting it again or paste the text.`);
  }
  if (!text.trim() || text.trim().length < 30) throw badRequest('No readable text found in that file (scanned-image PDFs need OCR — paste the text instead).');
  const projectText = typeof req.body?.projectText === 'string' ? req.body.projectText.slice(0, 30000) : decryptText(req.user.projectTextEncrypted);
  const profile = await saveAnalysis(req.user, { resumeText: text.slice(0, 30000), projectText, targetRole: req.body?.targetRole });
  recordUpload();
  return res.json({ success: true, profile, upload: { kind, characters: text.length } });
}));

router.post('/jd-match', requireAuth, uploadLimiter, asyncHandler(async (req, res) => {
  const { jobDescription = '' } = req.body || {};
  if (typeof jobDescription !== 'string' || jobDescription.trim().length < 30) throw badRequest('Paste a fuller job description (at least a few lines).');
  if (jobDescription.length > 30000) throw badRequest('Job description is too long (max 30000 characters).');
  const jd = matchJobDescription({
    resumeText: decryptText(req.user.resumeTextEncrypted),
    projectText: decryptText(req.user.projectTextEncrypted), jobDescription,
  });
  req.user.jdAnalysis = encryptJdAnalysis({ ...jd, analysedAt: new Date() });
  await req.user.save();
  res.json({ success: true, jdAnalysis: decryptJdAnalysis(req.user.jdAnalysis) });
}));

router.get('/', requireAuth, (req, res) => res.json({ success: true, profile: profileView(req.user) }));

// Delete-my-data: erases resume, structured profile, JD, plan, coding
// attempts and all interviews. Account login remains.
router.delete('/data', requireAuth, asyncHandler(async (req, res) => {
  const { deletedCount } = await Interview.deleteMany({ user: req.user._id });
  // Erase queued/running/retained background jobs too (in-process,
  // BullMQ and the durable Mongo job records).
  const deletedJobs = await require('../services/queue').deleteJobsForOwner(req.user._id.toString());
  const fields = {
    resumeTextEncrypted: '', projectTextEncrypted: '', structuredProfile: null, jdAnalysis: null,
    extractedSkills: [], matchedSkills: [], gaps: [], readinessScore: 0, skills: [], plan: null,
    codingAttempts: [], resumeUpdatedAt: null,
  };
  Object.assign(req.user, fields);
  const User = require('../models/User');
  await User.updateOne({ _id: req.user._id }, { $set: fields });
  res.json({
    success: true,
    message: 'Your resume, interviews, coding attempts, plan and background jobs have been deleted.',
    deletedInterviews: deletedCount, deletedJobs,
  });
}));

module.exports = router;
module.exports.validateUploadMeta = validateUploadMeta;
module.exports.validateDocxArchive = validateDocxArchive;
