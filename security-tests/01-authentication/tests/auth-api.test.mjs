// Group 01 live API checks against the isolated TEST Supabase Auth: TC-09-API-01, TC-10-API-01, TC-11-API-01, TC-17-API-01/02.
// Mutating cases use the dedicated synthetic account student2@campuscore.test and ALWAYS restore its password in finally{}.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { testContext } from '../../shared/helpers/supa.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const ctx = testContext();
const PW = ctx.sharedPassword;
const MUTATE_EMAIL = 'student2@campuscore.test';
let pool; let mutateAuthId;
const D = (id) => `${id} ${S[id].title}`;

beforeAll(async () => {
  pool = ctx.pool();
  mutateAuthId = (await pool.query('select auth_user_id from users where lower(email)=lower($1)', [MUTATE_EMAIL])).rows[0].auth_user_id;
}, 60000);
afterAll(async () => {
  // belt and braces: guarantee the mutated account is back to its seeded password
  await ctx.adminSetPassword(mutateAuthId, PW);
  await pool?.end();
});

async function restoreAndVerify() {
  const r = await ctx.adminSetPassword(mutateAuthId, PW);
  expect(r.status, 'password restore must succeed').toBe(200);
  const s = await ctx.signIn(MUTATE_EMAIL, PW);
  expect(s.status, 'restored password must authenticate').toBe(200);
  await ctx.signOut(s.body.access_token);
}

describe('TC-10 Supabase Auth incorrect credentials', () => {
  test(D('TC-10-API-01'), async () => {
    const known = ctx.account('STUDENT').email;
    const unknown = 'no.such.account.synthetic@campuscore.test';
    const control = await ctx.signIn(known, PW);                       // control: correct password works => account exists, fixture alive
    const wrongKnown = await ctx.signIn(known, `${PW}-WRONG`);
    const wrongUnknown = await ctx.signIn(unknown, `${PW}-WRONG`);
    if (control.body?.access_token) await ctx.signOut(control.body.access_token);
    const shape = (r) => ({ status: r.status, error_code: r.body?.error_code, msg: r.body?.msg, error: r.body?.error, hasToken: !!r.body?.access_token });
    recordEvidence('TC-10-API-01', {
      http_status: wrongKnown.status,
      request: { method: 'POST', path: '/auth/v1/token?grant_type=password', cases: ['correct password (control)', 'wrong password, existing account', 'wrong password, unknown account'] },
      response: { control: shape(control), wrongKnown: shape(wrongKnown), wrongUnknown: shape(wrongUnknown) },
      checks: ['control sign-in 200', 'wrong password rejected without token', 'known-account and unknown-account responses are identical'],
    });
    expect(control.status).toBe(200);
    expect(wrongKnown.status).toBe(400);
    expect(wrongKnown.body.access_token).toBeUndefined();
    expect(shape(wrongUnknown)).toEqual(shape(wrongKnown));
  });
});

describe('TC-09 / TC-11 password change directly against Supabase Auth (bypassing the portal backend)', () => {
  // The portals' frontends hold a normal Supabase session. If Auth itself accepts PUT /auth/v1/user with a new password,
  // the backend's policy (TC-09) and current-password check (TC-11) can be bypassed by calling Auth directly.
  test(D('TC-09-API-01'), async () => {
    const attempts = [
      { name: '8 chars, mixed (below app minimum of 10)', pw: 'Abcdef12' },
      { name: '12 chars, no upper-case and no digit', pw: 'alllowercase' },
    ];
    const results = [];
    try {
      for (const a of attempts) {
        const s = await ctx.signIn(MUTATE_EMAIL, PW);
        expect(s.status).toBe(200);
        const upd = await ctx.updateOwnUser(s.body.access_token, { password: a.pw });
        results.push({ case: a.name, status: upd.status, error_code: upd.body?.error_code, msg: upd.body?.msg, accepted: upd.status === 200 });
        await ctx.signOut(s.body.access_token);
        await restoreAndVerify();
      }
    } finally { await ctx.adminSetPassword(mutateAuthId, PW); }
    const accepted = results.filter((r) => r.accepted);
    recordEvidence('TC-09-API-01', {
      http_status: results.map((r) => r.status).join(','),
      request: { method: 'PUT', path: '/auth/v1/user', body: '{ password: <policy-violating value> } with the user\'s own session token' },
      response: results,
      checks: ['Auth rejects both policy-violating passwords (400/422)'],
      observations: accepted.length
        ? `Supabase Auth ACCEPTED ${accepted.length} password(s) that violate the app policy (10-72 chars, upper+lower+digit). The policy exists only in portal code (frontend + POST /api/auth/password); a signed-in user can call Auth directly. Test project Auth settings may differ from production: confirm Authentication > Password settings in production before concluding severity.`
        : 'Auth enforced a policy at least as strict as these cases.',
      severity_note: accepted.length ? 'Candidate vulnerability (policy bypass); production Auth configuration unverified.' : undefined,
    });
    expect(accepted, 'Auth server accepted password(s) violating the documented policy').toEqual([]);
  });

  test(D('TC-11-API-01'), async () => {
    let upd; let loginOld; let loginNew;
    const newPw = 'Zz9-Synthetic-Temp-Pw-123';
    try {
      const s = await ctx.signIn(MUTATE_EMAIL, PW);
      expect(s.status).toBe(200);
      upd = await ctx.updateOwnUser(s.body.access_token, { password: newPw });          // no current_password supplied
      await ctx.signOut(s.body.access_token);
      loginNew = await ctx.signIn(MUTATE_EMAIL, newPw);
      loginOld = await ctx.signIn(MUTATE_EMAIL, PW);
      if (loginNew.body?.access_token) await ctx.signOut(loginNew.body.access_token);
    } finally { await restoreAndVerify(); }
    const changed = upd.status === 200 && loginNew.status === 200;
    recordEvidence('TC-11-API-01', {
      http_status: upd.status,
      request: { method: 'PUT', path: '/auth/v1/user', body: '{ password: <new strong value> } (no current password supplied) with a fresh session token' },
      response: { update: { status: upd.status, error_code: upd.body?.error_code, msg: upd.body?.msg }, loginWithNewPassword: loginNew.status, loginWithOldPassword: loginOld.status },
      checks: ['password change without current-password verification is rejected by Auth'],
      observations: changed
        ? 'A fresh Supabase session changed the account password with NO current-password check, directly against Auth. The backend control (POST /api/auth/password verifies the current password) can be bypassed by any signed-in user (or anyone holding a stolen access token). Supabase "secure password change" only forces re-authentication when the session is older than 24 h. Test project Auth settings may differ from production.'
        : 'Auth rejected the change.',
      severity_note: changed ? 'Candidate vulnerability (current-password control bypass); production Auth configuration unverified. Account restored.' : undefined,
    });
    expect(changed, 'Auth allowed password change without current-password verification').toBe(false);
  });
});

