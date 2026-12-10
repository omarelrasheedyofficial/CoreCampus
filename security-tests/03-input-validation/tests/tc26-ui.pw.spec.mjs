// TC-26 browser checks (Playwright Test): real portal frontends (Vite, test-only env) + real backends + the isolated test project.
// A harmless marker (<img onerror=window.__g03_xss=1> / <script>window.__g03_xss=1</script>) is injected through the login form, the URL
// (query, fragment, path), the reset-password page and, after login, through data stored via the API. Pass = the marker is inert text:
// no dialog, window.__g03_xss never set, no <img src="x"> / [onerror] element, no inline script carrying the marker.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startBackend, startFrontend, stopAll, loadVerifiedTestConfig, PORTAL_CODES } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { startMailSink } from '../../shared/helpers/mail-sink.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { uiLogin, sessionsIn, expectOtpScreen, sendCodeInUi, typeCode, clickVerify } from '../../shared/helpers/otp-ui.mjs';
import { ctxInit, makeFixture, dropFixture, dropSyntheticUsers, MARKER, rid, futureIso } from '../lib/g03.mjs';

const S = buildScenarios();
const SHORT = '<img src=x onerror=window.__g03_xss=1>';
const cfg = loadVerifiedTestConfig(); const ctx = testContext();
const SHOTS = path.resolve(import.meta.dirname, '../evidence/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const ROLE = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };
const allowedHosts = new Set(['127.0.0.1', cfg.apiHost]);
const be = {}; const fe = {}; let sink; let env; let fx; let tag;
const violations = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(240000);

test.beforeAll(async () => {
  test.setTimeout(360000);
  env = ctxInit(); tag = rid(); fx = await makeFixture(env.pool, tag);
  sink = await startMailSink();
  await Promise.all(PORTAL_CODES.map(async (P) => {
    be[P] = await startBackend(P, { cfg, label: 'g03-ui', mailSinkUrl: P === 'ADM' ? sink.url : undefined });
    fe[P] = await startFrontend(P, be[P].port, { cfg });
  }));
});
test.afterAll(async () => {
  await stopAll([...Object.values(fe), ...Object.values(be)]); await sink?.stop();
  await env.pool.query("delete from semesters where name like '<img%'").catch(() => {});
  await dropSyntheticUsers(env.pool, env.cfg);
  if (fx) await dropFixture(env.pool, fx, env.cfg);
  await env.pool?.end();
});

async function guardedContext(browser) {
  const context = await browser.newContext();
  await context.addInitScript(() => { window.__g03_dialogs = 0; window.addEventListener('error', () => {}); });
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (!allowedHosts.has(u.hostname)) { violations.push(u.hostname); return route.abort(); }
    return route.continue();
  });
  return context;
}
/** Browser-side inertness probe. */
const probe = (page) => page.evaluate(() => ({
  flag: window.__g03_xss ?? null,
  injectedImages: document.querySelectorAll('img[src="x"]').length,
  onerrorAttributes: document.querySelectorAll('[onerror]').length,
  markerScripts: [...document.scripts].filter((s) => (s.textContent || '').includes('__g03_xss')).length,
  bodyText: document.body.innerText.slice(0, 4000),
}));
const transient = { reloads: 0, dbRetries: 0, postRetries: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Prerequisite DB read with a bounded wait when the shared session pooler (limit 15) is momentarily full (environment limit, counted). */
async function dbq(sql, args) {
  for (let i = 0; i < 8; i++) { try { return await env.pool.query(sql, args); } catch (e) { if (!/EMAXCONNSESSION|max clients/.test(String(e.message)) || i === 7) throw e; transient.dbRetries++; await sleep(6000); } }
}
/** Prerequisite data creation through the real API; retried only on a 5xx or on a 401 for a token the page has just issued (transient session-validation hiccup of the shared test project) (environment pooler/Supabase hiccup, counted); the 4xx/2xx outcome is never altered. */
async function post(url, H, body) {
  let r;
  for (let i = 0; i < 4; i++) { r = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify(body) }); if (r.status < 500 && r.status !== 401) return r; transient.postRetries++; await sleep(6000); }
  return r;
}
/** goto + settle; one reload when the page shows the generic 500 text (transient environment error observed once; counted in the evidence). */
async function open(page, url) {
  for (let i = 0; i < 2; i++) { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1200); if (!(await page.locator('body').innerText()).includes('An unexpected error occurred')) return; transient.reloads++; }
}
const dialogs = (page) => { const seen = []; page.on('dialog', async (d) => { seen.push(d.type()); await d.dismiss(); }); return seen; };
const assertInert = (p, dlg, label) => {
  expect(p.flag, `${label}: window.__g03_xss`).toBeNull(); expect(p.injectedImages, `${label}: injected <img src=x>`).toBe(0);
  expect(p.onerrorAttributes, `${label}: [onerror] elements`).toBe(0); expect(p.markerScripts, `${label}: marker inline scripts`).toBe(0); expect(dlg, `${label}: dialogs`).toEqual([]);
};
const summary = (p) => ({ flag: p.flag, injectedImages: p.injectedImages, onerrorAttributes: p.onerrorAttributes, markerScripts: p.markerScripts, markerShownAsText: /onerror=window\.__g03_xss/.test(p.bodyText) });

