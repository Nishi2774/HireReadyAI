const router = require('express').Router();
const User = require('../models/User');
const { requireAuth, signToken, issueRefreshToken, rotateRefreshToken, revokeRefreshToken, setRefreshCookie, clearRefreshCookie, readRefreshCookie, requireCsrfHeader } = require('../middleware/auth');
const { asyncHandler, badRequest } = require('../middleware/error');
const { normalizeRole } = require('../data/skills');
const { validate } = require('../middleware/validate');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/register', validate({ name: { required: true, type: 'string', maxLength: 80 }, email: { required: true, type: 'string', maxLength: 120 }, password: { required: true, type: 'string', minLength: 6, maxLength: 128 } }), asyncHandler(async (req, res) => {
  const { name, email, password, targetRole } = req.body || {};
  if (!name || !String(name).trim()) throw badRequest('Name is required.');
  if (!email || !EMAIL_RE.test(String(email).trim())) throw badRequest('A valid email is required.');
  if (!password || String(password).length < 6) throw badRequest('Password must be at least 6 characters.');
  const normalizedEmail = String(email).trim().toLowerCase();
  if (await User.findOne({ email: normalizedEmail })) {
    return res.status(409).json({ success: false, message: 'An account with this email already exists. Please log in.' });
  }
  const user = await User.create({
    name: String(name).trim(), email: normalizedEmail, password: String(password),
    targetRole: targetRole ? normalizeRole(targetRole) : 'SDE',
  });
  setRefreshCookie(res, await issueRefreshToken(user));
  res.status(201).json({ success: true, token: signToken(user._id), user: user.toPublic() });
}));

router.post('/login', validate({ email: { required: true, type: 'string' }, password: { required: true, type: 'string' } }), asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) throw badRequest('Email and password are required.');
  const user = await User.findOne({ email: String(email).trim().toLowerCase() }).select('+password');
  if (!user || !(await user.comparePassword(String(password)))) {
    return res.status(401).json({ success: false, message: 'Invalid email or password.' });
  }
  setRefreshCookie(res, await issueRefreshToken(user));
  res.json({ success: true, token: signToken(user._id), user: user.toPublic() });
}));

// Refresh token travels ONLY in the HttpOnly cookie; CSRF header required.
router.post('/refresh', requireCsrfHeader, asyncHandler(async (req, res) => {
  const rotated = await rotateRefreshToken(readRefreshCookie(req));
  if (!rotated) { clearRefreshCookie(res); return res.status(401).json({ success: false, message: 'Refresh token invalid, expired, or already rotated. Please log in.' }); }
  setRefreshCookie(res, rotated.refreshToken);
  res.json({ success: true, token: rotated.token, user: rotated.user.toPublic() });
}));

router.post('/logout', requireCsrfHeader, asyncHandler(async (req, res) => {
  await revokeRefreshToken(readRefreshCookie(req));
  clearRefreshCookie(res);
  res.json({ success: true, message: 'Logged out; refresh token revoked.' });
}));

router.get('/me', requireAuth, (req, res) => {
  res.json({ success: true, user: req.user.toPublic() });
});

router.patch('/me', requireAuth, asyncHandler(async (req, res) => {
  const { name, targetRole, skills } = req.body || {};
  if (name !== undefined) {
    if (!String(name).trim()) throw badRequest('Name cannot be empty.');
    req.user.name = String(name).trim();
  }
  if (targetRole !== undefined) req.user.targetRole = normalizeRole(targetRole);
  if (skills !== undefined) {
    if (!Array.isArray(skills) || skills.some((s) => typeof s !== 'string')) throw badRequest('skills must be an array of strings.');
    req.user.skills = skills.map((s) => s.trim()).filter(Boolean).slice(0, 50);
  }
  await req.user.save();
  res.json({ success: true, user: req.user.toPublic() });
}));

module.exports = router;
