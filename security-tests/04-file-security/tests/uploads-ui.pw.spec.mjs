// Group 04 browser checks (Playwright Test): the real portal frontends (Vite, test-only env) + real backends + the isolated test project.
// Lecturer and Lab Teacher upload course materials through the upload form; the Student submits through the assignment card.
// The frontends run a client-side check (type + name + 10 MB); it is recorded as a UX control only. The same hostile inputs are proven
// against the backend in the API tests (uploads.test.mjs) and, for the fake PDF, again here: it passes the client check and the server rejects it.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startBackend, startFrontend, stopAll, loadVerifiedTestConfig } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group04-scenarios.mjs';
import { uiLogin } from '../../shared/helpers/otp-ui.mjs';
import { ctxInit, makeFixture, dropFixture, addAssignment, makePdf, matState, subState, storageTree, LIMIT, rid, sha } from '../lib/g04.mjs';

const S = buildScenarios();
const cfg = loadVerifiedTestConfig(); const ctx = testContext();
const SHOTS = path.resolve(import.meta.dirname, '../evidence/screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const allowedHosts = new Set(['127.0.0.1', cfg.apiHost]);
const violations = [];
const PORTALS = { LEC: { acct: 'LECTURER', kind: 'lecture' }, LAB: { acct: 'LAB_TEACHER', kind: 'lab' }, STU: { acct: 'STUDENT' } };
const be = {}; const fe = {}; let env; let fx;

test.describe.configure({ mode: 'serial' });
test.setTimeout(240000);

test.beforeAll(async () => {
  test.setTimeout(360000);
  env = ctxInit(); fx = await makeFixture(env.pool);
  await Promise.all(Object.keys(PORTALS).map(async (P) => { be[P] = await startBackend(P, { cfg, label: 'g04-ui' }); fe[P] = await startFrontend(P, be[P].port, { cfg }); }));
});
test.afterAll(async () => {
  await stopAll([...Object.values(fe), ...Object.values(be)]);
  if (fx) await dropFixture(env.pool, fx, env.cfg);
  await env.pool?.end();
});

const newContext = async (browser) => {
  const context = await browser.newContext();
  await context.route('**/*', (route) => { const u = new URL(route.request().url()); if (!allowedHosts.has(u.hostname)) { violations.push(u.hostname); return route.abort(); } return route.continue(); });
  return context;
};
const file = (name, mimeType, buffer) => ({ name, mimeType, buffer });
const isUploadReq = (code) => (r) => (code === 'STU' ? r.method() === 'PUT' && /\/api\/assignments\/\d+\/submission$/.test(r.url()) : r.method() === 'POST' && /\/api\/(lecture|lab)-sections\/\d+\/materials$/.test(r.url()));
const isUploadResp = (code) => (r) => isUploadReq(code)(r.request());

for (const code of Object.keys(PORTALS)) {
  test.describe(`${code} upload workflow`, () => {
    let context; let page; let aid; let title; let target;
    const stateNow = () => (code === 'STU' ? subState(env, aid) : matState(env, PORTALS[code].kind, target));
    const sent = []; // upload requests the browser actually sent
    test.beforeAll(async ({ browser }) => {
      context = await newContext(browser); page = await context.newPage();
      page.on('request', (r) => { if (isUploadReq(code)(r)) sent.push(r.method()); });
      page.on('dialog', (d) => d.accept()); // the Student form asks "Replace your previous submission?" on a resubmission
      expect(await uiLogin(page, fe[code].url, ctx.account(PORTALS[code].acct).email, ctx.sharedPassword)).toBe(200);
      if (code === 'STU') { title = `G04 UI task ${rid()}`; aid = await addAssignment(env.pool, fx, 'lecture', title); } else target = code === 'LEC' ? fx.c1.ls : fx.c1.bs;
    });
    test.afterAll(async () => { await context?.close(); });

    const openForm = async () => {
      if (code === 'STU') { await page.goto(`${fe.STU.url}/assignments`); await page.waitForLoadState('networkidle').catch(() => {}); await expect(page.locator('article', { hasText: title })).toBeVisible({ timeout: 30000 }); }
      else { await page.goto(`${fe[code].url}/sections/${target}/materials`); await page.waitForLoadState('networkidle').catch(() => {}); await expect(page.locator('input[type=file]')).toBeVisible({ timeout: 30000 }); }
    };
    const choose = async (f) => { if (code === 'STU') await page.locator('article', { hasText: title }).locator('input[type=file]').setInputFiles(f); else await page.locator('input[type=file]').setInputFiles(f); };
    const submit = async (label) => { if (code === 'STU') await page.locator('article', { hasText: title }).getByRole('button', { name: /submit|resubmit/i }).click(); else await page.getByRole('button', { name: /^upload$/i }).click(); };
    const alertText = async () => (await page.locator('[role=alert], .alert').allInnerTexts()).join(' | ');
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${n}.png`) });
    const meta = (id) => S[id];

    test(`TC-30-${code}-UI-01 ${S[`TC-30-${code}-UI-01`].title}`, async () => {
      await openForm(); const bytes = makePdf(2500, `ui ${code}`); const before = await stateNow(); const label = `G04 UI material ${rid()}`;
      if (code !== 'STU') await page.locator('form input[type=text]').fill(label);
      await choose(file('ui-valid.pdf', 'application/pdf', bytes));
      const resp = page.waitForResponse(isUploadResp(code)); await submit(); const r = await resp;
      if (code === 'STU') await expect(page.getByText('Submitted successfully.')).toBeVisible({ timeout: 30000 }); else await expect(page.getByText(label).first()).toBeVisible({ timeout: 30000 });
      const after = await stateNow(); await shot(`TC-30-${code}-UI-01`);
      const key = after.objectKeys.find((k) => !before.objectKeys.includes(k)); const tree = await storageTree(env.cfg, code === 'STU' ? 'student-submissions' : 'course-materials', key.split('/').slice(0, -1).join('/'));
      recordEvidence(`TC-30-${code}-UI-01`, {
        evidence_class: 'browser (Playwright, real upload form) + DB + Storage', http_status: String(r.status()), request: { file: 'ui-valid.pdf', size: bytes.length, contentType: 'application/pdf', via: code === 'STU' ? 'assignment card (file input + Submit)' : 'upload form (title + file + Upload)' },
        response: { uiConfirmed: code === 'STU' ? '"Submitted successfully." shown' : 'new material title listed on the page', rowsBefore: before.rows, rowsAfter: after.rows, objectsAfter: after.objects, objectSize: tree.find((o) => o.key === key)?.size, keyPattern: key.replace(/[0-9a-f-]{36}/, '<uuid>') },
        checks: ['the real form accepts a valid PDF and the backend answers success', 'the UI shows the result', 'one new row and one new object exist with the same size'],
      });
      expect([200, 201]).toContain(r.status()); expect(after.rows - before.rows).toBe(1); expect(after.objects - before.objects).toBe(1);
      expect(tree.find((o) => o.key === key)?.size).toBe(bytes.length);
    });

    test(`TC-31-${code}-UI-01 ${S[`TC-31-${code}-UI-01`].title}`, async () => {
      await openForm(); const before = await stateNow(); const reqBefore = sent.length;
      if (code !== 'STU') await page.locator('form input[type=text]').fill('G04 txt attempt');
      await choose(file('notes.txt', 'text/plain', Buffer.from('plain text'))); if (code === 'STU') await submit(); else await submit();
      await page.waitForTimeout(800); const text = await alertText(); await shot(`TC-31-${code}-UI-01`);
      const after = await stateNow();
      recordEvidence(`TC-31-${code}-UI-01`, {
        evidence_class: 'browser (Playwright) - client-side UX control + DB/Storage state', http_status: 'no request sent', request: { file: 'notes.txt', contentType: 'text/plain' },
        response: { clientMessage: text.slice(0, 120), uploadRequestsSent: sent.length - reqBefore, rowsBefore: before.rows, rowsAfter: after.rows, objectsBefore: before.objects, objectsAfter: after.objects },
        checks: ['the form shows "Only PDF files are allowed." and sends no upload request', 'nothing stored'],
        observations: 'Client-side validation is a usability aid only and is NOT evidence of server enforcement; the backend rejection of the same input is TC-31-' + code + '-01 (live API).',
      });
      expect(text).toMatch(/Only PDF files are allowed/); expect(sent.length - reqBefore).toBe(0); expect(after.sig).toBe(before.sig);
    });

    test(`TC-32-${code}-UI-01 ${S[`TC-32-${code}-UI-01`].title}`, async () => {
      await openForm(); const before = await stateNow();
      if (code !== 'STU') await page.locator('form input[type=text]').fill('G04 fake pdf');
      await choose(file('fake.pdf', 'application/pdf', Buffer.from('This is plain text, not a PDF.\n')));
      const resp = page.waitForResponse(isUploadResp(code)); await submit(); const r = await resp; await page.waitForTimeout(800);
      const text = await alertText(); await shot(`TC-32-${code}-UI-01`); const after = await stateNow();
      recordEvidence(`TC-32-${code}-UI-01`, {
        evidence_class: 'browser (Playwright) + live backend rejection + DB/Storage state', http_status: String(r.status()), request: { file: 'fake.pdf', contentType: 'application/pdf', content: 'plain text (not a PDF)' },
        response: { serverStatus: r.status(), message: text.slice(0, 120), rowsBefore: before.rows, rowsAfter: after.rows, objectsBefore: before.objects, objectsAfter: after.objects },
        checks: ['the client check (type + name only) lets the fake PDF through, so the request reaches the server', 'the server rejects it by signature (400) and nothing is stored', 'the UI shows the server message'],
        observations: 'Shows that the client check alone is insufficient and the server signature check is what protects the bucket.',
      });
      expect(r.status()).toBe(400); expect(text).toMatch(/Only PDF files are allowed/); expect(after.sig).toBe(before.sig);
    });

    test(`TC-33-${code}-UI-01 ${S[`TC-33-${code}-UI-01`].title}`, async () => {
      await openForm(); const before = await stateNow(); const reqBefore = sent.length;
      if (code !== 'STU') await page.locator('form input[type=text]').fill('G04 big attempt');
      await choose(file('big.pdf', 'application/pdf', makePdf(LIMIT + 1, 'ui over limit'))); await submit(); await page.waitForTimeout(800);
      const text = await alertText(); await shot(`TC-33-${code}-UI-01`); const after = await stateNow();
      recordEvidence(`TC-33-${code}-UI-01`, {
        evidence_class: 'browser (Playwright) - client-side UX control + DB/Storage state', http_status: 'no request sent', request: { file: 'big.pdf', size: LIMIT + 1 },
        response: { clientMessage: text.slice(0, 120), uploadRequestsSent: sent.length - reqBefore, rowsBefore: before.rows, rowsAfter: after.rows, objectsBefore: before.objects, objectsAfter: after.objects },
        checks: ['the form shows "The file is larger than 10 MB." and sends no upload request', 'nothing stored'],
        observations: 'UX control only; the server-side limit (413) is TC-33-' + code + '-01 (live API).',
      });
      expect(text).toMatch(/larger than 10 MB/); expect(sent.length - reqBefore).toBe(0); expect(after.sig).toBe(before.sig); expect(violations, 'browser egress').toEqual([]);
    });
  });
}
