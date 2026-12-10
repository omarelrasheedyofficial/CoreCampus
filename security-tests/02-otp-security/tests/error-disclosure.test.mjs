// TC-23-ALL-01 (regression extra for FIX-06): the REAL error.middleware.js of each portal, audit layer stubbed.
// Internal error text must never reach the client (NODE_ENV production or development); the server log keeps sanitised technical info.
import { test, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group02-scenarios.mjs';
import { PORTAL_DEFS } from '../../shared/launch/servers.mjs';

const S = buildScenarios();
const SECRETS = { dbUrl: 'postgresql://svc_user:SuperSecretPw9@db.internal.example:5432/app', bearer: 'Bearer abcdef0123456789abcdef0123456789', jwt: 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4eHh4eHh4eCJ9.c2lnbmF0dXJl', kv: 'apikey=ZZtopsecret123456' };
const err = () => Object.assign(new Error(`connect ECONNREFUSED ${SECRETS.dbUrl} ${SECRETS.bearer} ${SECRETS.jwt} ${SECRETS.kv}`), { code: 'ECONNREFUSED' });
const res = () => { const r = { code: null, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };

test('TC-23-ALL-01 ' + S['TC-23-ALL-01'].title, async () => {
  const out = {};
  for (const [P, def] of Object.entries(PORTAL_DEFS)) {
    const base = `${PROJECT_ROOT.split('\\').join('/')}/${def.folder}/backend/src`;
    out[P] = {};
    for (const nodeEnv of ['production', 'development']) {
      process.env.NODE_ENV = nodeEnv;
      vi.resetModules();
      vi.doMock(`${base}/config/audit.js`, () => ({ AUDIT_EVENTS: { UNAUTHENTICATED_ACCESS: 'u', UNAUTHORIZED_ACCESS: 'x' }, logAuditEvent: vi.fn() }));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { errorHandler, AppError } = await import(`${base}/middleware/error.middleware.js`);
      const r = res();
      errorHandler(err(), { method: 'POST', originalUrl: '/api/thing?token=secret', ip: '127.0.0.1' }, r, () => {});
      const logged = log.mock.calls.map((c) => c.join(' ')).join('\n');
      const app = res();
      errorHandler(new AppError('Plain application message.', 400), { method: 'GET', originalUrl: '/x' }, app, () => {});
      log.mockRestore();
      const bodyText = JSON.stringify(r.body);
      out[P][nodeEnv] = { status: r.code, bodyKeys: Object.keys(r.body), clientLeak: /ECONNREFUSED|SuperSecretPw9|Bearer|eyJ|apikey|detail/i.test(bodyText), logKeepsTechnicalInfo: /ECONNREFUSED/.test(logged) && /POST/.test(logged) && /\/api\/thing/.test(logged), logHasQueryString: /token=secret/.test(logged), logLeaksSecrets: [SECRETS.dbUrl.split(':')[2].split('@')[0], 'abcdef0123456789abcdef0123456789', 'c2lnbmF0dXJl', 'ZZtopsecret123456'].some((s) => logged.includes(s)), appErrorPassThrough: app.code === 400 && app.body.message === 'Plain application message.' };
      expect(r.code, `${P}/${nodeEnv}`).toBe(500);
      expect(r.body, `${P}/${nodeEnv}`).toEqual({ success: false, message: 'An unexpected error occurred.' });
      expect(out[P][nodeEnv].logKeepsTechnicalInfo, `${P}/${nodeEnv} log`).toBe(true);
      expect(out[P][nodeEnv].logLeaksSecrets, `${P}/${nodeEnv} log secrets`).toBe(false);
      expect(out[P][nodeEnv].logHasQueryString, `${P}/${nodeEnv} query`).toBe(false);
      expect(out[P][nodeEnv].appErrorPassThrough, `${P}/${nodeEnv} AppError`).toBe(true);
    }
    // source: no portal returns err.message in a 5xx body
    const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.js')) files.push(f); } };
    walk(base);
    out[P].sourceDetailPatterns = files.filter((f) => /detail:\s*err(or)?\.message/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(base, f));
    expect(out[P].sourceDetailPatterns, `${P} source`).toEqual([]);
  }
  recordEvidence('TC-23-ALL-01', {
    evidence_class: 'unit-source (real middleware, mocked audit layer)', http_status: '500 (all portals, both modes)',
    preconditions: 'an error whose message embeds a DB URL with password, a bearer token, a JWT and an api key is passed to each portal\'s errorHandler with NODE_ENV production and development',
    response: out,
    checks: ['client body is exactly {success:false, message:"An unexpected error occurred."} in both modes in all four portals (the old "detail" field is gone)', 'server log keeps method, path (no query string), error name/code and the technical message', 'the log line contains none of the embedded secrets', 'AppError messages still pass through unchanged', 'no source file returns err.message as detail'],
    observations: 'Before FIX-06 all four portals returned err.message as "detail" unless NODE_ENV=production. The same defect existed in Student, Lecturer and Lab Teacher; the identical fix was applied to all four.',
  });
});