describe('TC-17 independent sessions (Supabase Auth)', () => {
  test(D('TC-17-API-01'), async () => {
    const email = 'student3@campuscore.test';
    const a = await ctx.signIn(email, PW);
    const b = await ctx.signIn(email, PW);
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    const sa = ctx.decode(a.body.access_token); const sb = ctx.decode(b.body.access_token);
    const bothBefore = [(await ctx.getUser(a.body.access_token)).status, (await ctx.getUser(b.body.access_token)).status];
    const logoutA = await ctx.signOut(a.body.access_token, 'local');
    const aAfter = await ctx.getUser(a.body.access_token);
    const bAfter = await ctx.getUser(b.body.access_token);
    await ctx.signOut(b.body.access_token);
    recordEvidence('TC-17-API-01', {
      http_status: `A-after-logout:${aAfter.status} B-after:${bAfter.status}`,
      request: { method: 'POST/GET', path: '/auth/v1/token, /auth/v1/logout?scope=local, /auth/v1/user', note: 'two logins of the same synthetic user' },
      response: { sameUser: sa.sub === sb.sub, sessionIdsDistinct: sa.session_id !== sb.session_id, refreshTokensDistinct: a.body.refresh_token !== b.body.refresh_token, statusBothBeforeLogout: bothBefore, logoutA, userCallWithAAfterLogout: aAfter.status, userCallWithBAfter: bAfter.status },
      checks: ['distinct session_id and refresh tokens', 'logging out session A leaves session B authenticated'],
      observations: `Session A after its own logout: HTTP ${aAfter.status} (informational; documented policy does not state revocation semantics). No policy forbidding concurrent sessions was found in code or frontend text.`,
    });
    expect(sa.sub).toBe(sb.sub);
    expect(sa.session_id).not.toBe(sb.session_id);
    expect(a.body.refresh_token).not.toBe(b.body.refresh_token);
    expect(bothBefore).toEqual([200, 200]);
    expect(bAfter.status).toBe(200);
  });

  test(D('TC-17-API-02'), async () => {
    const one = await ctx.signIn(ctx.account('STUDENT').email, PW);
    const two = await ctx.signIn(MUTATE_EMAIL, PW);
    const who1 = await ctx.getUser(one.body.access_token);
    const who2 = await ctx.getUser(two.body.access_token);
    await ctx.signOut(one.body.access_token); await ctx.signOut(two.body.access_token);
    recordEvidence('TC-17-API-02', {
      http_status: `${who1.status},${who2.status}`,
      request: { method: 'GET', path: '/auth/v1/user', note: 'token of user 1, token of user 2' },
      response: { distinctSubjects: ctx.decode(one.body.access_token).sub !== ctx.decode(two.body.access_token).sub, user1Email: who1.body?.email, user2Email: who2.body?.email },
      checks: ['each token resolves only to its own identity'],
    });
    expect(who1.body.email).toBe(ctx.account('STUDENT').email);
    expect(who2.body.email).toBe(MUTATE_EMAIL);
    expect(who1.body.id).not.toBe(who2.body.id);
  });
});
