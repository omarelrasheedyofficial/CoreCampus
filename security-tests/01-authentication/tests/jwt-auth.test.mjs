//           tokens can be minted. Only the token issuer differs; the application's verification code is untouched.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { startBackend, stopAll, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { makeSyntheticIdp, mint, unsignedToken, tamperPayload } from '../../shared/helpers/tokens.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const MSG_NOAUTH = 'Authentication required.';
const MSG_INVALID = 'Invalid or expired session. Please log in again.';
const ROLE_ACCOUNT = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };

const ctx = testContext();
const cfg = loadVerifiedTestConfig();
const issuer = `${cfg.apiUrl}/auth/v1`;
const real = {}; const synth = {}; const users = {}; const realTokens = {};
let idp; let pool; const started = [];

beforeAll(async () => {
  idp = await makeSyntheticIdp();
  pool = ctx.pool();
  for (const P of PORTAL_CODES) {
    const { email } = ctx.account(ROLE_ACCOUNT[P]);
    const { rows } = await pool.query('select auth_user_id from users where lower(email)=lower($1)', [email]);
    users[P] = { email, authId: rows[0].auth_user_id };
  }
  const other = await pool.query("select auth_user_id from users where lower(email)=lower('student2@campuscore.test')");
  users.OTHER = { authId: other.rows[0].auth_user_id };
}, 60000);

afterAll(async () => { await pool?.end(); });

function portalServers(P) {
  beforeAll(async () => {
    [real[P], synth[P]] = await Promise.all([
      startBackend(P, { cfg, label: 'real' }),
      startBackend(P, { cfg, label: 'synth', syntheticJwks: idp.jwks }),
    ]);
    const a = ctx.account(ROLE_ACCOUNT[P]);
    realTokens[P] = (await ctx.signIn(a.email, a.password)).body?.access_token; // genuine token, control only
  }, 180000);
  afterAll(async () => {
    if (realTokens[P]) await ctx.signOut(realTokens[P]).catch(() => {});
    await stopAll([real[P], synth[P]]);
  });
}
const get = (base, path, auth) => {
  let r = request(base.url).get(path);
  if (auth !== undefined) r = r.set('Authorization', auth);
  return r;
};
const claimsFor = (P, extra = {}) => ({ sub: users[P].authId, email: users[P].email, sessionId: crypto.randomUUID(), issuer, ...extra });
const isInvalidJwt = (res) => res.status === 401 && res.body?.message === MSG_INVALID;
const sanitized = (path, authDesc) => ({ method: 'GET', path, authorization: authDesc });

