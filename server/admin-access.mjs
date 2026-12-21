const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAdminEmails(value) {
  const entries = Array.isArray(value) ? value : String(value || '').split(/[;,\s]+/);
  return [...new Set(entries.map(item => String(item || '').trim().toLowerCase()).filter(email => EMAIL_PATTERN.test(email)))];
}

export function isAuthorizedAdminEmail(email, { verified = false, adminEmails = [], legacyEmail = '' } = {}) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!verified || !EMAIL_PATTERN.test(normalized)) return false;
  const allowed = new Set([...normalizeAdminEmails(adminEmails), ...normalizeAdminEmails(legacyEmail)]);
  return allowed.has(normalized);
}
