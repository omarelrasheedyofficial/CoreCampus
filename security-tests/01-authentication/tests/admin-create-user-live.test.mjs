import { test, expect, vi, afterAll } from 'vitest';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { loadVerifiedTestConfig } from '../../shared/launch/servers.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const cfg = loadVerifiedTestConfig();
const base = `${PROJECT_ROOT.replace(/\\/g, '/')}/admin-portal/backend/src`;
Object.assign(process.env, {
  NODE_ENV: 'development', PORT: '1', DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:1/stub', DB_SSL: 'false',
  SUPABASE_URL: cfg.apiUrl, SUPABASE_SERVICE_ROLE_KEY: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET: '',
});
const svcH = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const created = [];
afterAll(async () => { for (const id of created) await fetch(`${cfg.apiUrl}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: svcH }).catch(() => {}); });
const attempt = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

test(`TC-09-ADM-09 ${S['TC-09-ADM-09'].title}`, async () => {
  vi.resetModules();
  vi.doMock(`${base}/config/db.js`, () => ({ withTransaction: vi.fn(async () => { throw new Error('DB must not be reached'); }), query: vi.fn() }));
  vi.doMock(`${base}/config/audit.js`, () => ({ AUDIT_EVENTS: { ACCOUNT_CREATED: 'account_created' }, logAuditEvent: vi.fn() }));
  vi.doMock(`${base}/modules/users/users.repository.js`, () => ({ existsByEmail: vi.fn(async () => false) }));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const identity = await import(`${base}/config/identity.js`);
  const users = await import(`${base}/modules/users/users.service.js`);
  const validation = await import(`${base}/utils/validation.js`);

  const weakEmail = `fix02-weak-${Math.random().toString(36).slice(2, 8)}@campuscore.test`;
  const weakErr = await attempt(() => identity.createAuthUser(weakEmail, 'Abcdefgh12'));

  const existing = `fix02-exists-${Math.random().toString(36).slice(2, 8)}@campuscore.test`;
  const seed = await (await fetch(`${cfg.apiUrl}/auth/v1/admin/users`, { method: 'POST', headers: svcH, body: JSON.stringify({ email: existing, password: 'Pr0be!Start#42x', email_confirm: true }) })).json();
  created.push(seed.id);
  const dupErr = await attempt(() => users.createUser({ userId: 1 }, { fullName: 'Dup Person', email: existing, password: 'Abcdefgh1!', roles: ['admin'] }));

  const noSymbolErr = await attempt(() => users.createUser({ userId: 1 }, { fullName: 'Weak Person', email: `fix02-nosym-${Math.random().toString(36).slice(2, 8)}@campuscore.test`, password: 'Abcdefgh12', roles: ['admin'] }));
  warn.mockRestore();
  recordEvidence('TC-09-ADM-09', {
    http_status: `weak:${weakErr?.authStatus} dup:${dupErr?.statusCode} nosymbol:${noSymbolErr?.statusCode}`,
    request: { target: 'admin-portal identity.createAuthUser / users.service.createUser against the test project Auth (DB layer stubbed)' },
    response: {
      weakPasswordAtAuth: { authStatus: weakErr?.authStatus, authCode: weakErr?.authCode },
      existingAuthOnlyEmail: { statusCode: dupErr?.statusCode, message: dupErr?.message },
      noSymbolThroughService: { statusCode: noSymbolErr?.statusCode, message: noSymbolErr?.message },
      requirementsMessageDefined: validation.PASSWORD_REQUIREMENTS_MESSAGE,
    },
    checks: ['real Auth: weak password -> authCode weak_password (422)', 'real Auth: email only in Auth -> 409 "already exists" (correctly classified)', 'no-symbol temporary password -> 400 symbol message from the portal validator'],
    observations: 'Before FIX-02 every Auth 422 became "already exists"; the weak-password case is now distinguishable by authCode, and the 409 is reserved for email_exists.',
  });
  expect(weakErr?.authStatus).toBe(422);
  expect(weakErr?.authCode).toBe('weak_password');
  expect(dupErr?.statusCode).toBe(409);
  expect(dupErr.message).toMatch(/already exists in the authentication service/i);
  expect(noSymbolErr?.statusCode).toBe(400);
  expect(noSymbolErr.message).toMatch(/symbol/i);
}, 120000);
