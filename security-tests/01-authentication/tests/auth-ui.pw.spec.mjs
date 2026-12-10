// Group 01 browser checks (Playwright Test): TC-10 UI, TC-17 UI, PF-08. Real portal frontends (Vite dev servers with a
// test-only env dir) + real backends, all pointed at the isolated test project. Browser traffic is egress-guarded.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startBackend, startFrontend, stopAll, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios, PORTALS } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const ctx = testContext();
const cfg = loadVerifiedTestConfig();
const SHOTS = path.resolve(import.meta.dirname, '../evidence/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const GENERIC = 'Incorrect email or password.';
const PW = ctx.sharedPassword;
const STORAGE_KEY_RE = /^sb-.*-auth-token$/;
const PAIRS = {
  ADM: [ctx.account('ADMIN').email, 'l.nabil@campuscore.test'],
  STU: [ctx.account('STUDENT').email, 'student2@campuscore.test'],
  LEC: [ctx.account('LECTURER').email, 'l.nabil@campuscore.test'],
  LAB: [ctx.account('LAB_TEACHER').email, 'n.adel@campuscore.test'],
};
const allowedHosts = new Set(['127.0.0.1', cfg.apiHost]);
const hostsSeen = new Set(); const violations = [];
const be = {}; const fe = {};
const wrongMessage = {};

test.describe.configure({ mode: 'serial' });
test.setTimeout(180000);

test.beforeAll(async () => {
  test.setTimeout(240000);
  await Promise.all(PORTAL_CODES.map(async (P) => {
    be[P] = await startBackend(P, { cfg, label: 'ui' });
    fe[P] = await startFrontend(P, be[P].port, { cfg });
  }));
});
test.afterAll(async () => { await stopAll([...Object.values(fe), ...Object.values(be)]); });

async function guardedContext(browser) {
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    hostsSeen.add(u.hostname);
    if (!allowedHosts.has(u.hostname)) { violations.push(`${u.protocol}//${u.hostname}`); return route.abort(); }
    return route.continue();
  });
  return context;
}

let lastLogin = 0;
async function uiLogin(page, base, email, password) {
  // Pace sign-ins (Supabase limits token requests per IP) and retry once after a 429.
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = 4000 - (Date.now() - lastLogin);
    if (wait > 0) await page.waitForTimeout(wait);
    lastLogin = Date.now();
    await page.goto(`${base}/login`);
    const tokenResp = page.waitForResponse((r) => r.url().includes('/auth/v1/token'));
    await page.locator('input[type=email]').fill(email);
    await page.locator('input[type=password]').fill(password);
    await page.locator('button[type=submit]').click();
    const status = (await tokenResp).status();
    if (status !== 429) return status;
    await page.waitForTimeout(65000);
  }
  return 429;
}

const sessions = (page) => page.evaluate((re) => Object.entries(localStorage).filter(([k]) => new RegExp(re).test(k)).map(([k, v]) => {
  const s = JSON.parse(v); return { key: k, userId: s.user?.id, email: s.user?.email, accessToken: s.access_token };
}), STORAGE_KEY_RE.source);

const svcH = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const adminPut = (authId, body) => fetch(`${ctx.api}/auth/v1/admin/users/${authId}`, { method: 'PUT', headers: svcH, body: JSON.stringify(body) });
async function authIdOf(email) {
  const pool = ctx.pool();
  try { return (await pool.query('select auth_user_id from users where lower(email)=lower($1)', [email])).rows[0].auth_user_id; } finally { await pool.end(); }
}
const shot = (page, id) => page.screenshot({ path: path.join(SHOTS, `${id}.png`) });
const D = (id) => `${id} ${S[id].title}`;