for (const code of PORTAL_CODES) {
  const name = S[`TC-26-${code}-UI-01`].portal;

  test(`TC-26-${code}-UI-01 ${S[`TC-26-${code}-UI-01`].title}`, async ({ browser }) => {
    const context = await guardedContext(browser); const page = await context.newPage(); const dlg = dialogs(page); const steps = [];
    try {
      // 1. login form: marker as e-mail (type switched to text so the browser's own e-mail check does not hide the server/Auth path) and as password
      await page.goto(`${fe[code].url}/login`);
      const emailInput = page.locator('form input').first(); await emailInput.evaluate((el) => el.setAttribute('type', 'text'));
      await emailInput.fill(`${SHORT}@campuscore.test`);
      await page.locator('input[type=password]').fill(MARKER);
      const tokenResp = page.waitForResponse((r) => r.url().includes('/auth/v1/token'), { timeout: 30000 }).catch(() => null);
      await page.locator('button[type=submit]').click();
      const tr = await tokenResp; await page.waitForTimeout(1500);
      let p = await probe(page); assertInert(p, dlg, 'login form');
      steps.push({ step: 'login form with marker e-mail and password', authStatus: tr?.status() ?? null, ...summary(p) });
      await page.screenshot({ path: path.join(SHOTS, `TC-26-${code}-UI-01-login-error.png`) });
      // 2. URL channels: query + fragment on the login route
      await page.goto(`${fe[code].url}/login?next=${encodeURIComponent(MARKER)}&error=${encodeURIComponent(MARKER)}#error_description=${encodeURIComponent(MARKER)}&access_token=${encodeURIComponent(MARKER)}`);
      await page.waitForTimeout(1500); p = await probe(page); assertInert(p, dlg, 'login URL query/fragment');
      steps.push({ step: 'marker in login URL query and fragment', ...summary(p) });
      // 3. unknown path
      await page.goto(`${fe[code].url}/${encodeURIComponent(MARKER)}`);
      await page.waitForTimeout(1500); p = await probe(page); assertInert(p, dlg, 'unknown path');
      steps.push({ step: 'marker as an unknown URL path', ...summary(p) });
      await page.screenshot({ path: path.join(SHOTS, `TC-26-${code}-UI-01-unknown-path.png`) });
    } finally { await context.close(); }
    recordEvidence(`TC-26-${code}-UI-01`, {
      evidence_class: 'browser (Playwright) against local frontend + backend + test project', http_status: 'n/a (UI)', preconditions: `${name} frontend (Vite dev server with test-only env) and backend; unauthenticated browser; marker never sent anywhere except the test project's Auth endpoint`,
      request: { channels: ['login e-mail field', 'login password field', 'URL query', 'URL fragment', 'unknown path'] }, response: steps,
      checks: ['no dialog opened', 'window.__g03_xss never set', 'no <img src="x">, [onerror] element or marker inline script in the DOM', 'the login error message is application text (Supabase message translated), not the submitted value'],
      observations: 'Screenshots contain the login form (password masked) and the 404 page; no credentials, tokens or OTP codes are shown.',
    });
    expect(violations.filter((v) => !allowedHosts.has(v))).toEqual([]);
  });

  test(`TC-26-${code}-UI-03 ${S[`TC-26-${code}-UI-03`].title}`, async ({ browser }) => {
    const context = await guardedContext(browser); const page = await context.newPage(); const dlg = dialogs(page); const steps = [];
    try {
      await page.goto(`${fe[code].url}/reset-password#error_description=${encodeURIComponent(MARKER)}&error=access_denied&error_code=otp_expired`);
      await page.waitForTimeout(2000); let p = await probe(page); assertInert(p, dlg, 'reset fragment');
      steps.push({ step: 'error_description in the URL fragment', markerInText: /__g03_xss/.test(p.bodyText), ...summary(p) });
      expect(/__g03_xss/.test(p.bodyText), 'fragment value must not be rendered').toBe(false);
      await page.screenshot({ path: path.join(SHOTS, `TC-26-${code}-UI-03-fragment.png`) });
      await page.goto(`${fe[code].url}/reset-password?token_hash=${encodeURIComponent(MARKER)}&type=recovery`);
      await page.waitForTimeout(2000);
      const confirm = page.getByRole('button', { name: /continue|confirm|reset|set a new|choose/i }).first();
      if (await confirm.isVisible().catch(() => false)) { await confirm.click(); await page.waitForTimeout(2500); }
      p = await probe(page); assertInert(p, dlg, 'reset query');
      steps.push({ step: 'token_hash/type in the URL query (confirm button clicked when shown)', markerInText: /__g03_xss/.test(p.bodyText), ...summary(p) });
      expect(/__g03_xss/.test(p.bodyText), 'query value must not be rendered').toBe(false);
    } finally { await context.close(); }
    recordEvidence(`TC-26-${code}-UI-03`, {
      evidence_class: 'browser (Playwright)', request: { channels: ['reset-password #error_description', 'reset-password ?token_hash&type'] }, response: steps,
      checks: ['the page treats the fragment/query values as flags or tokens only; the marker text never appears in the page', 'no dialog, no flag, no injected element'],
      observations: 'source: ResetPasswordPage.jsx reads error_description only as a boolean and token_hash only as an argument to supabase.auth.verifyOtp(); the real recovery-e-mail flow stays BLOCKED (no real reset e-mail).',
    });
  });
}

