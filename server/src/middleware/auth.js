const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const User = require('../models/User');

function jwtSecret() { return process.env.JWT_SECRET || 'dev-only-secret-change-me'; }
function signToken(userId) {
  // Short-lived access token (default 15m), kept in memory ONLY by the
  // client (never localStorage/sessionStorage; reload recovers via the
  // refresh cookie); the long-lived refresh token lives only in an
  // HttpOnly cookie.
  return jwt.sign({ id: userId.toString() }, jwtSecret(), { expiresIn: process.env.JWT_EXPIRES_IN || '15m' });
}
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
// Concurrent duplicate refreshes (two tabs) within this window get a plain
// 401; replaying a rotated token after the window is treated as theft and
// revokes the whole token family.
const REUSE_GRACE_MS = Number(process.env.REFRESH_REUSE_GRACE_MS || 10000);

async function issueRefreshToken(user, familyId = crypto.randomUUID()) {
  const raw = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);
  await User.updateOne({ _id: user._id }, {
    $push: { refreshTokens: { tokenHash: hashToken(raw), familyId, expiresAt } },
  });
  // Prune expired entries opportunistically.
  await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { expiresAt: { $lt: new Date() } } } });
  return raw;
}

async function revokeFamily(userId, familyId) {
  if (!familyId) return;
  await User.updateOne({ _id: userId }, {
    $set: { 'refreshTokens.$[t].revokedAt': new Date() },
  }, { arrayFilters: [{ 't.familyId': familyId, 't.revokedAt': null }] });
}

// Atomic rotation: a single conditional findOneAndUpdate claims the token
// (sets rotatedAt only if still active), so concurrent refreshes with the
// same token produce exactly one winner — no lookup-then-save race.
async function rotateRefreshToken(raw) {
  if (!raw) return null;
  const tokenHash = hashToken(raw);
  const now = new Date();
  const claimed = await User.findOneAndUpdate(
    { refreshTokens: { $elemMatch: { tokenHash, expiresAt: { $gt: now }, rotatedAt: null, revokedAt: null } } },
    { $set: { 'refreshTokens.$.rotatedAt': now } },
    { new: true },
  ).select('+refreshTokens');
  if (!claimed) {
    // Not claimable: unknown, expired, revoked — or replay of a rotated token.
    const owner = await User.findOne({ 'refreshTokens.tokenHash': tokenHash }).select('+refreshTokens');
    const entry = owner?.refreshTokens.find((t) => t.tokenHash === tokenHash);
    if (owner && entry?.rotatedAt && !entry.revokedAt
      && now - new Date(entry.rotatedAt) > REUSE_GRACE_MS) {
      await revokeFamily(owner._id, entry.familyId);
    }
    return null;
  }
  const entry = claimed.refreshTokens.find((t) => t.tokenHash === tokenHash);
  const refreshToken = await issueRefreshToken(claimed, entry?.familyId);
  return { user: claimed, token: signToken(claimed._id), refreshToken };
}

async function revokeRefreshToken(raw) {
  if (!raw) return;
  const tokenHash = hashToken(raw);
  const owner = await User.findOne({ 'refreshTokens.tokenHash': tokenHash }).select('+refreshTokens');
  const entry = owner?.refreshTokens.find((t) => t.tokenHash === tokenHash);
  if (owner && entry?.familyId) return revokeFamily(owner._id, entry.familyId);
  await User.updateOne({ 'refreshTokens.tokenHash': tokenHash },
    { $pull: { refreshTokens: { tokenHash } } });
}

// --- Refresh cookie (HttpOnly; JS can never read it) ---
const REFRESH_COOKIE = 'hireready_refresh';
function cookieOptions() {
  const prod = process.env.NODE_ENV === 'production';
  // Cross-site deployment (Vercel client -> Render API) needs SameSite=None;
  // Secure. Same-site/local dev uses Lax. Override with COOKIE_SAMESITE.
  const sameSite = process.env.COOKIE_SAMESITE || (prod ? 'none' : 'lax');
  return {
    httpOnly: true,
    secure: prod || sameSite === 'none',
    sameSite,
    path: '/api/auth',
    maxAge: REFRESH_TTL_MS,
  };
}
function setRefreshCookie(res, raw) { res.cookie(REFRESH_COOKIE, raw, cookieOptions()); }
function clearRefreshCookie(res) {
  const { maxAge, ...opts } = cookieOptions();
  res.clearCookie(REFRESH_COOKIE, opts);
}
function readRefreshCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === REFRESH_COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}
// CSRF defence for cookie-authenticated endpoints: SameSite plus a custom
// header a cross-site form/fetch cannot set without a CORS preflight.
function requireCsrfHeader(req, res, next) {
  if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
    return res.status(403).json({ success: false, message: 'Missing CSRF header.' });
  }
  return next();
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ success: false, message: 'Authentication required. Please log in.' });
    const decoded = jwt.verify(token, jwtSecret());
    const user = await User.findById(decoded.id);
    if (!user) return res.status(401).json({ success: false, message: 'User no longer exists. Please log in again.' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ success: false, message: 'Invalid or expired token. Please log in again.' });
  }
}
const requireRole = (role) => (req, res, next) => (
  req.user?.role === role ? next()
    : res.status(403).json({ success: false, message: `This action requires a ${role} account.` })
);

module.exports = {
  requireAuth, requireRole, signToken, jwtSecret,
  issueRefreshToken, rotateRefreshToken, revokeRefreshToken, revokeFamily,
  setRefreshCookie, clearRefreshCookie, readRefreshCookie, requireCsrfHeader, REFRESH_COOKIE,
};