for (const P of PORTAL_CODES) {
  test.describe(`${P} ${PORTALS[P].name} portal UI`, () => {
    test(D(`TC-10-${P}-UI-01`), async ({ browser }) => {
      const context = await guardedContext(browser); const page = await context.newPage();
      try {
        const status = await uiLogin(page, fe[P].url, PAIRS[P][0], `${PW}-WRONG`);
        await expect(page.getByText(GENERIC)).toBeVisible();
        const stored = await sessions(page);
        wrongMessage[P] = await page.getByText(GENERIC).first().innerText();
        await shot(page, `TC-10-${P}-UI-01`);
        recordEvidence(`TC-10-${P}-UI-01`, {
          http_status: status, request: { action: 'submit sign-in form', email: PAIRS[P][0], password: '(wrong, synthetic)' },
          response: { authTokenEndpointStatus: status, visibleMessage: wrongMessage[P], storedSessions: stored.length }, checks: ['Auth returned 400', `UI shows "${GENERIC}"`, 'no session stored'],
          preconditions: `Control TC-10-${P}-UI-C1 shows the same form signs in with the correct password.`,
        });
        expect(status).toBe(400);
        expect(stored).toHaveLength(0);
      } finally { await context.close(); }
    });

    test(D(`TC-10-${P}-UI-02`), async ({ browser }) => {
      const context = await guardedContext(browser); const page = await context.newPage();
      try {
        const unknown = `nobody.${P.toLowerCase()}.ui.synthetic@campuscore.test`;
        const status = await uiLogin(page, fe[P].url, unknown, `${PW}-WRONG`);
        await expect(page.getByText(GENERIC)).toBeVisible();
        const msg = await page.getByText(GENERIC).first().innerText();
        await shot(page, `TC-10-${P}-UI-02`);
        recordEvidence(`TC-10-${P}-UI-02`, {
          http_status: status, request: { action: 'submit sign-in form', email: unknown, password: '(synthetic)' },
          response: { authTokenEndpointStatus: status, visibleMessage: msg, identicalToExistingAccountMessage: msg === wrongMessage[P] }, checks: ['same HTTP status and visible message as existing-account failure'],
        });
        expect(status).toBe(400);
        expect(msg).toBe(wrongMessage[P] ?? GENERIC);
      } finally { await context.close(); }
    });

    test(D(`TC-10-${P}-UI-C1`), async ({ browser }) => {
      const context = await guardedContext(browser); const page = await context.newPage();
      let token;
      try {
        const status = await uiLogin(page, fe[P].url, PAIRS[P][0], PW);
        await expect.poll(async () => (await sessions(page)).length, { timeout: 15000 }).toBe(1);
        const [s] = await sessions(page); token = s.accessToken;
        await page.waitForTimeout(2500); // let the app call its backend (/api/auth/me) so the downstream outcome is visible
        const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 220);
        await shot(page, `TC-10-${P}-UI-C1`);
        recordEvidence(`TC-10-${P}-UI-C1`, {
          http_status: status, request: { action: 'submit sign-in form', email: PAIRS[P][0], password: '(correct, synthetic)' },
          response: { authTokenEndpointStatus: status, sessionStored: true, storedEmail: s.email, pageTextAfterLogin: bodyText },
          checks: ['Auth returned 200', 'portal stored a Supabase session for the synthetic user'],
          observations: 'Credentials are accepted by the real login form. What the app shows afterwards depends on /api/auth/me, which is 503 until check_session_activity exists (see pageTextAfterLogin).',
        });
        expect(status).toBe(200);
        expect(s.email).toBe(PAIRS[P][0]);
      } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
    });

    // Admin: blocked by the email-OTP gate (static BLOCKED record in blocked.test.mjs); the other portals run live.
    (P === 'ADM' ? () => {} : test)(D(`TC-09-${P}-04`), async ({ browser }) => {
      const context = await guardedContext(browser); const page = await context.newPage();
      const passwordCalls = []; let token;
      page.on('request', (r) => { if (r.url().includes('/api/auth/password')) passwordCalls.push(r.method()); });
      try {
        expect(await uiLogin(page, fe[P].url, PAIRS[P][0], PW)).toBe(200);
        await expect.poll(async () => (await sessions(page)).length, { timeout: 15000 }).toBe(1);
        token = (await sessions(page))[0].accessToken;
        await page.goto(`${fe[P].url}/profile`);
        const form = page.locator('form.password-form');
        await expect(form).toBeVisible({ timeout: 20000 });
        const fields = form.locator('input[type=password]');
        const submit = form.locator('button[type=submit]');
        await expect(form.getByText(/a digit and a symbol/)).toBeVisible(); // hint text names the symbol requirement
        const outcomes = [];
        for (const [name, weak, expected] of [
          ['too short', 'Abcde1x', /10.72 characters/],
          ['no upper-case', 'abcdefgh12', /upper-case letter, a lower-case letter, a digit and a symbol/],
          ['no digit', 'Abcdefghij', /upper-case letter, a lower-case letter, a digit and a symbol/],
          ['no symbol (FIX-01)', 'Abcdefgh12', /a digit and a symbol/],
        ]) {
          await fields.nth(0).fill(PW); await fields.nth(1).fill(weak); await fields.nth(2).fill(weak);
          await submit.click();
          const alert = form.locator('.alert, [role=alert]').first();
          await expect(page.getByText(expected).first()).toBeVisible();
          outcomes.push({ case: name, message: (await page.getByText(expected).first().innerText()).trim() });
        }
        await shot(page, `TC-09-${P}-04`);
        recordEvidence(`TC-09-${P}-04`, {
          http_status: 'n/a (client-side)', request: { action: 'open /profile, submit the change-password form with weak new passwords (correct current password)' },
          response: { outcomes, backendPasswordRequests: passwordCalls.length },
          checks: ['weak password shows the policy message in the UI', 'no request reached POST /api/auth/password (rejected before submission)'],
          observations: 'The form text and passwordProblem() do not mention a symbol, which production Auth now requires; that mismatch is exercised at API level in TC-09-*-03.',
        });
        expect(passwordCalls).toHaveLength(0);
      } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
    });

    test(D(`TC-11-${P}-UI-01`), async ({ browser }) => {
      const context = await guardedContext(browser); const page = await context.newPage();
      const authId = await authIdOf(PAIRS[P][0]);
      const recoveryCalls = []; page.on('request', (r) => { if (r.url().includes('/api/auth/password')) recoveryCalls.push(r.method()); });
      try {
        const gl = await (await fetch(`${ctx.api}/auth/v1/admin/generate_link`, { method: 'POST', headers: svcH, body: JSON.stringify({ type: 'recovery', email: PAIRS[P][0] }) })).json();
        await page.goto(`${fe[P].url}/reset-password?token_hash=${gl.hashed_token}&type=recovery`);
        await page.getByRole('button', { name: 'Continue' }).click();
        const form = page.locator('form.password-form');
        await expect(form).toBeVisible({ timeout: 20000 });
        const fields = form.locator('input[type=password]');
        await expect(fields).toHaveCount(2); // no "current password" field in the recovery flow
        // 1) meets the portal policy but has no symbol: refused (Auth rule) with a visible message
        await fields.nth(0).fill('Abcdefgh12'); await fields.nth(1).fill('Abcdefgh12');
        await form.locator('button[type=submit]').click();
        const alert = page.locator('.alert, [role=alert]').first();
        await expect(alert).toContainText(/symbol/i, { timeout: 20000 });
        const noSymbolMessage = (await alert.innerText()).trim().slice(0, 200);
        expect(noSymbolMessage).not.toMatch(/abcdefghijklmnopqrstuvwxyz/);
        const callsAfterNoSymbol = recoveryCalls.length; // FIX-01: stopped in the browser, no call to the backend
        await shot(page, `TC-11-${P}-UI-01-nosymbol`);
        // 2) strong password: saved, redirected to login with a notice
        const strong = 'Recover!Passw0rd#66';
        await fields.nth(0).fill(strong); await fields.nth(1).fill(strong);
        await form.locator('button[type=submit]').click();
        await page.waitForURL(/\/login/, { timeout: 30000 });
        const noticeLoc = page.getByText('Your password was changed. Sign in with your new password.').first();
        await expect(noticeLoc).toBeVisible({ timeout: 10000 });
        const notice = true;
        await shot(page, `TC-11-${P}-UI-01`);
        const newWorks = (await ctx.signIn(PAIRS[P][0], strong)).status === 200;
        const oldDead = (await ctx.signIn(PAIRS[P][0], PW)).status === 400;
        recordEvidence(`TC-11-${P}-UI-01`, {
          http_status: 'n/a (browser flow)', request: { action: 'open recovery link in the portal, click Continue, submit a no-symbol password, then a strong one' },
          response: { currentPasswordFieldShown: false, noSymbolAttemptMessage: noSymbolMessage, noSymbolAttemptReachedBackend: callsAfterNoSymbol > 0, redirectedToLogin: true, successNoticeShown: notice, newPasswordSignsIn: newWorks, oldPasswordRejected: oldDead },
          checks: ['link accepted and form shown without a current-password field', 'no-symbol password is refused in the browser with the portal message naming the symbol requirement (no backend call)', 'strong password saved and user sent to /login', 'new password works, old does not'],
          environment_note: 'Supabase Auth: Require current password when updating = ON (test project).',
        });
        expect(callsAfterNoSymbol).toBe(0);
        expect(notice).toBe(true); expect(newWorks).toBe(true); expect(oldDead).toBe(true);
      } finally { await adminPut(authId, { password: PW, app_metadata: { must_change_password: false } }); await context.close(); }
    });

    (P === 'ADM' ? () => {} : test)(D(`TC-11-${P}-UI-02`), async ({ browser }) => {
      const context = await guardedContext(browser); const page = await context.newPage();
      const authId = await authIdOf(PAIRS[P][0]);
      const temp = 'Temp!Passw0rd#78'; const next = 'First!Login#Passw0rd8';
      try {
        await adminPut(authId, { password: temp, app_metadata: { must_change_password: true } });
        expect(await uiLogin(page, fe[P].url, PAIRS[P][0], temp)).toBe(200);
        const form = page.locator('form.password-form');
        await expect(form).toBeVisible({ timeout: 25000 });
        await shot(page, `TC-11-${P}-UI-02-required`);
        const fields = form.locator('input[type=password]');
        await expect(fields).toHaveCount(3);
        await fields.nth(0).fill(temp); await fields.nth(1).fill('Abcdefgh12'); await fields.nth(2).fill('Abcdefgh12');
        await form.locator('button[type=submit]').click();
        await expect(page.getByText(/a digit and a symbol/).first()).toBeVisible(); // FIX-01 on the first-login form
        await fields.nth(0).fill(temp); await fields.nth(1).fill(next); await fields.nth(2).fill(next);
        await form.locator('button[type=submit]').click();
        await expect(form).toBeHidden({ timeout: 40000 }); // portal opens once the flag is cleared
        await page.waitForTimeout(1500);
        await shot(page, `TC-11-${P}-UI-02`);
        const tok = (await ctx.signIn(PAIRS[P][0], next));
        const claim = ctx.decode(tok.body.access_token).app_metadata?.must_change_password;
        recordEvidence(`TC-11-${P}-UI-02`, {
          http_status: 'n/a (browser flow)', request: { action: 'sign in with temporary password on a flagged account, complete the mandatory change form' },
          response: { changeFormShownAfterLogin: true, formGoneAfterChange: true, newPasswordSignsIn: tok.status === 200, mustChangePasswordClaimAfter: claim, urlAfter: new URL(page.url()).pathname },
          checks: ['flagged login lands on the mandatory change form (3 fields)', 'change with temporary password succeeds', 'portal opens, flag cleared'],
          environment_note: 'Supabase Auth: Require current password when updating = ON (test project).',
        });
        expect(tok.status).toBe(200); expect(claim).toBe(false);
      } finally { await adminPut(authId, { password: PW, app_metadata: { must_change_password: false } }); await context.close(); }
    });

    test(D(`TC-17-${P}-UI-01`), async ({ browser }) => {
      const cA = await guardedContext(browser); const cB = await guardedContext(browser); const cC = await guardedContext(browser);
      const pA = await cA.newPage(); const pB = await cB.newPage(); const pC = await cC.newPage();
      const tokens = [];
      try {
        expect(await uiLogin(pA, fe[P].url, PAIRS[P][0], PW)).toBe(200);
        expect(await uiLogin(pB, fe[P].url, PAIRS[P][1], PW)).toBe(200);
        await expect.poll(async () => (await sessions(pA)).length, { timeout: 15000 }).toBe(1);
        await expect.poll(async () => (await sessions(pB)).length, { timeout: 15000 }).toBe(1);
        const [a] = await sessions(pA); const [b] = await sessions(pB); tokens.push(a.accessToken, b.accessToken);
        await pC.goto(`${fe[P].url}/`);
        await pC.waitForURL(/\/login/, { timeout: 15000 });
        const c = await sessions(pC);
        const aBefore = (await ctx.getUser(a.accessToken)).status;
        await ctx.signOut(a.accessToken); // end A's session server-side
        const bAfter = (await ctx.getUser(b.accessToken)).status;
        await shot(pC, `TC-17-${P}-UI-01`);
        recordEvidence(`TC-17-${P}-UI-01`, {
          http_status: `A:${aBefore} B-after-A-logout:${bAfter}`,
          request: { action: 'three isolated browser contexts: A signs in as identity 1, B as identity 2, C never signs in', identities: PAIRS[P] },
          response: { contextAEmail: a.email, contextBEmail: b.email, distinctUsers: a.userId !== b.userId, freshContextSessions: c.length, freshContextRedirectedToLogin: /\/login/.test(pC.url()), bStillValidAfterAEnded: bAfter === 200 },
          checks: ['each context holds only its own identity', 'a fresh context has no session and is sent to /login', 'ending A does not end B'],
          observations: 'No documented policy prohibits simultaneous sessions (portal text only describes a 60-minute away timeout and sign-out of other devices after a password change); independence is the asserted behaviour.',
        });
        expect(a.email).toBe(PAIRS[P][0]); expect(b.email).toBe(PAIRS[P][1]); expect(a.userId).not.toBe(b.userId);
        expect(c).toHaveLength(0);
        expect(bAfter).toBe(200);
      } finally {
        for (const t of tokens) await ctx.signOut(t).catch(() => {});
        await cA.close(); await cB.close(); await cC.close();
      }
    });
  });
}

