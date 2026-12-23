// Env-based admin bootstrap (same pattern as SkillSwap): ADMIN_EMAIL +
// ADMIN_PASSWORD create/promote an admin on startup. Password set only at
// creation; weak passwords refused; never logged; no-op when unset.
const User = require('../models/User');
async function bootstrapAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email && !password) return { action: 'noop' };
  if (!email || !password) { console.warn('[admin-bootstrap] Both ADMIN_EMAIL and ADMIN_PASSWORD are required; skipping.'); return { action: 'skipped' }; }
  const strong = password.length >= 12 && [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length >= 3;
  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== 'admin') { existing.role = 'admin'; await existing.save(); console.log(`[admin-bootstrap] Promoted ${email} to admin (password unchanged).`); return { action: 'promoted' }; }
    return { action: 'exists' };
  }
  if (!strong) { console.warn('[admin-bootstrap] ADMIN_PASSWORD too weak (12+ chars, 3 of lower/upper/digit/symbol); refusing.'); return { action: 'refused-weak' }; }
  await User.create({ name: process.env.ADMIN_NAME || 'HireReady Admin', email, password, role: 'admin' });
  console.log(`[admin-bootstrap] Created admin account ${email}.`);
  return { action: 'created' };
}
module.exports = { bootstrapAdmin };