test('TC-26-STU-UI-02 ' + S['TC-26-STU-UI-02'].title, async ({ browser }) => {
  const sec = fx.c1;
  const aid = (await env.pool.query("insert into assignments (course_id, lecture_section_id, created_by, title, instructions, assignment_type, due_at) values ($1,$2,$3,$4,$5,'lecture', now() + interval '7 days') returning assignment_id", [sec.courseId, sec.ls, fx.staff.lec, MARKER.slice(0, 190), MARKER])).rows[0].assignment_id;
  await env.pool.query('insert into announcements (course_id, lecture_section_id, posted_by, title, message) values ($1,$2,$3,$4,$5)', [sec.courseId, sec.ls, fx.staff.lec, MARKER.slice(0, 190), MARKER]);
  const context = await guardedContext(browser); const page = await context.newPage(); const dlg = dialogs(page); const steps = [];
  try {
    expect(await uiLogin(page, fe.STU.url, ctx.account('STUDENT').email, ctx.sharedPassword)).toBe(200);
    for (const [label, url] of [['announcements', '/announcements'], ['assignments', '/assignments'], ['course', `/courses/${sec.courseId}`], ['course announcements', `/courses/${sec.courseId}/announcements`], ['course assignments', `/courses/${sec.courseId}/assignments`]]) {
      await open(page, `${fe.STU.url}${url}`);
      const p = await probe(page); assertInert(p, dlg, label); steps.push({ page: url, ...summary(p) });
      if (['announcements', 'assignments'].includes(label)) { expect(p.bodyText, `${label}: marker visible as text`).toContain('<img src=x onerror'); await page.screenshot({ path: path.join(SHOTS, `TC-26-STU-UI-02-${label}.png`) }); }
    }
  } finally { await context.close(); }
  recordEvidence('TC-26-STU-UI-02', {
    evidence_class: 'browser (Playwright)', preconditions: 'teacher-authored announcement and assignment (title, message, instructions) containing the marker were stored for the synthetic student\'s course (fixture rows; the Student portal has no write path for free text)', request: { pages: steps.map((s) => s.page) }, response: steps,
    checks: ['the marker is displayed as literal text on the announcement and assignment pages', 'no dialog, no flag, no injected <img>/[onerror]/inline script on any visited page'],
  });
});

