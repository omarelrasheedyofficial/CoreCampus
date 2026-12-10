// FIX-03 (all four portals) and FIX-02 (Admin) regression tests.
//   TC-09-*-06  real portal password.service with MOCKED Supabase responses: translation, no raw text, sanitised log
//   TC-09-*-07  REAL Supabase Auth (test project) via the portal's own supabase-js: the error shape the translation relies on
//   TC-09-ADM-08 real Admin users.service createUser() with a MOCKED identity layer: status/message per Auth failure type
// Application code is imported unmodified from the repository; only its collaborators are mocked.
import { describe, test, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { PORTAL_DEFS, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const cfg = loadVerifiedTestConfig();
const RAW = 'RAW SUPABASE TEXT should never reach the client abcdefghijklmnopqrstuvwxyz';
const NEW_PW = 'Abcdefgh1!';
const baseOf = (P) => `${PROJECT_ROOT.replace(/\\/g, '/')}/${PORTAL_DEFS[P].folder}/backend/src`;
const identity = (recovery = true) => ({ authUserId: 'auth-user-1', email: 'someone@campuscore.test', amr: recovery ? [{ method: 'recovery', timestamp: Date.now() / 1000 }] : [] });

async function loadService(P, updateUserById) {
  const base = baseOf(P);
  vi.resetModules();
  vi.doMock(`${base}/config/env.js`, () => ({ env: { supabaseUrl: 'https://unused.invalid', supabaseServiceRoleKey: 'unused', isProduction: false } }));
  vi.doMock(`${base}/config/audit.js`, () => ({ AUDIT_EVENTS: { PASSWORD_CHANGED: 'password_changed' }, logAuditEvent: vi.fn() }));
  vi.doMock(`${base}/config/supabase.js`, () => ({ createSupabaseAdmin: () => ({ auth: { admin: { updateUserById } } }) }));
  const svc = await import(`${base}/modules/auth/password.service.js`);
  const validation = await import(`${base}/utils/validation.js`);
  return { svc, validation };
}
const attempt = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

for (const P of PORTAL_CODES) describe(`${P} FIX-03 password error handling`, () => {
  let warn;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  test(`TC-09-${P}-06 ${S[`TC-09-${P}-06`].title}`, async () => {
    const cases = [
      ['weak_password', { code: 'weak_password', status: 422, message: RAW, weak_password: { reasons: ['characters'] } }],
      ['same_password', { code: 'same_password', status: 422, message: RAW }],
      ['unrecognised 422', { code: 'something_else', status: 422, message: RAW }],
      ['server error 500', { code: 'unexpected_failure', status: 500, message: RAW }],
    ];
    const seen = [];
    let reqMessage = '';
    for (const [name, authError] of cases) {
      warn.mockClear();
      const update = vi.fn(async () => ({ error: authError }));
      const { svc, validation } = await loadService(P, update);
      reqMessage = validation.PASSWORD_REQUIREMENTS_MESSAGE;
      const err = await attempt(() => svc.changePassword({ userId: 7 }, identity(), { newPassword: NEW_PW }));
      const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
      const row = { case: name, statusCode: err?.statusCode ?? null, message: err?.message, rawTextLeaked: (err?.message ?? '').includes('RAW SUPABASE TEXT'), logged };
      seen.push(row);
      expect(update).toHaveBeenCalledTimes(1);
      expect(logged).toContain('[auth] password update rejected by Supabase');
      expect(logged).toContain(String(authError.status));
      expect(logged).not.toContain('RAW SUPABASE TEXT'); // sanitised: code/status/reasons only
      expect(logged).not.toContain(NEW_PW);
      if (name === 'weak_password') { expect(err.statusCode).toBe(400); expect(err.message).toBe(reqMessage); expect(logged).toContain('characters'); }
      if (name === 'same_password') { expect(err.statusCode).toBe(400); expect(err.message).toMatch(/different from your current one/i); }
      if (name === 'unrecognised 422') { expect(err.statusCode).toBe(400); expect(err.message).toMatch(/could not be accepted/i); }
      if (name === 'server error 500') { expect(err.statusCode).toBeUndefined(); /* not an AppError: handled as a server error by the error middleware */ }
      if (name !== 'server error 500') expect(err.message).not.toContain('RAW SUPABASE TEXT');
    }
    // a password that fails the portal's own policy never reaches Supabase
    const update = vi.fn(async () => ({ error: null }));
    const { svc } = await loadService(P, update);
    const early = await attempt(() => svc.changePassword({ userId: 7 }, identity(), { newPassword: 'Abcdefgh12' }));
    // success path stays quiet
    const ok = await attempt(() => svc.changePassword({ userId: 7 }, identity(), { newPassword: NEW_PW }));
    recordEvidence(`TC-09-${P}-06`, {
      request: { target: `${PORTAL_DEFS[P].folder}/backend/src/modules/auth/password.service.js changePassword()`, mocked: 'Supabase admin updateUserById responses, audit, env' },
      response: { translations: seen, noSymbolRejectedBeforeSupabase: { statusCode: early?.statusCode, message: early?.message, supabaseCalled: update.mock.calls.length > 1 }, successPath: ok === null },
      checks: ['weak_password -> 400 with the portal requirements sentence', 'same_password -> 400 friendly message', 'other 422 -> generic 400', '5xx stays a server error', 'raw Supabase text never in the client message', 'log holds code/status/reasons only, never raw text or the password', 'policy-invalid password never reaches Supabase'],
    });
    expect(early.statusCode).toBe(400); expect(early.message).toMatch(/symbol/i);
    expect(update.mock.calls.length).toBe(1); // only the success call above reached Supabase
    expect(ok).toBeNull();
    expect(reqMessage).toMatch(/symbol/i);
  }, 60000);

  test(`TC-09-${P}-07 ${S[`TC-09-${P}-07`].title}`, async () => {
    const req = createRequire(path.join(PROJECT_ROOT, PORTAL_DEFS[P].folder, 'backend', 'package.json'));
    const { createClient } = req('@supabase/supabase-js');
    const svcKey = cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    const client = createClient(cfg.apiUrl, svcKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const email = `contract-${P.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}@campuscore.test`;
    const { data, error: createErr } = await client.auth.admin.createUser({ email, password: 'Pr0be!Start#42x', email_confirm: true });
    expect(createErr).toBeNull();
    try {
      const { error } = await client.auth.admin.updateUserById(data.user.id, { password: 'Abcdefgh12' }); // portal-weak for Auth (no symbol)
      recordEvidence(`TC-09-${P}-07`, {
        http_status: error?.status, request: { client: `${PORTAL_DEFS[P].folder} backend @supabase/supabase-js admin.updateUserById`, password: '(no-symbol candidate)' },
        response: { code: error?.code, status: error?.status, reasons: error?.weak_password?.reasons, rawMessageHasCharacterList: /abcdefghijklmnopqrstuvwxyz/.test(error?.message ?? '') },
        checks: ['error.code === "weak_password"', 'error.status === 422'],
        observations: 'This raw Auth message (a character list) is what users saw before FIX-03; the translation keys on error.code. The admin client does not expose the reasons list, so the log shows it only when present.',
      });
      expect(error).toBeTruthy();
      expect(error.code).toBe('weak_password');
      expect(error.status).toBe(422);
    } finally { await client.auth.admin.deleteUser(data.user.id).catch(() => {}); }
  }, 60000);
});

// ---- FIX-02: Admin createUser() mapping with a mocked identity layer
describe('ADM FIX-02 createUser error mapping', () => {
  const base = baseOf('ADM');
  let warn;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });
  afterAll(() => { vi.resetModules(); });

  async function load(createAuthUserImpl) {
    vi.resetModules();
    vi.doMock(`${base}/config/env.js`, () => ({ env: { isProduction: false } }));
    vi.doMock(`${base}/config/db.js`, () => ({ withTransaction: vi.fn(async () => { throw new Error('DB must not be reached when Auth rejects the account'); }), query: vi.fn() }));
    vi.doMock(`${base}/config/audit.js`, () => ({ AUDIT_EVENTS: { ACCOUNT_CREATED: 'account_created' }, logAuditEvent: vi.fn() }));
    vi.doMock(`${base}/config/identity.js`, () => ({ createAuthUser: createAuthUserImpl, deleteAuthUser: vi.fn(), sendPasswordResetEmail: vi.fn(), setAuthUserBlocked: vi.fn() }));
    vi.doMock(`${base}/modules/users/users.repository.js`, () => ({ existsByEmail: vi.fn(async () => false) }));
    return import(`${base}/modules/users/users.service.js`);
  }
  const authErr = (status, code, message = RAW) => Object.assign(new Error(message), { authStatus: status, authCode: code });
  const body = { fullName: 'Test Person', email: 'new.person@campuscore.test', password: NEW_PW, roles: ['admin'] };

  test(`TC-09-ADM-08 ${S['TC-09-ADM-08'].title}`, async () => {
    const rows = [];
    const run = async (name, impl, check) => {
      warn.mockClear();
      const svc = await load(impl);
      const err = await attempt(() => svc.createUser({ userId: 1 }, body));
      const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
      rows.push({ case: name, statusCode: err?.statusCode ?? null, message: err?.message, logged: logged.slice(0, 160) });
      check(err, logged);
    };
    await run('Auth 422 weak_password', async () => { throw authErr(422, 'weak_password'); }, (e, l) => {
      expect(e.statusCode).toBe(400); expect(e.message).toMatch(/symbol/i); expect(e.message).not.toMatch(/already exists/i); expect(e.message).not.toContain('RAW SUPABASE TEXT'); expect(l).toContain('weak_password');
    });
    await run('Auth 422 email_exists', async () => { throw authErr(422, 'email_exists', 'A user with this email address has already been registered'); }, (e) => {
      expect(e.statusCode).toBe(409); expect(e.message).toMatch(/already exists in the authentication service/i);
    });
    await run('Auth 422 user_already_exists', async () => { throw authErr(422, 'user_already_exists'); }, (e) => { expect(e.statusCode).toBe(409); });
    await run('legacy: no code, message says already registered', async () => { throw authErr(422, undefined, 'User already registered'); }, (e) => { expect(e.statusCode).toBe(409); });
    await run('Auth 422 with another code (NOT classified as existing account)', async () => { throw authErr(422, 'validation_failed'); }, (e) => {
      expect(e.statusCode).toBe(400); expect(e.message).not.toMatch(/already exists/i); expect(e.message).not.toContain('RAW SUPABASE TEXT');
    });
    await run('Auth 400 bad request', async () => { throw authErr(400, 'bad_json'); }, (e) => { expect(e.statusCode).toBe(400); expect(e.message).not.toContain('RAW SUPABASE TEXT'); });
    await run('Auth 500 / non-Auth error is rethrown, not masked as a client error', async () => { throw authErr(500, 'unexpected_failure'); }, (e) => { expect(e.statusCode).toBeUndefined(); });
    // portal policy still checked first: no-symbol password never reaches Auth
    const impl = vi.fn(async () => 'id');
    const svc = await load(impl);
    const early = await attempt(() => svc.createUser({ userId: 1 }, { ...body, password: 'Abcdefgh12' }));
    rows.push({ case: 'no-symbol temporary password', statusCode: early.statusCode, message: early.message, authCalled: impl.mock.calls.length > 0 });
    expect(early.statusCode).toBe(400); expect(early.message).toMatch(/symbol/i); expect(impl).not.toHaveBeenCalled();
    recordEvidence('TC-09-ADM-08', {
      request: { target: 'admin-portal/backend/src/modules/users/users.service.js createUser()', mocked: 'identity layer (Supabase), repository, DB, audit, env' },
      response: rows,
      checks: ['weak_password -> 400 requirements message (not "already exists")', 'email_exists / user_already_exists -> 409', 'other 4xx from Auth -> generic 400', '5xx rethrown', 'no raw Supabase text', 'no-symbol password stopped by the portal validator before Auth'],
    });
  }, 120000);
});
