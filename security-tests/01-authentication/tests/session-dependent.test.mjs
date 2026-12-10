// Group 01 tests that need an authenticated success path (so they need public.check_session_activity):
//   TC-09-*-03 (live weak-password rejection), TC-11-*-01 / -C1 (current-password check), TC-17-*-02 (session-activity semantics).
// Implemented after environment parity added the production definition of check_session_activity to the test project.
// REAL backend code, genuine Supabase tokens of synthetic accounts, test project only. A SYNTH backend (synthetic ES256 issuer,
// application code unchanged) is used only where a token must name a session/user pair that Supabase would never issue.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { startBackend, stopAll, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { makeSyntheticIdp, mint } from '../../shared/helpers/tokens.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const ROLE_ACCOUNT = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };
const MSG_INVALID = 'Invalid or expired session. Please log in again.';
const ctx = testContext();
const cfg = loadVerifiedTestConfig();
const issuer = `${cfg.apiUrl}/auth/v1`;
const SHARED = ctx.sharedPassword;
let idp; let pool;

beforeAll(async () => { idp = await makeSyntheticIdp(); pool = ctx.pool(); }, 60000);
afterAll(async () => { await pool?.end(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function signInRetry(email, password) {
  for (let i = 0; i < 3; i++) {
    const r = await ctx.signIn(email, password);
    if (r.status !== 429) return r;
    await sleep(65000);
  }
  return { status: 429, body: null };
}
const post = (base, path, token, body) => request(base.url).post(path).set('Authorization', `Bearer ${token}`).send(body);
const get = (base, path, token) => request(base.url).get(path).set('Authorization', `Bearer ${token}`);
const passwordStillWorks = async (email, password) => (await signInRetry(email, password)).status === 200;

for (const P of PORTAL_CODES) describe(`${P} session-dependent`, () => {
  const D = (id) => `${id} ${S[id].title}`;
  let real; let synth; let acct; let authId; let token;

  beforeAll(async () => {
    [real, synth] = await Promise.all([startBackend(P, { cfg, label: 'real' }), startBackend(P, { cfg, label: 'synth', syntheticJwks: idp.jwks })]);
    acct = ctx.account(ROLE_ACCOUNT[P]);
    const { rows } = await pool.query('select auth_user_id from users where lower(email)=lower($1)', [acct.email]);
    authId = rows[0].auth_user_id;
    const r = await signInRetry(acct.email, acct.password);
    expect(r.status, 'synthetic account must sign in').toBe(200);
    token = r.body.access_token;
  }, 240000);
  afterAll(async () => {
    // leave the shared synthetic password exactly as provisioned, whatever happened above
    await ctx.adminSetPassword(authId, SHARED).catch(() => {});
    if (token) await ctx.signOut(token).catch(() => {});
    await stopAll([real, synth]);
  });

  test(D(`TC-09-${P}-03`), async () => {
    // Weak candidates the PORTAL policy must reject (10-72 chars, upper + lower + digit), sent with the CORRECT current password.
    const weak = { 'too short (7)': 'Abcde1x', 'no upper-case': 'abcdefgh12', 'no digit': 'Abcdefghij', 'too long (73)': 'Aa1'.padEnd(73, 'x') };
    const seen = [];
    for (const [name, pw] of Object.entries(weak)) {
      const res = await post(real, '/api/auth/password', token, { currentPassword: acct.password, newPassword: pw });
      seen.push({ case: name, status: res.status, message: res.body?.message });
      expect(res.status, name).toBe(400);
    }
    // FIX-01: the old 'meets portal policy but no symbol' case. The portal now rejects it itself, with its own message, before Supabase is asked.
    const noSymbol = await post(real, '/api/auth/password', token, { currentPassword: acct.password, newPassword: 'Abcdefgh12' });
    seen.push({ case: 'no symbol (formerly accepted by the portal, refused by Auth)', status: noSymbol.status, message: noSymbol.body?.message });
    expect(noSymbol.status).toBe(400);
    expect(noSymbol.body.message).toMatch(/symbol/i);
    expect(noSymbol.body.message, 'no raw Supabase character list').not.toMatch(/abcdefghijklmnopqrstuvwxyz/);
    const unchanged = await passwordStillWorks(acct.email, acct.password);
    recordEvidence(`TC-09-${P}-03`, {
      http_status: 400, request: { method: 'POST', path: '/api/auth/password', body: '{currentPassword:(correct, synthetic), newPassword:<weak candidate>}', candidates: Object.keys(weak).length + 1 },
      response: seen, checks: ['every weak candidate returns 400', 'password unchanged afterwards (original credentials still sign in)'],
      observations: 'FIX-01/03: the portal now requires a symbol like Auth does, so the no-symbol password is stopped with the portal\'s own sentence (last row) instead of Auth\'s raw character list.',
    });
    expect(unchanged).toBe(true);
  }, 180000);

  test(D(`TC-11-${P}-01`), async () => {
    const wrong = await post(real, '/api/auth/password', token, { currentPassword: `${SHARED}-wrong`, newPassword: 'Another!Passw0rd#1' });
    const missing = await post(real, '/api/auth/password', token, { newPassword: 'Another!Passw0rd#1' });
    const unchanged = await passwordStillWorks(acct.email, acct.password);
    const newNotAccepted = !(await passwordStillWorks(acct.email, 'Another!Passw0rd#1'));
    recordEvidence(`TC-11-${P}-01`, {
      http_status: wrong.status, request: { method: 'POST', path: '/api/auth/password', body: '{currentPassword:(wrong), newPassword:(valid strong)}' },
      response: { wrong: { status: wrong.status, message: wrong.body?.message }, missing: { status: missing.status, message: missing.body?.message }, originalPasswordStillWorks: unchanged, requestedPasswordWorks: !newNotAccepted },
      checks: ['wrong current password returns 400', 'missing current password returns 400', 'original password still signs in', 'requested new password does not sign in'],
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toMatch(/current password is incorrect/i);
    expect(missing.status).toBe(400);
    expect(unchanged).toBe(true);
    expect(newNotAccepted).toBe(true);
  }, 180000);

  test(D(`TC-11-${P}-C1`), async () => {
    const next = 'Changed!Passw0rd#42';
    const ok = await post(real, '/api/auth/password', token, { currentPassword: acct.password, newPassword: next });
    const newWorks = await passwordStillWorks(acct.email, next);
    const oldRejected = (await signInRetry(acct.email, acct.password)).status === 400;
    const restored = await ctx.adminSetPassword(authId, SHARED);
    recordEvidence(`TC-11-${P}-C1`, {
      http_status: ok.status, request: { method: 'POST', path: '/api/auth/password', body: '{currentPassword:(correct), newPassword:(valid strong)}' },
      response: { status: ok.status, message: ok.body?.message, newPasswordSignsIn: newWorks, oldPasswordRejected: oldRejected, sharedPasswordRestoredStatus: restored.status },
      checks: ['correct current password returns 200', 'new password signs in', 'old password no longer signs in', 'test harness restored the provisioned password'],
      observations: 'Control for TC-11-*-01: proves the 400s there come from the current-password check, not from a dead endpoint or strict policy.',
    });
    expect(ok.status).toBe(200);
    expect(newWorks).toBe(true);
    expect(oldRejected).toBe(true);
    expect(restored.status).toBe(200);
    // refresh the token: the password change may have rotated sessions
    const r = await signInRetry(acct.email, acct.password); token = r.body.access_token;
  }, 180000);

  test(D(`TC-17-${P}-02`), async () => {
    const claimsBase = { email: acct.email, issuer };
    const sid = ctx.decode(token).session_id;
    const first = await get(real, '/api/auth/me', token);
    const rowAfterFirst = (await pool.query('select last_activity_at, expired_at from session_activity where session_id=$1', [sid])).rows[0];
    await sleep(1200);
    const second = await get(real, '/api/auth/me', token);
    const rowAfterSecond = (await pool.query('select last_activity_at, expired_at from session_activity where session_id=$1', [sid])).rows[0];
    // second independent session of the same user
    const b = await signInRetry(acct.email, acct.password); const tokenB = b.body.access_token; const sidB = ctx.decode(tokenB).session_id;
    const bFirst = await get(real, '/api/auth/me', tokenB);
    const aStill = await get(real, '/api/auth/me', token);
    // token naming a session that Supabase never created, for a real user (needs the synthetic issuer)
    const unknownSession = await mint({ sub: authId, ...claimsBase, sessionId: crypto.randomUUID(), key: idp.trustedPrivate });
    const unknownRes = await get(synth, '/api/auth/me', unknownSession);
    // real session id of this user's session A, but claiming to be another user
    const other = (await pool.query("select auth_user_id from users where lower(email)=lower('student2@campuscore.test')")).rows[0].auth_user_id;
    const crossUser = await mint({ sub: other, email: 'student2@campuscore.test', issuer, sessionId: sid, key: idp.trustedPrivate });
    const crossRes = await get(synth, '/api/auth/me', crossUser);
    // inactivity: age session B's last activity past the 1-hour limit directly in the TEST database
    await pool.query("update session_activity set last_activity_at = now() - interval '61 minutes' where session_id=$1", [sidB]);
    const bIdle = await get(real, '/api/auth/me', tokenB);
    const rowB = (await pool.query('select expired_at from session_activity where session_id=$1', [sidB])).rows[0];
    const bAgain = await get(real, '/api/auth/me', tokenB); // expiry is sticky
    const aAfterBIdle = await get(real, '/api/auth/me', token);
    await ctx.signOut(tokenB).catch(() => {});
    recordEvidence(`TC-17-${P}-02`, {
      http_status: `first:${first.status} idleExpired:${bIdle.status}`,
      request: { method: 'GET', path: '/api/auth/me', note: 'genuine tokens for two sessions of one synthetic user; synthetic-issuer tokens for the unknown-session and cross-user cases; inactivity simulated by ageing session_activity in the TEST database' },
      response: {
        firstCall: first.status, secondCall: second.status, activityRecorded: !!rowAfterFirst, lastActivityAdvanced: new Date(rowAfterSecond.last_activity_at) > new Date(rowAfterFirst.last_activity_at),
        secondSessionBFirst: bFirst.status, sessionAStillValidWhileBActive: aStill.status,
        unknownSessionId: { status: unknownRes.status, message: unknownRes.body?.message }, sessionOfAnotherUser: { status: crossRes.status, message: crossRes.body?.message },
        afterOneHourInactivity: { status: bIdle.status, message: bIdle.body?.message, expiredAtSet: !!rowB.expired_at }, expiryIsSticky: bAgain.status, otherSessionUnaffectedByIdleSession: aAfterBIdle.status,
      },
      checks: ['valid session accepted and activity recorded/advanced', 'two sessions of one user are independent', 'session id unknown to Supabase is refused (401)', "a user's session id presented under another identity is refused (401)", 'session idle >= 1 hour is refused (401) and stays expired', "an idle session does not expire the user's other session"],
    });
    expect(first.status).toBe(200); expect(second.status).toBe(200);
    expect(new Date(rowAfterSecond.last_activity_at) > new Date(rowAfterFirst.last_activity_at)).toBe(true);
    expect(bFirst.status).toBe(200); expect(aStill.status).toBe(200);
    expect(unknownRes.status).toBe(401); expect(unknownRes.body.message).toMatch(/log in again/i);
    expect(crossRes.status).toBe(401);
    expect(bIdle.status).toBe(401); expect(rowB.expired_at).toBeTruthy(); expect(bAgain.status).toBe(401);
    expect(aAfterBIdle.status).toBe(200);
  }, 240000);
});
