// Lightweight schema validation (no extra dependency): types, lengths, enums.
const { badRequest } = require('./error');
function validate(schema) {
  return (req, res, next) => {
    const body = req.body || {};
    for (const [field, rules] of Object.entries(schema)) {
      const value = body[field];
      if (rules.required && (value === undefined || value === null || value === '')) {
        return next(badRequest(`${field} is required.`));
      }
      if (value === undefined || value === null) continue;
      if (rules.type && typeof value !== rules.type) return next(badRequest(`${field} must be a ${rules.type}.`));
      if (rules.maxLength && String(value).length > rules.maxLength) return next(badRequest(`${field} is too long (max ${rules.maxLength}).`));
      if (rules.minLength && String(value).length < rules.minLength) return next(badRequest(`${field} is too short (min ${rules.minLength}).`));
      if (rules.enum && !rules.enum.includes(value)) return next(badRequest(`${field} must be one of: ${rules.enum.join(', ')}`));
      if (rules.pattern && !rules.pattern.test(String(value))) return next(badRequest(`${field} format is invalid.`));
    }
    next();
  };
}
module.exports = { validate };
