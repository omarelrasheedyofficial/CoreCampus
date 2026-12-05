import crypto from 'node:crypto';
import fs from 'node:fs';
import { AUDIT_EVENTS, logAuditEvent } from '../../config/audit.js';
import { AppError } from '../../middleware/error.middleware.js';

export function getCurrentUser(user) {
  return {
    fullName: user.fullName,
    email: user.email,
    roles: user.roles,
    studentProfile: user.studentProfile,
    staffProfile: user.staffProfile,
  };
}


const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PORTAL = (() => {
  try {
    const { name } = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    return name.replace(/^campuscore-/, '').replace(/-portal-backend$/, '') || 'unknown';
  } catch {
    return 'unknown';
  }
})();

function normalizeEmail(body) {
  const raw = body && typeof body === 'object' ? body.email : undefined;
  if (typeof raw !== 'string' || raw.length > MAX_EMAIL_LENGTH + 64) {
    throw new AppError('A valid email address is required.', 400);
  }
  const email = raw.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    throw new AppError('A valid email address is required.', 400);
  }
  return email;
}


export async function recordFailedLogin(body, ip) {
  const email = normalizeEmail(body);

  // This route is unauthenticated: the caller is not proven to be the account owner (or anyone at all), so the event must never be attributed to a
  // real user (F-G07-02). It is stored unattributed and flagged unverified, keyed only by a truncated hash of the reported address.
  await logAuditEvent(
    {
      userId: null,
      eventType: AUDIT_EVENTS.LOGIN_FAILED,
      entityType: 'user',
      entityId: null,
      details: {
        portal: PORTAL,
        source: 'client_report',
        verified: false,
        emailHash: crypto.createHash('sha256').update(email).digest('hex').slice(0, 16),
        ip: ip ?? null,
      },
    },
    { rethrow: true }, 
  );
}