test(D('TC-17-ALL-UI-02'), async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage(); let token;
  try {
    expect(await uiLogin(page, fe.STU.url, PAIRS.STU[0], PW)).toBe(200);
    await expect.poll(async () => (await sessions(page)).length, { timeout: 15000 }).toBe(1);
    token = (await sessions(page))[0].accessToken;
    const results = {};
    for (const P of ['LEC', 'LAB', 'ADM']) {
      await page.goto(`${fe[P].url}/`);
      await page.waitForURL(/\/login/, { timeout: 15000 });
      results[P] = { sessionsVisible: (await sessions(page)).length, redirectedToLogin: /\/login/.test(page.url()) };
    }
    recordEvidence('TC-17-ALL-UI-02', { request: { action: 'sign in at the Student portal origin, then visit Lecturer, Lab Teacher and Admin portal origins in the same browser context' }, response: results, checks: ['no session visible at other portal origins', 'each redirects to its own /login'] });
    for (const r of Object.values(results)) { expect(r.sessionsVisible).toBe(0); expect(r.redirectedToLogin).toBe(true); }
  } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
});

test(`PF-08 ${S['PF-08'].title}`, async () => {
  recordEvidence('PF-08', {
    request: { action: 'observed every host requested by the four portal frontends across all UI tests' },
    response: { hostsRequested: [...hostsSeen], blockedByGuard: violations, testProjectHostContacted: hostsSeen.has(cfg.apiHost) },
    checks: ['only loopback and the test project host were requested', 'zero requests blocked by the browser egress guard', 'test project host was contacted (frontends really target it)'],
  });
  expect(violations).toEqual([]);
  expect([...hostsSeen].every((h) => allowedHosts.has(h))).toBe(true);
  expect(hostsSeen.has(cfg.apiHost)).toBe(true);
});
