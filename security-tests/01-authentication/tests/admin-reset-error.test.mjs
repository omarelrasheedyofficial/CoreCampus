// TC-11-ADM-X4 (FIX-07, regression extra): the REAL Admin users.service sendPasswordReset() with a MOCKED identity layer.
// Auth rejecting the address -> HTTP 400 with an application message (not 500); 429 and the success path are unchanged; 5xx stays a server error.
import { test, expect, vi, afterAll } from 'vitest';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const base = `${PROJECT_ROOT.split('\\').join('/')}/admin-portal/backend/src`;
const RAW = 'RAW SUPABASE TEXT should never reach the client abcdefghijklmnopqrstuvwxyz';
afterAll(() => { vi.resetModules(); });
const attempt = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

async function load({ send, active = true }) {
  vi.resetModules();
  const audit = vi.fn();
  vi.doMock(`${base}/config/env.js`, () => ({ env: { isProduction: false } }));
  vi.doMock(`${base}/config/db.js`, () => ({ withTransaction: vi.fn(), query: vi.fn() }));
  vi.doMock(`${base}/config/audit.js`, () => ({ AUDIT_EVENTS: { PASSWORD_RESET_SENT: 'password_reset_sent' }, logAuditEvent: audit }));
  vi.doMock(`${base}/config/identity.js`, () => ({ createAuthUser: vi.fn(), deleteAuthUser: vi.fn(), sendPasswordResetEmail: send, setAuthUserBlocked: vi.fn() }));
  vi.doMock(`${base}/modules/users/users.repository.js`, () => ({ findById: vi.fn(async () => ({ user_id: 7, email: 'someone@campuscore.test', is_active: active })), existsByEmail: vi.fn() }));
  return { svc: await import(`${base}/modules/users/users.service.js`), audit };
}
const authErr = (status, code) => Object.assign(new Error(RAW), { authStatus: status, authCode: code });
const body = { redirectTo: 'http://127.0.0.1:5173/reset-password' };

test(`TC-11-ADM-X4 ${S['TC-11-ADM-X4'].title}`, async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const rows = [];
  const run = async (name, send, check, opts = {}) => {
    const { svc, audit } = await load({ send, ...opts });
    const err = await attempt(() => svc.sendPasswordReset({ userId: 1 }, 7, body));
    rows.push({ case: name, statusCode: err ? (err.statusCode ?? 'rethrown (500 at the API)') : 'resolved', message: err?.message?.slice(0, 90), audited: audit.mock.calls.length });
    check(err, audit);
  };
  await run('Auth 400 email_address_invalid', async () => { throw authErr(400, 'email_address_invalid'); }, (e, a) => { expect(e.statusCode).toBe(400); expect(e.message).toMatch(/rejected the e-mail address/i); expect(e.message).not.toContain('RAW SUPABASE'); expect(a).not.toHaveBeenCalled(); });
  await run('Auth 400 other code', async () => { throw authErr(400, 'validation_failed'); }, (e) => { expect(e.statusCode).toBe(400); expect(e.message).not.toContain('RAW SUPABASE'); });
  await run('Auth 422', async () => { throw authErr(422, 'something'); }, (e) => { expect(e.statusCode).toBe(400); });
  await run('Auth 429 rate limit unchanged', async () => { throw authErr(429, 'over_email_send_rate_limit'); }, (e) => { expect(e.statusCode).toBe(429); expect(e.message).toMatch(/Too many emails/); });
  await run('Auth 500 stays a server error', async () => { throw authErr(500, 'unexpected_failure'); }, (e) => { expect(e.statusCode).toBeUndefined(); });
  await run('success path unchanged (audited once)', async () => undefined, (e, a) => { expect(e).toBeNull(); expect(a).toHaveBeenCalledTimes(1); expect(a.mock.calls[0][0].eventType).toBe('password_reset_sent'); });
  await run('deactivated account still refused first', async () => undefined, (e) => { expect(e.statusCode).toBe(400); expect(e.message).toMatch(/deactivated/i); }, { active: false });
  warn.mockRestore();
  recordEvidence('TC-11-ADM-X4', {
    evidence_class: 'unit-source (real service, mocked identity layer)', request: { target: 'admin-portal/backend/src/modules/users/users.service.js sendPasswordReset()' }, response: rows,
    checks: ['Auth 400/422 (invalid address) -> 400 application message, no raw Auth text, no audit row', '429 and 500 behave as before', 'success path still audited once', 'deactivated-account check unchanged'],
  });
}, 60000);
