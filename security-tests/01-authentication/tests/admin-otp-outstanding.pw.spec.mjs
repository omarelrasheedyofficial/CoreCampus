// Group 01 outstanding Admin scenarios that sit behind the email-OTP gate: TC-09-ADM-04, TC-11-ADM-UI-02, TC-09-ADM-10,
// plus two labelled regression extras (TC-09-ADM-11, TC-11-ADM-X1). The OTP gate is completed through the NORMAL application flow
// (real send + verify endpoints / UI); nothing is bypassed. Delivery is MOCK: a loopback sink answers the provider call (Group 02 harness).
// Recorded against Group 01, not Group 02. Codes are held in memory only; screenshots are taken before typing a code or after the screen is gone.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startBackend, startFrontend, stopAll, loadVerifiedTestConfig } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { startMailSink } from '../../shared/helpers/mail-sink.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { uiLogin, sessionsIn, expectOtpScreen, otpScreen, sendCodeInUi, typeCode, clickVerify } from '../../shared/helpers/otp-ui.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const D = (id) => `${id} ${S[id].title}`;
const ctx = testContext(); const cfg = loadVerifiedTestConfig();
const SHOTS = path.resolve(import.meta.dirname, '../evidence/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (page, id) => page.screenshot({ path: path.join(SHOTS, `${id}.png`) });
const ADMIN = ctx.account('ADMIN'); const PW = ctx.sharedPassword;
const allowedHosts = new Set(['127.0.0.1', cfg.apiHost]);
const svcH = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const adminPut = (authId, body) => fetch(`${ctx.api}/auth/v1/admin/users/${authId}`, { method: 'PUT', headers: svcH, body: JSON.stringify(body) });
let sink; let be; let fe; let pool; let adminAuthId; const authOnlyCreated = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(240000);
test.beforeAll(async () => {
  test.setTimeout(240000);
  sink = await startMailSink(); pool = ctx.pool();
  adminAuthId = (await pool.query('select auth_user_id from users where lower(email)=lower($1)', [ADMIN.email])).rows[0].auth_user_id;
  be = await startBackend('ADM', { cfg, label: 'g01-otp', mailSinkUrl: sink.url });
  fe = await startFrontend('ADM', be.port, { cfg });
});
test.afterAll(async () => {
  for (const id of authOnlyCreated) await fetch(`${ctx.api}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: svcH }).catch(() => {});
  await adminPut(adminAuthId, { password: PW, app_metadata: { must_change_password: false } }).catch(() => {});
  await pool?.query('delete from login_email_otp where auth_user_id=$1', [adminAuthId]).catch(() => {});
  await pool?.query('delete from login_email_otp_lockout where auth_user_id=$1', [adminAuthId]).catch(() => {});
  await pool?.end(); await stopAll([fe, be]); await sink?.stop();
});

async function guardedContext(browser) {
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    return allowedHosts.has(u.hostname) ? route.continue() : route.abort();
  });
  return context;
}
/** Normal OTP completion in the browser: send, read the code from the sink, type it, verify. */
async function passOtpGate(page) {
  await expectOtpScreen(page);
  const code = await sendCodeInUi(page, sink, ADMIN.email);
  await typeCode(page, code); await clickVerify(page);
  await expect(otpScreen(page)).toBeHidden({ timeout: 30000 });
}
/** Normal OTP completion over the API. Returns the access token of a verified session. */
async function apiVerifiedSession() {
  let r; for (let i = 0; i < 3; i++) { r = await ctx.signIn(ADMIN.email, PW); if (r.status !== 429) break; await new Promise((x) => setTimeout(x, 65000)); }
  const token = r.body.access_token;
  const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const before = sink.count(ADMIN.email);
  const send = await fetch(`${be.url}/api/auth/email-otp/send`, { method: 'POST', headers: H, body: '{}' });
  if (send.status !== 200 || sink.count(ADMIN.email) !== before + 1) throw new Error(`OTP send failed (${send.status})`);
  const ver = await fetch(`${be.url}/api/auth/email-otp/verify`, { method: 'POST', headers: H, body: JSON.stringify({ code: sink.peekCode(ADMIN.email) }) });
  if (ver.status !== 200) throw new Error(`OTP verify failed (${ver.status})`);
  return { token, H };
}

test(D('TC-09-ADM-04'), async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage();
  const passwordCalls = []; let token;
  page.on('request', (r) => { if (r.url().includes('/api/auth/password')) passwordCalls.push(r.method()); });
  try {
    expect(await uiLogin(page, fe.url, ADMIN.email, PW)).toBe(200);
    token = (await sessionsIn(page))[0]?.accessToken;
    await passOtpGate(page);
    await page.goto(`${fe.url}/profile`);
    const form = page.locator('form.password-form');
    await expect(form).toBeVisible({ timeout: 20000 });
    const fields = form.locator('input[type=password]');
    const submit = form.locator('button[type=submit]');
    await expect(form.getByText(/a digit and a symbol/)).toBeVisible();
    const outcomes = [];
    for (const [name, weak, expected] of [
      ['too short', 'Abcde1x', /10.72 characters/],
      ['no upper-case', 'abcdefgh12', /upper-case letter, a lower-case letter, a digit and a symbol/],
      ['no digit', 'Abcdefghij', /upper-case letter, a lower-case letter, a digit and a symbol/],
      ['no symbol (FIX-01)', 'Abcdefgh12', /a digit and a symbol/],
    ]) {
      await fields.nth(0).fill(PW); await fields.nth(1).fill(weak); await fields.nth(2).fill(weak);
      await submit.click();
      await expect(page.getByText(expected).first()).toBeVisible();
      outcomes.push({ case: name, message: (await page.getByText(expected).first().innerText()).trim() });
    }
    await shot(page, 'TC-09-ADM-04');
    recordEvidence('TC-09-ADM-04', {
      http_status: 'n/a (client-side)', preconditions: 'Admin signed in and passed the email-OTP gate through the normal flow (mock mail sink)',
      request: { action: 'open /profile, submit the change-password form with weak new passwords (correct current password)' },
      response: { outcomes, backendPasswordRequests: passwordCalls.length },
      checks: ['weak password shows the policy message in the UI (incl. symbol requirement)', 'no request reached POST /api/auth/password (rejected before submission)'],
    });
    expect(passwordCalls).toHaveLength(0);
  } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
});

test(D('TC-11-ADM-UI-02'), async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage();
  const temp = 'Temp!Passw0rd#78'; const next = 'First!Login#Passw0rd8';
  try {
    await adminPut(adminAuthId, { password: temp, app_metadata: { must_change_password: true } });
    expect(await uiLogin(page, fe.url, ADMIN.email, temp)).toBe(200);
    const form = page.locator('form.password-form');
    await expect(form).toBeVisible({ timeout: 25000 });
    await shot(page, 'TC-11-ADM-UI-02-required');
    const fields = form.locator('input[type=password]');
    await expect(fields).toHaveCount(3);
    await fields.nth(0).fill(temp); await fields.nth(1).fill('Abcdefgh12'); await fields.nth(2).fill('Abcdefgh12');
    await form.locator('button[type=submit]').click();
    await expect(page.getByText(/a digit and a symbol/).first()).toBeVisible();
    await fields.nth(0).fill(temp); await fields.nth(1).fill(next); await fields.nth(2).fill(next);
    await form.locator('button[type=submit]').click();
    await expect(form).toBeHidden({ timeout: 40000 });
    const otpFollows = await otpScreen(page).waitFor({ timeout: 30000 }).then(() => true, () => false); // the mandatory change comes first, then the OTP gate
    await passOtpGate(page);
    await page.waitForTimeout(1500);
    await shot(page, 'TC-11-ADM-UI-02');
    const tok = await ctx.signIn(ADMIN.email, next);
    const claim = ctx.decode(tok.body.access_token).app_metadata?.must_change_password;
    recordEvidence('TC-11-ADM-UI-02', {
      http_status: 'n/a (browser flow)', preconditions: 'flagged Admin account (must_change_password), temporary password; OTP completed through the normal flow (mock mail sink)',
      request: { action: 'sign in with temporary password, complete the mandatory change form, then the email-OTP step' },
      response: { changeFormShownAfterLogin: true, symbolMessageShownForNoSymbol: true, formGoneAfterChange: true, otpScreenFollowedChange: otpFollows, portalOpenedAfterOtp: true, newPasswordSignsIn: tok.status === 200, mustChangePasswordClaimAfter: claim, urlAfter: new URL(page.url()).pathname },
      checks: ['flagged login lands on the mandatory change form (3 fields)', 'no-symbol password refused with the symbol message; strong password accepted', 'after the change the email-OTP gate is shown, then the portal opens', 'flag cleared in the token claims'],
      environment_note: 'Supabase Auth: Require current password when updating = ON (test project).',
    });
    expect(otpFollows).toBe(true); expect(tok.status).toBe(200); expect(claim).toBe(false);
    if (tok.body?.access_token) await ctx.signOut(tok.body.access_token).catch(() => {});
  } finally { await adminPut(adminAuthId, { password: PW, app_metadata: { must_change_password: false } }); await context.close(); }
});

test(D('TC-09-ADM-10'), async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage();
  const createCalls = []; let token;
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/users$/.test(new URL(r.url()).pathname)) createCalls.push(r.url()); });
  const authOnly = `fix02-ui-${Math.random().toString(36).slice(2, 8)}@campuscore.test`;
  try {
    const seed = await (await fetch(`${ctx.api}/auth/v1/admin/users`, { method: 'POST', headers: svcH, body: JSON.stringify({ email: authOnly, password: 'Pr0be!Start#42x', email_confirm: true }) })).json();
    authOnlyCreated.push(seed.id);
    const usersBefore = Number((await pool.query('select count(*) n from users')).rows[0].n);
    expect(await uiLogin(page, fe.url, ADMIN.email, PW)).toBe(200);
    token = (await sessionsIn(page))[0]?.accessToken;
    await passOtpGate(page);
    await page.goto(`${fe.url}/users/new`);
    await expect(page.getByText(/a digit and a symbol \(such as/)).toBeVisible({ timeout: 20000 });
    const fill = async (email, pw) => {
      await page.getByLabel('Full name *').fill('Synthetic Person'); await page.getByLabel('University email *').fill(email);
      await page.getByLabel(/Temporary password/).fill(pw); await page.getByLabel('Roles').selectOption('admin');
      await page.getByRole('button', { name: /create user/i }).click();
    };
    const results = [];
    await fill('fix01.weak@campuscore.test', 'Abcdefgh12');
    await expect(page.getByText(/a digit and a symbol \(for example/)).toBeVisible();
    results.push({ case: 'no symbol', message: (await page.locator('.alert').first().innerText()).trim(), backendCalls: createCalls.length });
    await fill(ADMIN.email, 'Abcdefgh1!');
    await expect(page.getByText(/already exists/i)).toBeVisible({ timeout: 20000 });
    results.push({ case: 'email already in CampusCore', message: (await page.locator('.alert').first().innerText()).trim(), backendCalls: createCalls.length });
    await fill(authOnly, 'Abcdefgh1!');
    await expect(page.getByText(/already exists in the authentication service/i)).toBeVisible({ timeout: 20000 });
    results.push({ case: 'email only in Auth (FIX-02)', message: (await page.locator('.alert').first().innerText()).trim(), backendCalls: createCalls.length });
    await shot(page, 'TC-09-ADM-10');
    const usersAfter = Number((await pool.query('select count(*) n from users')).rows[0].n);
    recordEvidence('TC-09-ADM-10', {
      http_status: 'n/a (browser flow)', preconditions: 'Admin signed in and passed the email-OTP gate (mock mail sink); an Auth-only synthetic user created for the duplicate case and removed afterwards',
      request: { action: 'open /users/new; submit no-symbol password; existing CampusCore email; email that exists only in Auth' },
      response: { results, usersRowsBefore: usersBefore, usersRowsAfter: usersAfter },
      checks: ['hint names the symbol requirement', 'no-symbol password refused in the browser with the symbol message and no backend call', 'existing email -> "already exists" from the backend', 'Auth-only email -> "already exists in the authentication service" (FIX-02: correctly classified)', 'no user row was created'],
    });
    expect(results[0].backendCalls).toBe(0); expect(usersAfter).toBe(usersBefore);
  } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
});

test(D('TC-09-ADM-11'), async () => {
  const { token, H } = await apiVerifiedSession();
  const authOnly = `fix02-api-${Math.random().toString(36).slice(2, 8)}@campuscore.test`;
  try {
    const seed = await (await fetch(`${ctx.api}/auth/v1/admin/users`, { method: 'POST', headers: svcH, body: JSON.stringify({ email: authOnly, password: 'Pr0be!Start#42x', email_confirm: true }) })).json();
    authOnlyCreated.push(seed.id);
    const before = Number((await pool.query('select count(*) n from users')).rows[0].n);
    const post = async (email, password) => { const r = await fetch(`${be.url}/api/users`, { method: 'POST', headers: H, body: JSON.stringify({ fullName: 'Synthetic Person', email, password, roles: ['admin'] }) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
    const weak = await post('fix01.api.weak@campuscore.test', 'Abcdefgh12');
    const dupDb = await post(ADMIN.email, 'Abcdefgh1!');
    const dupAuth = await post(authOnly, 'Abcdefgh1!');
    const after = Number((await pool.query('select count(*) n from users')).rows[0].n);
    recordEvidence('TC-09-ADM-11', {
      evidence_class: 'regression extra (Group 01), runtime', http_status: `${weak.status}/${dupDb.status}/${dupAuth.status}`, preconditions: 'OTP-verified Admin session (normal flow, mock mail sink); an Auth-only synthetic user created and removed',
      response: { noSymbol: { status: weak.status, message: weak.body.message }, emailInCampusCore: { status: dupDb.status, message: dupDb.body.message }, emailOnlyInAuth: { status: dupAuth.status, message: dupAuth.body.message }, usersRowsBefore: before, usersRowsAfter: after },
      checks: ['no-symbol temporary password -> 400 symbol message', 'duplicate CampusCore email -> 409', 'Auth-only email -> 409 "authentication service" message', 'no users row created'],
    });
    expect(weak.status).toBe(400); expect(weak.body.message).toMatch(/symbol/i);
    expect(dupDb.status).toBe(409); expect(dupDb.body.message).toMatch(/already exists/i);
    expect(dupAuth.status).toBe(409); expect(dupAuth.body.message).toMatch(/already exists in the authentication service/i);
    expect(after).toBe(before);
  } finally { await ctx.signOut(token).catch(() => {}); }
});

test(D('TC-11-ADM-X3'), async () => {
  const target = (await pool.query("select user_id from users where lower(email)='l.nabil@campuscore.test'")).rows[0]?.user_id;
  const { token, H } = await apiVerifiedSession();
  try {
    const x = await fetch(`${be.url}/api/users/${target}/password-reset`, { method: 'POST', headers: H, body: JSON.stringify({ redirectTo: `${fe.url}/reset-password` }) });
    const b = await x.json().catch(() => ({}));
    recordEvidence('TC-11-ADM-X3', {
      evidence_class: 'regression extra (FIX-07), runtime', http_status: String(x.status), preconditions: 'OTP-verified Admin session (normal flow); target is a synthetic @campuscore.test account whose address the test project Auth rejects; no e-mail results',
      response: { status: x.status, bodyKeys: Object.keys(b), message: b.message, beforeFix: '500 "An unexpected error occurred." (+ detail in development mode)' },
      checks: ['Auth rejecting the address -> HTTP 400 with an application message (was 500)', 'body has no raw Auth text and no detail field'],
    });
    expect(x.status).toBe(400); expect(b.message).toMatch(/rejected the e-mail address/i); expect(Object.keys(b).sort()).toEqual(['message', 'success']);
  } finally { await ctx.signOut(token).catch(() => {}); }
});

test(D('TC-11-ADM-X1'), async () => {
  const target = (await pool.query("select user_id from users where lower(email)='l.nabil@campuscore.test'")).rows[0]?.user_id;
  expect(target, 'synthetic target user exists').toBeTruthy();
  const url = (id) => `${be.url}/api/users/${id}/password-reset`;
  const redirect = `${fe.url}/reset-password`;
  const unauth = await fetch(url(target), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirectTo: redirect }) });
  // signed in but NOT OTP-verified
  let r; for (let i = 0; i < 3; i++) { r = await ctx.signIn(ADMIN.email, PW); if (r.status !== 429) break; await new Promise((x) => setTimeout(x, 65000)); }
  const unverified = await fetch(url(target), { method: 'POST', headers: { Authorization: `Bearer ${r.body.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify({ redirectTo: redirect }) });
  await ctx.signOut(r.body.access_token).catch(() => {});
  const { token, H } = await apiVerifiedSession();
  try {
    const call = async (id, body) => { const x = await fetch(url(id), { method: 'POST', headers: H, body: JSON.stringify(body) }); return { status: x.status, message: (await x.json().catch(() => ({}))).message }; };
    const badId = await call('abc', { redirectTo: redirect });
    const missingUser = await call(999999, { redirectTo: redirect });
    const evil = await call(target, { redirectTo: 'http://127.0.0.1:1/evil' });
    const scheme = await call(target, { redirectTo: 'javascript:alert(1)' });
    const noBody = await call(target, {});
    const auditBefore = Number((await pool.query("select count(*) n from audit_logs where event_type='password_reset_sent'")).rows[0].n);
    const valid = await call(target, { redirectTo: redirect }); // ONE well-formed request for a synthetic .test account: recorded as an observation only (see TC-11-ADM-X2, BLOCKED)
    const auditAfter = Number((await pool.query("select count(*) n from audit_logs where event_type='password_reset_sent'")).rows[0].n);
    recordEvidence('TC-11-ADM-X1', {
      evidence_class: 'regression extra (Group 01), runtime', http_status: `unauth:${unauth.status} unverified:${unverified.status} badId:${badId.status} missing:${missingUser.status} evilRedirect:${evil.status} scheme:${scheme.status} noBody:${noBody.status} valid:${valid.status}`,
      preconditions: 'OTP-verified Admin session (normal flow, mock mail sink). One well-formed request targets a synthetic .test account purely to observe the end-to-end response; no e-mail results from it',
      response: { unauthenticated: unauth.status, observedValidRequestStatus: valid.status, signedInWithoutOtp: unverified.status, nonNumericId: badId, nonexistentUser: missingUser, redirectToOtherPath: evil, redirectToNonHttp: scheme, missingRedirect: noBody, validRequest: valid, auditRowsCreated: auditAfter - auditBefore },
      checks: ['unauthenticated -> 401; authenticated but OTP-unverified -> 403 (OTP gate applies to the reset endpoint)', 'invalid id / unknown user / bad redirect target are refused before any e-mail is requested'],
      observations: `A well-formed request for a @campuscore.test account returned ${valid.status}: the test project's Auth refuses the reserved domain (HTTP 400); since FIX-07 the endpoint answers 400 (it was 500, see TC-11-ADM-X3). The happy path stays an environment gap (TC-11-ADM-X2 BLOCKED).`,
    });
    expect(unauth.status).toBe(401); expect(unverified.status).toBe(403);
    expect(badId.status).toBe(400); expect(missingUser.status).toBe(404);
    expect(evil.status).toBe(400); expect(scheme.status).toBe(400); expect(noBody.status).toBe(400);
    expect(auditAfter - auditBefore, 'refused/failed requests must not be audited as sent').toBe(valid.status === 200 ? 1 : 0);
  } finally { await ctx.signOut(token).catch(() => {}); }
});
