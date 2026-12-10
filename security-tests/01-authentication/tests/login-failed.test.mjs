// TC-10 (backend side): the unauthenticated POST /api/auth/login-failed must not reveal whether an account exists.
// Small controlled set only (2 requests per portal + 1 validation request); rate limiting belongs to Group 07.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { startBackend, stopAll, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const ctx = testContext();
const cfg = loadVerifiedTestConfig();
const ROLE_ACCOUNT = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };
let pool;
beforeAll(async () => { pool = ctx.pool(); }, 30000);
afterAll(async () => { await pool?.end(); });

for (const P of PORTAL_CODES) {
  describe(`${P} TC-10 login-failed reporting`, () => {
    let b;
    beforeAll(async () => { b = await startBackend(P, { cfg, label: 'login-failed' }); }, 120000);
    afterAll(async () => { await stopAll([b]); });

    test(`TC-10-${P}-01 ${S[`TC-10-${P}-01`].title}`, async () => {
      const known = ctx.account(ROLE_ACCOUNT[P]).email;
      const unknown = `nobody.${P.toLowerCase()}.synthetic@campuscore.test`;
      const before = (await pool.query("select count(*)::int n from audit_logs where event_type='login_failed'")).rows[0].n;
      const r1 = await request(b.url).post('/api/auth/login-failed').send({ email: known });
      const r2 = await request(b.url).post('/api/auth/login-failed').send({ email: unknown });
      const bad = await request(b.url).post('/api/auth/login-failed').send({ email: 'not-an-email' });
      const after = (await pool.query("select count(*)::int n from audit_logs where event_type='login_failed'")).rows[0].n;
      const sig = (r) => ({ status: r.status, body: r.text, contentType: r.headers['content-type'] ?? null });
      recordEvidence(`TC-10-${P}-01`, {
        http_status: `${r1.status},${r2.status},${bad.status}`,
        request: { method: 'POST', path: '/api/auth/login-failed', cases: ['existing account email', 'unknown email', 'malformed email (validation control)'] },
        response: { known: sig(r1), unknown: sig(r2), malformed: sig(bad), auditRowsAdded: after - before },
        checks: ['known and unknown emails get byte-identical responses', 'endpoint is live: audit rows were written to the TEST database', 'malformed email is rejected 400 (validation reachable)'],
        observations: 'Rows written here live only in the test project and are removed by the Group 01 cleanup step. Rate-limit behaviour is out of scope (Group 07).',
      });
      expect(r1.status).toBe(204);
      expect(sig(r2)).toEqual(sig(r1));
      expect(bad.status).toBe(400);
      expect(after - before).toBeGreaterThanOrEqual(2);
    });
  });
}
