// TC-11 remediation check: with Supabase "Require current password when updating" ON in the TEST project, the portals'
// password workflows must still work and the direct Auth bypass must be closed. REAL backend code of each portal.
//   -02 mandatory first-login change     -03 recovery / administrative-reset link completes through the backend
//   -04 direct Auth change without / with wrong current password is rejected, correct one still works
// Every test restores the provisioned shared password and clears must_change_password in a finally block.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { startBackend, stopAll, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios, PORTALS } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const ROLE_ACCOUNT = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };
const ctx = testContext();
const cfg = loadVerifiedTestConfig();
const SHARED = ctx.sharedPassword;
const svcH = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const anonH = { apikey: cfg.env.TEST_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
let pool;
beforeAll(() => { pool = ctx.pool(); });
afterAll(async () => { await pool?.end(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function signInRetry(email, password) {
  for (let i = 0; i < 3; i++) { const r = await ctx.signIn(email, password); if (r.status !== 429) return r; await sleep(65000); }
  return { status: 429, body: null };
}
const admin = async (authId, body) => { const r = await fetch(`${ctx.api}/auth/v1/admin/users/${authId}`, { method: 'PUT', headers: svcH, body: JSON.stringify(body) }); return r.status; };
const post = (base, token, body) => request(base.url).post('/api/auth/password').set('Authorization', `Bearer ${token}`).send(body);
const get = (base, path, token) => request(base.url).get(path).set('Authorization', `Bearer ${token}`);

for (const P of PORTAL_CODES) describe(`${P} native-current-password workflows`, () => {
  const D = (id) => `${id} ${S[id].title}`;
  let be; let acct; let authId;
  const restore = async () => { await admin(authId, { password: SHARED, app_metadata: { must_change_password: false } }); };

  beforeAll(async () => {
    be = await startBackend(P, { cfg, label: 'real' });
    acct = ctx.account(ROLE_ACCOUNT[P]);
    authId = (await pool.query('select auth_user_id from users where lower(email)=lower($1)', [acct.email])).rows[0].auth_user_id;
    await restore();
  }, 240000);
  afterAll(async () => { await restore().catch(() => {}); await stopAll([be]); });

  test(D(`TC-11-${P}-02`), async () => {
    const temp = 'Temp!Passw0rd#77'; const next = 'First!Login#Passw0rd9';
    try {
      expect(await admin(authId, { password: temp, app_metadata: { must_change_password: true } })).toBe(200);
      const si = await signInRetry(acct.email, temp);
      const claimBefore = ctx.decode(si.body.access_token).app_metadata?.must_change_password;
      const blocked = await get(be, PORTALS[P].protectedPath, si.body.access_token);
      const me = await get(be, '/api/auth/me', si.body.access_token);
      const change = await post(be, si.body.access_token, { currentPassword: temp, newPassword: next });
      const si2 = await signInRetry(acct.email, next);
      const claimAfter = ctx.decode(si2.body.access_token).app_metadata?.must_change_password;
      const open = await get(be, PORTALS[P].protectedPath, si2.body.access_token);
      const tempDead = (await signInRetry(acct.email, temp)).status === 400;
      recordEvidence(`TC-11-${P}-02`, {
        http_status: `protected:${blocked.status} change:${change.status}`,
        request: { sequence: 'admin sets temporary password + must_change_password=true -> sign in -> GET protected route -> GET /api/auth/me -> POST /api/auth/password {currentPassword:temp,newPassword:new} -> sign in with new -> GET protected route' },
        response: { claimBefore, protectedRouteWhileFlagged: { status: blocked.status, message: blocked.body?.message }, meWhileFlagged: { status: me.status, mustChangePassword: me.body?.user?.mustChangePassword }, change: { status: change.status, message: change.body?.message }, claimAfter, protectedRouteAfter: open.status, temporaryPasswordRejectedAfter: tempDead },
        checks: ['flagged account: protected route 428, /me and /password allowed', 'change with temporary password returns 200', 'flag cleared in the new token', 'protected route no longer 428', 'temporary password stops working'],
        environment_note: 'Require current password when updating = ON in the test project; the backend uses the admin API so the native check does not apply.',
      });
      expect(claimBefore).toBe(true); expect(blocked.status).toBe(428); expect(me.status).toBe(200); expect(me.body.user.mustChangePassword).toBe(true);
      expect(change.status).toBe(200); expect(claimAfter).toBe(false); expect(open.status).not.toBe(428); expect(tempDead).toBe(true);
    } finally { await restore(); }
  }, 240000);

  test(D(`TC-11-${P}-03`), async () => {
    const next = 'Recover!Passw0rd#55';
    try {
      // identical token type to the email sent by the admin "send reset email" action and by "Forgot password"; generate_link sends no email
      const gl = await fetch(`${ctx.api}/auth/v1/admin/generate_link`, { method: 'POST', headers: svcH, body: JSON.stringify({ type: 'recovery', email: acct.email }) });
      const th = (await gl.json()).hashed_token;
      const v = await fetch(`${ctx.api}/auth/v1/verify`, { method: 'POST', headers: anonH, body: JSON.stringify({ type: 'recovery', token_hash: th }) });
      const session = await v.json();
      const methods = (ctx.decode(session.access_token).amr ?? []).map((a) => a.method);
      const noCurrent = await post(be, session.access_token, { newPassword: next });
      const newWorks = (await signInRetry(acct.email, next)).status === 200;
      const oldDead = (await signInRetry(acct.email, SHARED)).status === 400;
      // single-use: the same link cannot be replayed
      const replay = await fetch(`${ctx.api}/auth/v1/verify`, { method: 'POST', headers: anonH, body: JSON.stringify({ type: 'recovery', token_hash: th }) });
      recordEvidence(`TC-11-${P}-03`, {
        http_status: noCurrent.status,
        request: { sequence: 'admin generate_link(recovery) -> /auth/v1/verify -> POST /api/auth/password {newPassword} (no currentPassword)' },
        response: { linkVerifyStatus: v.status, sessionAmr: methods, change: { status: noCurrent.status, message: noCurrent.body?.message }, newPasswordSignsIn: newWorks, oldPasswordRejected: oldDead, linkReplayStatus: replay.status },
        checks: ['recovery session accepted by the backend without a current password', 'new password signs in, old one does not', 'recovery link is single-use'],
        environment_note: 'Administrative reset in the Admin portal calls resetPasswordForEmail, which produces this same recovery token; the Admin endpoint itself is OTP-gated and sends real email, so the Auth-layer token is used here.',
      });
      expect(v.status).toBe(200); expect(methods.some((m) => ['recovery', 'otp'].includes(m)), 'amr method the backend accepts as an email link').toBe(true);
      expect(noCurrent.status).toBe(200); expect(newWorks).toBe(true); expect(oldDead).toBe(true); expect(replay.status).not.toBe(200);
    } finally { await restore(); }
  }, 240000);

  test(D(`TC-11-${P}-04`), async () => {
    try {
      const si = await signInRetry(acct.email, SHARED); const tk = si.body.access_token;
      const next = 'Direct!Passw0rd#31';
      const none = await ctx.updateOwnUser(tk, { password: next });
      const wrong = await ctx.updateOwnUser(tk, { password: next, current_password: `${SHARED}-wrong` });
      const stillOld = (await signInRetry(acct.email, SHARED)).status === 200;
      const right = await ctx.updateOwnUser(tk, { password: next, current_password: SHARED });
      const newWorks = right.status === 200 ? (await signInRetry(acct.email, next)).status === 200 : false;
      recordEvidence(`TC-11-${P}-04`, {
        http_status: `none:${none.status} wrong:${wrong.status} right:${right.status}`,
        request: { method: 'PUT', path: '/auth/v1/user', body: '{password, current_password?}', account: acct.email },
        response: { withoutCurrent: { status: none.status, code: none.body?.error_code ?? none.body?.code }, wrongCurrent: { status: wrong.status, code: wrong.body?.error_code ?? wrong.body?.code }, passwordUnchangedAfterRejections: stillOld, correctCurrent: right.status, newPasswordSignsIn: newWorks },
        checks: ['no current_password rejected (400 current_password_required)', 'wrong current_password rejected (400 current_password_invalid)', 'password unchanged after rejections', 'correct current_password accepted'],
      });
      expect(none.status).toBe(400); expect(none.body.error_code ?? none.body.code).toBe('current_password_required');
      expect(wrong.status).toBe(400); expect(wrong.body.error_code ?? wrong.body.code).toBe('current_password_invalid');
      expect(stillOld).toBe(true); expect(right.status).toBe(200); expect(newWorks).toBe(true);
    } finally { await restore(); }
  }, 240000);
});
