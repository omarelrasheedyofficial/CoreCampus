// Group 02 browser checks (Playwright): the real Admin frontend (Vite dev server, test-only env) + real backend + loopback mail sink.
// Screenshots are taken only while no code is typed into the form (or after the screen is gone).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startBackend, startFrontend, stopAll, loadVerifiedTestConfig } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { startMailSink } from '../../shared/helpers/mail-sink.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { uiLogin, sessionsIn, expectOtpScreen, otpScreen, sendCodeInUi, typeCode, clearCode, clickVerify } from '../../shared/helpers/otp-ui.mjs';
import { wrongOf } from '../../shared/helpers/admin-otp.mjs';
import { buildScenarios } from '../../shared/config/group02-scenarios.mjs';

const S = buildScenarios();
const D = (id) => `${id} ${S[id].title}`;
const ctx = testContext(); const cfg = loadVerifiedTestConfig();
const SHOTS = path.resolve(import.meta.dirname, '../evidence/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (page, id) => page.screenshot({ path: path.join(SHOTS, `${id}.png`) });
const ADMIN = ctx.account('ADMIN');
const allowedHosts = new Set(['127.0.0.1', cfg.apiHost]);
const violations = [];
let sink; let be; let fe; let pool;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180000);
test.beforeAll(async () => {
  test.setTimeout(240000);
  sink = await startMailSink(); pool = ctx.pool();
  be = await startBackend('ADM', { cfg, label: 'g02-ui', mailSinkUrl: sink.url });
  fe = await startFrontend('ADM', be.port, { cfg });
});
test.afterAll(async () => {
  await pool?.query("delete from login_email_otp where auth_user_id in (select auth_user_id from users where lower(email)=lower($1))", [ADMIN.email]).catch(() => {});
  await pool?.end(); await stopAll([fe, be]); await sink?.stop();
});

async function guardedContext(browser) {
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (!allowedHosts.has(u.hostname)) { violations.push(`${u.protocol}//${u.hostname}`); return route.abort(); }
    return route.continue();
  });
  return context;
}

test(D('TC-19-ADM-UI-01'), async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage();
  const gatedCalls = []; let token;
  page.on('response', (r) => { if (/\/api\/(users|semesters|courses|dashboard)/.test(r.url())) gatedCalls.push(r.status()); });
  try {
    expect(await uiLogin(page, fe.url, ADMIN.email, ctx.sharedPassword)).toBe(200);
    await expectOtpScreen(page);
    token = (await sessionsIn(page))[0]?.accessToken;
    await shot(page, 'TC-19-ADM-UI-01-otp-screen');
    const code = await sendCodeInUi(page, sink, ADMIN.email);
    await expect(page.getByText('Check your registered email for the code.')).toBeVisible();
    await typeCode(page, wrongOf(code));
    await clickVerify(page);
    const errorShown = await page.getByText('Incorrect or expired verification code.').waitFor({ timeout: 15000 }).then(() => true, () => false);
    const stillOtp = await otpScreen(page).isVisible();
    await clearCode(page);
    await shot(page, 'TC-19-ADM-UI-01-wrong-code');
    await typeCode(page, code);
    await clickVerify(page);
    await expect(otpScreen(page)).toBeHidden({ timeout: 30000 });
    await page.waitForTimeout(1500);
    const path2 = new URL(page.url()).pathname;
    await shot(page, 'TC-19-ADM-UI-01-portal-open');
    recordEvidence('TC-19-ADM-UI-01', {
      http_status: 'n/a (browser flow)', preconditions: 'real login form, synthetic Admin, mock mail sink; the code was read from memory and typed into the form (never captured in screenshots)',
      request: { action: 'sign in, send code, submit a wrong six-digit code, then the delivered code' },
      response: { otpScreenShownAfterLogin: true, wrongCodeErrorShown: errorShown, stillOnOtpScreenAfterWrong: stillOtp, gatedApiCallsBeforeVerification: gatedCalls.filter((s) => s === 403).length, portalOpenedAfterCorrect: true, urlPathAfter: path2, browserEgressViolations: violations.length },
      checks: ['after password login the user is held on the OTP screen (no portal pages)', 'wrong code -> "Incorrect or expired verification code." and the screen stays', 'correct code -> OTP screen disappears and the portal opens', 'no request left the allowlist (browser egress guard)'],
    });
    expect(errorShown).toBe(true); expect(stillOtp).toBe(true); expect(path2).not.toBe('/login'); expect(violations).toHaveLength(0);
  } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
});

test(D('TC-23-ADM-UI-01'), async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage(); let token;
  try {
    expect(await uiLogin(page, fe.url, ADMIN.email, ctx.sharedPassword)).toBe(200);
    await expectOtpScreen(page);
    token = (await sessionsIn(page))[0]?.accessToken;
    const before = sink.count(ADMIN.email);
    await sendCodeInUi(page, sink, ADMIN.email);
    const verifyDisabled = await page.getByRole('button', { name: /verify and continue/i }).isDisabled(); // fewer than 6 digits
    await page.getByRole('button', { name: /resend verification code/i }).click();
    const refusal = await page.getByText('Code already sent, session verified or limit reached.').waitFor({ timeout: 15000 }).then(() => true, () => false);
    const emails = sink.count(ADMIN.email) - before;
    await shot(page, 'TC-23-ADM-UI-01');
    recordEvidence('TC-23-ADM-UI-01', {
      http_status: 'n/a (browser flow)', preconditions: 'fresh login; code sent once from the form; immediate resend from the same screen',
      response: { verifyButtonDisabledWithoutSixDigits: verifyDisabled, resendRefusalShown: refusal, emailsDelivered: emails, stillOnOtpScreen: await otpScreen(page).isVisible() },
      checks: ['the form shows the backend refusal for an immediate resend', 'only one e-mail was sent', 'the screen stays and nothing is verified'],
    });
    expect(verifyDisabled).toBe(true); expect(refusal).toBe(true); expect(emails).toBe(1); await expect(otpScreen(page)).toBeVisible();
  } finally { if (token) await ctx.signOut(token).catch(() => {}); await context.close(); }
});