for (const code of ['LEC', 'LAB']) test(`TC-26-${code}-UI-02 ${S[`TC-26-${code}-UI-02`].title}`, async ({ browser }) => {
  const sp = code === 'LEC' ? 'lecture-sections' : 'lab-sections'; const sec = code === 'LEC' ? fx.c1.ls : fx.c1.bs;
  const context = await guardedContext(browser); const page = await context.newPage(); const dlg = dialogs(page); const steps = [];
  try {
    expect(await uiLogin(page, fe[code].url, ctx.account(ROLE[code]).email, ctx.sharedPassword)).toBe(200);
    const token = (await sessionsIn(page))[0]?.accessToken;
    const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const ann = await post(`${be[code].url}/api/${sp}/${sec}/announcements`, H, { title: MARKER.slice(0, 190), message: MARKER });
    const asg = await post(`${be[code].url}/api/${sp}/${sec}/assignments`, H, { title: MARKER.slice(0, 190), instructions: MARKER, dueAt: futureIso(9) });
    expect([ann.status, asg.status], `bodies: ${(await ann.clone().text()).slice(0, 120)} | ${(await asg.clone().text()).slice(0, 120)}`).toEqual([201, 201]);
    for (const tab of ['announcements', 'assignments', 'gradebook', 'materials']) {
      await open(page, `${fe[code].url}/sections/${sec}/${tab}`);
      const p = await probe(page); assertInert(p, dlg, tab); steps.push({ page: `/sections/:id/${tab}`, ...summary(p) });
      if (['announcements', 'assignments'].includes(tab)) { expect(p.bodyText, `${tab}: marker visible as text`).toContain('<img src=x onerror'); await page.screenshot({ path: path.join(SHOTS, `TC-26-${code}-UI-02-${tab}.png`) }); }
    }
  } finally { await context.close(); }
  recordEvidence(`TC-26-${code}-UI-02`, {
    evidence_class: 'browser (Playwright) + API-stored data', http_status: '201 (storing the marker through the real API)', request: { stored: ['announcement title+message', 'assignment title+instructions'], pages: steps.map((s) => s.page) }, response: steps,
    observations: `environment retries so far in this file: page reloads ${transient.reloads}, DB-pool waits ${transient.dbRetries}, API 5xx replays ${transient.postRetries}`, checks: ['data containing the marker was stored through the real API (201)', 'it is shown as literal text on the announcement and assignment tabs', 'no dialog, no flag, no injected element or inline script on any visited tab'],
  });
});

test('TC-26-ADM-UI-02 ' + S['TC-26-ADM-UI-02'].title, async ({ browser }) => {
  const context = await guardedContext(browser); const page = await context.newPage(); const dlg = dialogs(page); const steps = [];
  const admin = ctx.account('ADMIN');
  try {
    expect(await uiLogin(page, fe.ADM.url, admin.email, admin.password)).toBe(200);
    await expectOtpScreen(page); const code = await sendCodeInUi(page, sink, admin.email); await typeCode(page, code); await clickVerify(page);
    await expect(page.getByRole('heading', { name: 'Verify your identity' })).toBeHidden({ timeout: 30000 });
    const token = (await sessionsIn(page))[0]?.accessToken;
    const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const sem = await post(`${be.ADM.url}/api/semesters`, H, { name: SHORT, startDate: '2033-01-01', endDate: '2033-06-01' });
    const usr = await post(`${be.ADM.url}/api/users`, H, { fullName: MARKER.slice(0, 140), email: `g03-${tag.toLowerCase()}-ui@campuscore.test`, password: 'G03!Probe-Pass-42xQ', roles: ['admin'] });
    const semText = await sem.text(); const usrText = await usr.text();
    expect([sem.status, usr.status], `bodies: ${JSON.stringify(semText.slice(0, 200))} | ${JSON.stringify(usrText.slice(0, 200))}`).toEqual([201, 201]);
    for (const [label, url] of [['semesters', '/semesters'], ['users', '/users']]) {
      await page.goto(`${fe.ADM.url}${url}`); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1500);
      const p = await probe(page); assertInert(p, dlg, label); steps.push({ page: url, ...summary(p) });
      expect(p.bodyText, `${label}: marker visible as text`).toContain('<img src=x onerror'); await page.screenshot({ path: path.join(SHOTS, `TC-26-ADM-UI-02-${label}.png`) });
    }
    const u = { user_id: JSON.parse(usrText)?.user?.userId }; // id from the 201 response (no extra DB connection: the Admin backend's own pool shares the session-pooler limit)
    await page.goto(`${fe.ADM.url}/users/${u.user_id}`); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1500);
    const pd = await probe(page); assertInert(pd, dlg, 'user detail'); steps.push({ page: '/users/:id', ...summary(pd) });
  } finally { await context.close(); }
  recordEvidence('TC-26-ADM-UI-02', {
    evidence_class: 'browser (Playwright, real OTP step through the loopback sink) + API-stored data', http_status: '201 (semester, user)', observations: `environment retries so far in this file: page reloads ${transient.reloads}, DB-pool waits ${transient.dbRetries}, API 5xx replays ${transient.postRetries}`, request: { stored: ['semester name', 'user full name'], pages: steps.map((s) => s.page) }, response: steps,
    checks: ['data containing the marker was stored through the real Admin API (201)', 'semester list, user list and user detail show it as literal text', 'no dialog, no flag, no injected element or inline script'],
  });
});
