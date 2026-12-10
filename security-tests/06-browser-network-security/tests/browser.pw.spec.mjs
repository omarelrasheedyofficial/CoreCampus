// Group 06 browser scenarios (Playwright Test, Chromium): the TEST build of each portal frontend is served on the real backend's origin with the REAL
// response headers of that backend (so Chromium enforces the real CSP / framing policy); /api goes to the real backend (NODE_ENV=production, test project).
// The attacker is a harmless loopback origin. Production is never contacted.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildScenarios } from '../../shared/config/group06-scenarios.mjs';
import { uiLogin, sessionsIn, expectOtpScreen, otpScreen, sendCodeInUi, typeCode, clickVerify } from '../../shared/helpers/otp-ui.mjs';
import { CODES, ACCT, loadVerifiedTestConfig, testContext, start, raw, parseCsp, recordEvidence, serveTestBuild, startAttacker, distDir, buildFrontend, rid } from '../lib/g06.mjs';
import { PHONE_BACKUP } from '../cleanup.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
const cfg = loadVerifiedTestConfig(); const ctx = testContext();
const SHOTS = path.resolve(import.meta.dirname, '../evidence/screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const allowedHosts = new Set(['127.0.0.1', cfg.apiHost ?? new URL(cfg.apiUrl).hostname]);
const egressViolations = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(240000);

for (const code of CODES) {
  test.describe(`${code} browser security`, () => {
    let portal; let context; let page; let headers; let origin; let pool; let token;
    const violations = []; const consoleCsp = [];

    test.beforeAll(async ({ browser }) => {
      test.setTimeout(300000);
      pool = ctx.pool();
      portal = await start(code, { cfg, label: 'ui' }); origin = portal.url;
      if (!fs.existsSync(path.join(distDir(code), 'index.html'))) buildFrontend(code, cfg);
      headers = (await raw(`${origin}/`)).headers;
      context = await browser.newContext();
      await context.route('**/*', (route) => { const u = new URL(route.request().url()); if (!allowedHosts.has(u.hostname)) { egressViolations.push(u.hostname); return route.abort(); } return route.fallback(); });
      await serveTestBuild(context, origin, distDir(code), headers);
      await context.route(`${origin}/__g06/probe.js`, (route) => route.fulfill({ status: 200, headers: { 'content-type': 'text/javascript' }, body: "(function(){var o={};try{eval('window.__eval_ran=true');o.evalBlocked=false}catch(e){o.evalBlocked=true;o.evalMessage=String(e.message).slice(0,80)}try{new Function('window.__fn_ran=true')();o.functionBlocked=false}catch(e){o.functionBlocked=true}window.__g06probe=o;})();" }));
      await context.exposeFunction('__g06report', (v) => { violations.push(v); });
      await context.addInitScript(() => { document.addEventListener('securitypolicyviolation', (e) => { window.__g06report({ directive: e.effectiveDirective, violated: e.violatedDirective, blocked: String(e.blockedURI || '').slice(0, 60), disposition: e.disposition }); }); });
      page = await context.newPage();
      page.on('console', (m) => { if (/content security policy|refused to/i.test(m.text())) consoleCsp.push(m.text().slice(0, 160)); });
    });
    test.afterAll(async () => { await context?.close(); await pool?.end(); await portal?.stop(); });

    async function loginUi() {
      const a = ctx.account(ACCT[code]);
      const st = await uiLogin(page, origin, a.email, ctx.sharedPassword); expect(st).toBe(200);
      if (code === 'ADM') { await expectOtpScreen(page); const c = await sendCodeInUi(page, portal.sink, a.email); await typeCode(page, c); await clickVerify(page); await expect(otpScreen(page)).toBeHidden({ timeout: 30000 }); }
      await expect(page.locator('input[type=password]')).toBeHidden({ timeout: 30000 });
      await page.waitForLoadState('networkidle').catch(() => {});
    }

    // the 45 scenario signs in; when only a later scenario is re-run the session is created here
    async function ensureSession() { if (token) return; await page.goto(`${origin}/login`); await loginUi(); token = (await sessionsIn(page))[0]?.accessToken; expect(token).toBeTruthy(); }

    test(T(`TC-45-${code}-UI-01`), async () => {
      const baselineBefore = violations.length;
      await page.goto(`${origin}/login`); await expect(page.locator('input[type=email]')).toBeVisible({ timeout: 30000 });
      await page.screenshot({ path: path.join(SHOTS, `TC-45-${code}-login.png`) });
      await loginUi();
      const sessions = await sessionsIn(page); token = sessions[0]?.accessToken;
      await page.goto(`${origin}/`); await page.waitForLoadState('networkidle').catch(() => {});
      const baseline = { cspViolations: violations.slice(baselineBefore), consoleCspMessages: [...consoleCsp], loggedIn: Boolean(token), url: new URL(page.url()).pathname };
      await page.screenshot({ path: path.join(SHOTS, `TC-45-${code}-after-login.png`) });

      const atk = await startAttacker(); const mark = violations.length;
      let res;
      try {
        res = await page.evaluate(async (a) => {
          const out = {}; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const s = document.createElement('script'); s.textContent = 'window.__inline_ran = true'; document.body.appendChild(s);
          const b = document.createElement('button'); b.setAttribute('onclick', 'window.__handler_ran = true'); document.body.appendChild(b); b.click();
          // eval / Function are exercised by a same-origin script the policy ALLOWS (script-src self): the policy must still refuse dynamic code evaluation inside it
          await new Promise((resolve) => { const x = document.createElement('script'); x.src = '/__g06/probe.js'; x.onload = resolve; x.onerror = resolve; document.head.appendChild(x); setTimeout(resolve, 4000); });
          const pr = window.__g06probe ?? {}; out.evalBlocked = pr.evalBlocked; out.evalMessage = pr.evalMessage; out.functionBlocked = pr.functionBlocked; out.probeLoaded = Boolean(window.__g06probe);
          const d = document.createElement('div'); d.id = 'g06-style'; d.textContent = 'x'; d.setAttribute('style', 'color: rgb(255, 0, 0)'); document.body.appendChild(d);
          const st = document.createElement('style'); st.textContent = '#g06-style2 { color: rgb(0, 0, 255) }'; document.head.appendChild(st);
          const d2 = document.createElement('div'); d2.id = 'g06-style2'; d2.textContent = 'y'; document.body.appendChild(d2);
          out.inlineStyleAttrApplied = getComputedStyle(d).color === 'rgb(255, 0, 0)'; out.styleElementApplied = getComputedStyle(d2).color === 'rgb(0, 0, 255)';
          out.externalScript = await new Promise((resolve) => { const x = document.createElement('script'); x.src = `${a}/x.js`; x.onload = () => resolve('loaded'); x.onerror = () => resolve('blocked'); document.head.appendChild(x); setTimeout(() => resolve('timeout'), 4000); });
          const f = document.createElement('iframe'); f.src = `${a}/neutral`; document.body.appendChild(f);
          const im = new Image(); im.src = `${a}/img.png`; document.body.appendChild(im);
          try { await fetch(`${a}/neutral`, { mode: 'no-cors' }); out.connectBlocked = false; } catch { out.connectBlocked = true; }
          await wait(1200);
          out.flags = { inline: window.__inline_ran === true, handler: window.__handler_ran === true, eval: window.__eval_ran === true, fn: window.__fn_ran === true, external: window.__external_script_ran === true };
          return out;
        }, atk.origin);
      } finally { await atk.stop(); }
      const injected = violations.slice(mark); const directives = [...new Set(injected.map((v) => v.directive))];
      recordEvidence(`TC-45-${code}-UI-01`, { evidence_class: 'isolated browser (Chromium, test build + real response headers + real backend)', request: { page: '/login and the signed-in start page', injections: ['inline script', 'inline event handler', 'eval', 'Function()', 'inline style attribute', 'style element', 'external script', 'external iframe', 'external image', 'cross-origin fetch'] },
        response: { baseline, injection: res, violationDirectivesReported: directives, violationCount: injected.length, attackerRequestsReceived: atk.hits, policy: parseCsp(headers['content-security-policy']) },
        checks: ['the real UI loads, the login works and the signed-in page renders with ZERO CSP violations (the policy does not break the application)', 'nothing injected runs: inline script, inline handler, eval/Function, inline styles and external script all fail', 'the external script, frame, image and fetch requests never reached the attacker server', 'each blocked injection is reported by the browser (securitypolicyviolation)'], observations: code === 'ADM' ? 'Admin sign-in includes the e-mail OTP step through the loopback mail sink.' : '' });
      expect(baseline.cspViolations).toEqual([]); expect(baseline.consoleCspMessages).toEqual([]); expect(baseline.loggedIn).toBe(true);
      expect(res.flags).toEqual({ inline: false, handler: false, eval: false, fn: false, external: false });
      expect(res.probeLoaded).toBe(true); expect(res.evalBlocked).toBe(true); expect(res.functionBlocked).toBe(true); expect(res.inlineStyleAttrApplied).toBe(false); expect(res.styleElementApplied).toBe(false);
      expect(res.externalScript).toBe('blocked'); expect(res.connectBlocked).toBe(true); expect(atk.hits).toEqual([]); expect(injected.length).toBeGreaterThanOrEqual(6);
    });

    test(T(`TC-48-${code}-UI-01`), async ({ browser }) => {
      await ensureSession();
      // Playwright request interception disables Chromium's HTTP cache, so the cache probe runs in a context WITHOUT any route, on a same-origin JSON document of the real backend (no scripts, no external requests)
      const plain = await browser.newContext(); const pp = await plain.newPage(); await pp.goto(`${origin}/api/health`);
      const ctl = await new Promise((resolve) => { const hits = { c: 0, n: 0 }; const s = http.createServer((req, res) => { if (req.url === '/c') { hits.c++; res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'max-age=600' }); res.end('cacheable'); } else if (req.url === '/n') { hits.n++; res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('nostore'); } else { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><p>c</p>'); } }); s.listen(0, '127.0.0.1', () => resolve({ s, hits, origin: `http://127.0.0.1:${s.address().port}` })); });
      const cache = (p) => async (url) => { try { const r = await fetch(url, { cache: 'only-if-cached', mode: 'same-origin' }); return r.status; } catch { return 'miss'; } };
      let control; try {
        const ctlPage = await plain.newPage(); await ctlPage.goto(`${ctl.origin}/`);
        control = await ctlPage.evaluate(async () => { await fetch('/c'); await fetch('/n'); const probe = async (u) => { try { return (await fetch(u, { cache: 'only-if-cached', mode: 'same-origin' })).status; } catch { return 'miss'; } }; return { cacheable: await probe('/c'), noStore: await probe('/n') }; });
        await ctlPage.close();
      } finally { await new Promise((r) => ctl.s.close(r)); }
      const paths = ['/api/profile', '/api/auth/me', code === 'ADM' ? '/api/users' : code === 'STU' ? '/api/enrollments/me' : code === 'LEC' ? '/api/lecture-sections/mine' : '/api/lab-sections/mine'];
      const out = await pp.evaluate(async ({ paths, tok }) => {
        const probe = async (u, opts = {}) => { try { return (await fetch(u, { cache: 'only-if-cached', mode: 'same-origin', ...opts })).status; } catch { return 'miss'; } };
        const rows = [];
        for (const p of paths) { const r = await fetch(p, { headers: { Authorization: `Bearer ${tok}` } }); const body = await r.text(); rows.push({ path: p, status: r.status, bytes: body.length, cacheControl: r.headers.get('cache-control'), afterRead: await probe(p), afterReadWithAuth: await probe(p, { headers: { Authorization: `Bearer ${tok}` } }) }); }
        const entries = performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/')).map((e) => ({ name: new URL(e.name).pathname, transferSize: e.transferSize }));
        Object.keys(localStorage).filter((k) => /^sb-.*-auth-token$/.test(k)).forEach((k) => localStorage.removeItem(k));
        const afterLogout = []; for (const p of paths) afterLogout.push({ path: p, probe: await probe(p) });
        return { rows, entries, afterLogout };
      }, { paths, tok: token });
      recordEvidence(`TC-48-${code}-UI-01`, { evidence_class: 'isolated browser (Chromium HTTP cache probe)', request: { paths }, response: { controlProbe: control, ...out },
        checks: ['technique validated: a max-age response is found by cache: only-if-cached, a no-store response is not (control)', 'after authenticated reads of the personal / academic / administrative endpoints the browser cache holds no copy (with and without the Authorization header)', 'after the session is removed no stored copy is found either', 'the resource timing shows the API responses were transferred over the network (transferSize > 0)'] });
      expect(control).toEqual({ cacheable: 200, noStore: 'miss' });
      for (const r of out.rows) { expect(r.status).toBe(200); expect(r.afterRead).toBe('miss'); expect(r.afterReadWithAuth).toBe('miss'); }
      for (const r of out.afterLogout) expect(r.probe).toBe('miss');
      // the first resource-timing entry per path is the real read; later entries are the only-if-cached probes themselves (they fail, transfer 0)
      for (const p of paths) expect(out.entries.find((e) => e.name === p)?.transferSize).toBeGreaterThan(0);
    });

    test(T(`TC-47-${code}-02`), async () => {
      await ensureSession();
      await page.goto(`${origin}/`); await page.waitForLoadState('networkidle').catch(() => {});
      const a = ctx.account(ACCT[code]);
      const storageKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => /^sb-.*-auth-token$/.test(k)).length);
      const cookiesBefore = await context.cookies(origin); const docCookie = await page.evaluate(() => document.cookie);
      const readPhone = async () => (await pool.query('select coalesce(s.phone_number, st.phone_number) p from users u left join students s on s.user_id=u.user_id left join staff st on st.user_id=u.user_id where lower(u.email)=lower($1)', [a.email])).rows[0]?.p ?? null;
      const readSem = async () => (await pool.query('select count(*)::int c from semesters')).rows[0].c;
      const state = async () => (code === 'ADM' ? { semesters: await readSem() } : { phone: await readPhone() });
      const before = await state();
      if (code !== 'ADM') { const b = fs.existsSync(PHONE_BACKUP) ? JSON.parse(fs.readFileSync(PHONE_BACKUP, 'utf8')) : {}; if (!(a.email in b)) b[a.email] = before.phone; fs.mkdirSync(path.dirname(PHONE_BACKUP), { recursive: true }); fs.writeFileSync(PHONE_BACKUP, JSON.stringify(b)); }
      // worst case for the defence: the victim browser even holds a cookie that CONTAINS the valid token for the portal origin
      await context.addCookies(['sb-access-token', 'access_token', 'token'].map((name) => ({ name, value: token, url: origin })));
      const atk = await startAttacker(); const seen = [];
      context.on('request', async (r) => { const u = new URL(r.url()); if (u.origin === origin && /^\/api\/(profile|semesters)/.test(u.pathname)) { const h = await r.allHeaders().catch(() => ({})); seen.push({ method: r.method(), path: u.pathname, authorization: Boolean(h.authorization), cookieHeader: Boolean(h.cookie), origin: h.origin ?? null, resourceType: r.resourceType(), req: r }); } });
      const target = `${origin}${code === 'ADM' ? '/api/semesters' : '/api/profile'}`; const method = code === 'ADM' ? 'POST' : 'PATCH';
      const body = code === 'ADM' ? JSON.stringify({ name: `G06-CSRF-${rid()}`, startDate: '2031-01-01', endDate: '2031-06-01' }) : JSON.stringify({ phoneNumber: '0100000006' });
      const atkPage = await context.newPage(); const results = {};
      try {
        await atkPage.goto(`${atk.origin}/neutral`);
        results.nonSimpleFetchCredentials = await atkPage.evaluate(async ({ target, method, body }) => { try { const r = await fetch(target, { method, credentials: 'include', headers: { 'content-type': 'application/json' }, body }); return { outcome: 'response-visible', status: r.status }; } catch (e) { return { outcome: 'blocked-by-browser', error: String(e.name) }; } }, { target, method, body });
        results.simplePostNoCors = await atkPage.evaluate(async ({ target, body }) => { try { const r = await fetch(target, { method: 'POST', mode: 'no-cors', credentials: 'include', headers: { 'content-type': 'text/plain' }, body }); return { outcome: r.type }; } catch (e) { return { outcome: 'blocked-by-browser', error: String(e.name) }; } }, { target, body });
        results.formPost = await atkPage.evaluate(async ({ target, body }) => { const fr = document.createElement('iframe'); fr.name = 'sink'; document.body.appendChild(fr); const f = document.createElement('form'); f.method = 'POST'; f.action = target; f.enctype = 'text/plain'; f.target = 'sink'; const i = document.createElement('input'); i.type = 'hidden'; i.name = body.slice(0, body.length - 1); i.value = '}'; f.appendChild(i); document.body.appendChild(f); f.submit(); await new Promise((r) => setTimeout(r, 1500)); return { submitted: true }; }, { target, body });
        await atkPage.waitForTimeout(800);
      } finally { await atkPage.close(); await atk.stop(); }
      const stats = []; for (const s of seen) { const resp = await s.req.response().catch(() => null); stats.push({ method: s.method, path: s.path, resourceType: s.resourceType, authorization: s.authorization, cookieHeader: s.cookieHeader, status: resp ? resp.status() : null }); }
      const afterAttack = await state();
      // positive control: the legitimate same-origin application call with the bearer token
      await page.goto(`${origin}/`); await page.waitForLoadState('networkidle').catch(() => {});
      const control = await page.evaluate(async ({ target, method, body, tok }) => { const r = await fetch(target, { method, headers: { 'content-type': 'application/json', Authorization: `Bearer ${tok}` }, body: method === 'POST' ? JSON.stringify({ name: `G06-OK-${Math.random().toString(16).slice(2, 8)}`, startDate: '2031-01-01', endDate: '2031-06-01' }) : body }); return { status: r.status }; }, { target, method, body, tok: token });
      const afterControl = await state();
      const bad = stats.filter((s) => !(s.status === 401 || s.status === 404 || s.status === 403 || s.status === 400 || s.status === null));
      recordEvidence(`TC-47-${code}-02`, { evidence_class: 'isolated browser (Chromium, attacker on another loopback origin; synthetic data)', request: { mutation: `${method} ${code === 'ADM' ? '/api/semesters' : '/api/profile'}`, attacks: ['non-simple fetch with credentials: include and JSON body', 'simple cross-site POST (no-cors, text/plain) with credentials', 'auto-submitted HTML form POST (text/plain)'], worstCase: 'cookies named sb-access-token / access_token / token holding the victim\'s valid token were placed in the victim browser for the portal origin' },
        response: { sessionStorage: { supabaseSessionInLocalStorage: storageKeys, cookiesForPortalBeforeDecoy: cookiesBefore.length, documentCookie: docCookie }, attackResults: results, requestsThatReachedTheServer: stats, stateBefore: before, stateAfterAttack: afterAttack, positiveControl: { status: control.status, stateAfter: afterControl } },
        checks: ['the Supabase session is in localStorage and the portal has set no cookie', 'the cross-origin JSON fetch is blocked by the browser (CORS preflight not approved)', 'the simple POST and the form POST may reach the server but carry no Authorization header and are answered 401/404: nothing changes (database state identical before/after)', 'the same mutation with the bearer token from the legitimate page succeeds (positive control), so the defence is the token requirement and not a broken endpoint'] });
      expect(storageKeys).toBeGreaterThan(0); expect(cookiesBefore).toEqual([]); expect(docCookie).toBe('');
      expect(results.nonSimpleFetchCredentials.outcome).toBe('blocked-by-browser');
      expect(bad).toEqual([]); expect(stats.every((s) => s.authorization === false)).toBe(true);
      expect(afterAttack).toEqual(before);
      expect([200, 201]).toContain(control.status); expect(JSON.stringify(afterControl)).not.toBe(JSON.stringify(before));
    });

    test(T(`TC-46-${code}-UI-01`), async () => {
      const atk = await startAttacker({ '/frame': `<!doctype html><title>attacker</title><iframe id="victim" src="${origin}/login" width="600" height="400"></iframe><iframe id="control" src="/neutral" width="300" height="100"></iframe>` });
      const p = await context.newPage();
      try {
        await p.goto(`${atk.origin}/frame`); await p.waitForTimeout(2500);
        const frames = p.frames().filter((f) => f !== p.mainFrame());
        const info = []; for (const f of frames) { const emailInputs = await f.locator('input[type=email]').count().catch(() => -1); const neutral = await f.locator('#neutral').count().catch(() => -1); info.push({ url: f.url().replace(/:\d+/, ':<port>'), portalLoginRendered: emailInputs > 0, neutralRendered: neutral > 0 }); }
        await p.screenshot({ path: path.join(SHOTS, `TC-46-${code}-attacker-frame.png`) });
        const sameOrigin = await page.evaluate(async () => new Promise((resolve) => { const f = document.createElement('iframe'); f.src = '/login'; f.onload = () => { try { resolve({ rendered: Boolean(f.contentDocument?.querySelector('input[type=email]')) }); } catch { resolve({ rendered: false, crossOrigin: true }); } }; document.body.appendChild(f); setTimeout(() => resolve({ rendered: false, timeout: true }), 5000); }));
        recordEvidence(`TC-46-${code}-UI-01`, { evidence_class: 'isolated browser (Chromium, attacker page on another loopback origin; harmless iframe only)', request: { attackerPage: 'frames the portal /login and, as a control, a neutral page', sameOriginFraming: 'the portal frames its own /login' },
          response: { framesInAttackerPage: info, sameOriginAttempt: sameOrigin, policy: { frameAncestors: parseCsp(headers['content-security-policy'])['frame-ancestors'], xFrameOptions: headers['x-frame-options'] } },
          checks: ['the portal login page is NOT rendered inside the untrusted origin (frame blocked by frame-ancestors none)', 'control: the same attacker page does frame a neutral page, so a blocked frame is the portal policy and not a broken harness', 'the portal cannot even frame itself (frame-ancestors none, the strictest setting)'] });
        const victim = info.find((i) => /chrome-error|127\.0\.0\.1:<port>\/login/.test(i.url) && !i.neutralRendered) ?? info[0];
        expect(info.some((i) => i.portalLoginRendered)).toBe(false); expect(info.some((i) => i.neutralRendered)).toBe(true); expect(sameOrigin.rendered).toBe(false); expect(victim).toBeTruthy();
      } finally { await p.close(); await atk.stop(); }
    });
  });
}

test.afterAll(() => { expect(egressViolations).toEqual([]); });