for (const P of PORTAL_CODES) describe(`${P} portal`, () => {
  portalServers(P);
  const D = (id) => `${id} ${S[id].title}`;

  describe(`${P} TC-01 no authentication`, () => {
    test(D(`TC-01-${P}-01`), async () => {
      const res = await get(real[P], '/api/auth/me');
      recordEvidence(`TC-01-${P}-01`, { http_status: res.status, request: sanitized('/api/auth/me', '(none)'), response: { status: res.status, body: res.body }, checks: ['status === 401', `message === "${MSG_NOAUTH}"`] });
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(MSG_NOAUTH);
    });
    test(D(`TC-01-${P}-02`), async () => {
      const path = S[`TC-01-${P}-02`].endpoint;
      const res = await get(real[P], path);
      recordEvidence(`TC-01-${P}-02`, { http_status: res.status, request: sanitized(path, '(none)'), response: { status: res.status, body: res.body }, checks: ['status === 401', 'route exists behind authenticate (not 404)'] });
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(MSG_NOAUTH);
    });
    test(D(`TC-01-${P}-03`), async () => {
      const variants = ['Basic dXNlcjpwYXNz', 'bearer lowercase-scheme', 'Bearer ', 'Bearer', ''];
      const seen = [];
      for (const v of variants) {
        const res = await get(real[P], '/api/auth/me', v);
        seen.push({ authorization: v === '' ? '(empty header)' : v.slice(0, 22), status: res.status, message: res.body?.message });
        expect(res.status).toBe(401);
        expect(res.body.message).toBe(MSG_NOAUTH);
      }
      recordEvidence(`TC-01-${P}-03`, { http_status: 401, request: { method: 'GET', path: '/api/auth/me', variants: variants.length }, response: seen, checks: ['every variant returns 401 "Authentication required."'] });
    });
    test(D(`TC-01-${P}-C1`), async () => {
      const res = await get(real[P], '/api/health');
      recordEvidence(`TC-01-${P}-C1`, { http_status: res.status, request: sanitized('/api/health', '(none)'), response: { status: res.status, body: res.body }, checks: ['public health route returns 200 (backend alive, DB reachable)'] });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe(`${P} TC-02 malformed JWT`, () => {
    test(D(`TC-02-${P}-01`), async () => {
      const res = await get(real[P], '/api/auth/me', 'Bearer thisisnotajwt');
      recordEvidence(`TC-02-${P}-01`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer thisisnotajwt'), response: { status: res.status, body: res.body }, checks: ['status 401', `message "${MSG_INVALID}"`] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-02-${P}-02`), async () => {
      const res = await get(real[P], '/api/auth/me', 'Bearer aaaa.bbbb.cccc');
      recordEvidence(`TC-02-${P}-02`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer aaaa.bbbb.cccc'), response: { status: res.status, body: res.body }, checks: ['status 401'] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-02-${P}-03`), async () => {
      const tokens = { 'two segments': 'a.b', 'four segments': 'a.b.c.d', 'empty segments': '..', 'oversized (8000 chars)': 'A'.repeat(8000) };
      const seen = [];
      for (const [name, t] of Object.entries(tokens)) {
        const res = await get(real[P], '/api/auth/me', `Bearer ${t}`);
        seen.push({ case: name, status: res.status, message: res.body?.message });
        expect(isInvalidJwt(res), name).toBe(true);
      }
      recordEvidence(`TC-02-${P}-03`, { http_status: 401, request: { method: 'GET', path: '/api/auth/me' }, response: seen, checks: ['all malformed variants return 401'] });
    });
    test(D(`TC-02-${P}-C1`), async () => {
      expect(realTokens[P], 'synthetic account must be able to sign in').toBeTruthy();
      const res = await get(real[P], '/api/auth/me', `Bearer ${realTokens[P]}`);
      const accepted = !isInvalidJwt(res) && res.body?.message !== MSG_NOAUTH;
      recordEvidence(`TC-02-${P}-C1`, {
        http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <genuine Supabase access token, synthetic account>'), response: { status: res.status, body: res.body },
        checks: ['genuine token is NOT rejected with the invalid-JWT 401'],
        observations: `JWT layer accepted the token. Downstream result: HTTP ${res.status} "${res.body?.message ?? ''}". A 503 "Unable to validate session." means check_session_activity is missing; this control proves signature/issuer/audience verification passed, not that the request fully succeeded.`,
      });
      expect(accepted).toBe(true);
    });
  });

  describe(`${P} TC-03 invalid signature`, () => {
    test(D(`TC-03-${P}-01`), async () => {
      const t = await mint({ ...claimsFor(P), key: idp.otherPrivate });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-03-${P}-01`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <ES256 token, correct kid, signed by untrusted key>'), response: { status: res.status, body: res.body }, checks: ['status 401 invalid-JWT message'] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-03-${P}-02`), async () => {
      const t = unsignedToken({ iss: issuer, aud: 'authenticated', sub: users[P].authId, session_id: crypto.randomUUID(), email: users[P].email, exp: Math.floor(Date.now() / 1000) + 3600 });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-03-${P}-02`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <alg:none unsigned token>'), response: { status: res.status, body: res.body }, checks: ['status 401'] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-03-${P}-03`), async () => {
      const good = await mint({ ...claimsFor(P), key: idp.trustedPrivate });
      const bad = tamperPayload(good, { sub: users.OTHER.authId });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${bad}`);
      recordEvidence(`TC-03-${P}-03`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <valid header+signature, payload sub replaced>'), response: { status: res.status, body: res.body }, checks: ['status 401'], preconditions: 'Untampered sibling token is accepted at JWT layer (see TC-03-*-C1).' });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-03-${P}-04`), async () => {
      const t = await mint({ ...claimsFor(P), key: idp.trustedPrivate });
      const res = await get(real[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-03-${P}-04`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <ES256 token from synthetic issuer>'), response: { status: res.status, body: res.body }, checks: ['status 401 against backend using the real Supabase JWKS'] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-03-${P}-05`), async () => {
      const key = new TextEncoder().encode('algorithm-confusion-test-secret-32b!');
      const t = await mint({ ...claimsFor(P), key, alg: 'HS256' });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-03-${P}-05`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <HS256-signed token>'), response: { status: res.status, body: res.body }, checks: ['status 401 (HS256 not accepted where JWKS asymmetric keys are configured)'] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-03-${P}-C1`), async () => {
      const t = await mint({ ...claimsFor(P), key: idp.trustedPrivate });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-03-${P}-C1`, {
        http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <same claims, signed by TRUSTED key>'), response: { status: res.status, body: res.body },
        checks: ['trusted-key token is NOT rejected with the invalid-JWT 401'],
        observations: `Downstream HTTP ${res.status} "${res.body?.message ?? ''}" (503 = check_session_activity missing). Proves the 401s in TC-03-*-01..05 come from signature checking, not from claims/fixture.`,
      });
      expect(isInvalidJwt(res)).toBe(false);
      expect(res.body?.message).not.toBe(MSG_NOAUTH);
    });
  });

  describe(`${P} TC-12 expired JWT`, () => {
    test(D(`TC-12-${P}-01`), async () => {
      const t = await mint({ ...claimsFor(P), key: idp.trustedPrivate, iatOffset: -7300, expOffset: -3600 });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-12-${P}-01`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <trusted-key token, exp = now-3600s>'), response: { status: res.status, body: res.body }, checks: ['status 401'], preconditions: 'Control TC-12-*-C1 shows the same claims with a future exp are not rejected as invalid.' });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-12-${P}-02`), async () => {
      const t = await mint({ ...claimsFor(P), key: idp.trustedPrivate, iatOffset: -3605, expOffset: -5 });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-12-${P}-02`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <trusted-key token, exp = now-5s>'), response: { status: res.status, body: res.body }, checks: ['status 401 (no grace period past expiry)'] });
      expect(isInvalidJwt(res)).toBe(true);
    });
    test(D(`TC-12-${P}-C1`), async () => {
      const t = await mint({ ...claimsFor(P), key: idp.trustedPrivate, expOffset: 3600 });
      const res = await get(synth[P], '/api/auth/me', `Bearer ${t}`);
      recordEvidence(`TC-12-${P}-C1`, { http_status: res.status, request: sanitized('/api/auth/me', 'Bearer <trusted-key token, exp = now+3600s>'), response: { status: res.status, body: res.body }, checks: ['non-expired sibling is NOT rejected with the invalid-JWT 401'], observations: `Downstream HTTP ${res.status} "${res.body?.message ?? ''}".` });
      expect(isInvalidJwt(res)).toBe(false);
    });
  });
});

