// Encryption at rest for raw resume/project text AND for the extracted
// structuredProfile free-text fields (project descriptions, skill evidence
// sentences, experience responsibilities) and JD skill-evidence sentences
// (AES-256-GCM). Only minimised metadata stays plaintext at rest: project
// name/tech/dates, skill names, section names, scores. See
// encryptStructuredProfile/encryptJdAnalysis below; the User model pre-save
// hook applies them on every write path, and routes/profile.js decrypts for
// the owner API only.
// Preferred: DATA_ENCRYPTION_KEY = 64-char hex or base64 of 32 bytes.
// Fallback (documented): key derived from JWT_SECRET via scrypt, so data is
// still encrypted at rest; rotating JWT_SECRET then makes old ciphertext
// unreadable, so set DATA_ENCRYPTION_KEY in production for independence.
const crypto = require('node:crypto');

let keyCache = null;
function resolveKey() {
  const fingerprint = `${process.env.DATA_ENCRYPTION_KEY || ''}|${process.env.JWT_SECRET || ''}`;
  if (keyCache && keyCache.fingerprint === fingerprint) return keyCache.resolved;
  const resolved = resolveKeyUncached();
  keyCache = { fingerprint, resolved };
  return resolved;
}

function resolveKeyUncached() {
  const raw = process.env.DATA_ENCRYPTION_KEY || '';
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) return { key: Buffer.from(raw, 'hex'), source: 'DATA_ENCRYPTION_KEY' };
    try {
      const buf = Buffer.from(raw, 'base64');
      if (buf.length === 32) return { key: buf, source: 'DATA_ENCRYPTION_KEY' };
    } catch { /* fall through */ }
    throw new Error('DATA_ENCRYPTION_KEY must be 64 hex characters or base64 encoding of 32 bytes.');
  }
  const secret = process.env.JWT_SECRET || 'dev-only-insecure-secret';
  return { key: crypto.scryptSync(secret, 'hireready-resume-v1', 32), source: 'derived-from-JWT_SECRET' };
}

function encryptText(plain) {
  if (!plain) return { ciphertext: '', source: resolveKey().source };
  const { key, source } = resolveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext: ['v1', iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.'), source };
}

function decryptText(payload) {
  if (!payload) return '';
  const parts = String(payload).split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const { key } = resolveKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
  } catch { return ''; }
}

const WEAK_SECRETS = ['secret', 'jwt_secret', 'change-me', 'changeme', 'dev-only-insecure-secret', 'your-secret', 'password'];
function validateJwtSecret(env = process.env) {
  const secret = env.JWT_SECRET || '';
  const problems = [];
  if (!secret) problems.push('JWT_SECRET is not set');
  else {
    if (secret.length < 32) problems.push('JWT_SECRET must be at least 32 characters');
    if (WEAK_SECRETS.some((w) => secret.toLowerCase().includes(w))) problems.push('JWT_SECRET looks like a placeholder/weak value');
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(secret)).length;
    if (classes < 3) problems.push('JWT_SECRET should mix at least 3 of lowercase/uppercase/digit/symbol');
  }
  return { ok: problems.length === 0, problems };
}


// --- structuredProfile / jdAnalysis field encryption -------------------------
// Stored shape: plaintext free-text fields are replaced by *Encrypted
// ciphertext fields and the plaintext key is removed (minimisation: nothing
// readable remains). Idempotent: already-encrypted profiles pass through, so
// the model hook + explicit route encryption can both run safely. Legacy
// plaintext profiles decrypt as-is and are encrypted on their next save.
function encryptField(obj, field) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = { ...obj };
  const plain = out[field];
  if (typeof plain === 'string' && plain) {
    out[`${field}Encrypted`] = encryptText(plain).ciphertext;
  }
  if (field in out) delete out[field];
  return out;
}
function decryptField(obj, field) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = { ...obj };
  const cipher = out[`${field}Encrypted`];
  if (typeof cipher === 'string' && cipher) out[field] = decryptText(cipher);
  else if (!(field in out)) out[field] = '';
  delete out[`${field}Encrypted`];
  return out;
}

function mapProfile(profile, fn) {
  if (!profile || typeof profile !== 'object') return profile;
  const out = { ...profile };
  if (Array.isArray(out.projects)) out.projects = out.projects.map((p) => fn(p, 'description'));
  if (Array.isArray(out.skills)) out.skills = out.skills.map((sk) => fn(sk, 'evidence'));
  if (Array.isArray(out.experienceEntries)) {
    out.experienceEntries = out.experienceEntries.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const e = { ...entry };
      const isEncrypt = fn === encryptField;
      if (isEncrypt && Array.isArray(e.responsibilities) && e.responsibilities.length) {
        e.responsibilitiesEncrypted = encryptText(JSON.stringify(e.responsibilities)).ciphertext;
        delete e.responsibilities;
      } else if (!isEncrypt && e.responsibilitiesEncrypted) {
        try { e.responsibilities = JSON.parse(decryptText(e.responsibilitiesEncrypted) || '[]'); }
        catch { e.responsibilities = []; }
        delete e.responsibilitiesEncrypted;
      }
      return e;
    });
  }
  // Raw experience/education/summary lines are extracted resume text too:
  // encrypt the arrays as one blob each rather than storing them readable.
  for (const field of ['experience', 'education', 'summary', 'certifications']) {
    if (fn === encryptField) {
      if (Array.isArray(out[field]) && out[field].length) {
        out[`${field}Encrypted`] = encryptText(JSON.stringify(out[field])).ciphertext;
        delete out[field];
      }
    } else if (out[`${field}Encrypted`]) {
      try { out[field] = JSON.parse(decryptText(out[`${field}Encrypted`]) || '[]'); }
      catch { out[field] = []; }
      delete out[`${field}Encrypted`];
    } else if (!Array.isArray(out[field])) {
      out[field] = [];
    }
  }
  return out;
}

const encryptStructuredProfile = (profile) => mapProfile(profile, encryptField);
const decryptStructuredProfile = (profile) => mapProfile(profile, decryptField);

function mapJd(jd, fn) {
  if (!jd || typeof jd !== 'object') return jd;
  const out = { ...jd };
  if (Array.isArray(out.skillEvidence)) {
    out.skillEvidence = out.skillEvidence.map((e) => fn(e, 'evidence'));
  }
  return out;
}
const encryptJdAnalysis = (jd) => mapJd(jd, encryptField);
const decryptJdAnalysis = (jd) => mapJd(jd, decryptField);

module.exports = {
  encryptText, decryptText, validateJwtSecret, resolveKey,
  encryptStructuredProfile, decryptStructuredProfile,
  encryptJdAnalysis, decryptJdAnalysis,
};
