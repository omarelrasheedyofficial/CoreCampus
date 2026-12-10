// Group 06 HTTP-level scenarios against the REAL backends (NODE_ENV=production, isolated test project): TC-43, TC-44, TC-45, TC-46, TC-47 (transport),
// TC-48 (headers), TC-49. Raw HTTP, headers verbatim. Browser-level scenarios are in browser.pw.spec.mjs; production scenarios in production.test.mjs.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios, PORTALS } from '../../shared/config/group06-scenarios.mjs';
import { CODES, ACCT, loadVerifiedTestConfig, testContext, start, signIn, raw, bearer, json, parseCsp, cspOf, leakScan, recordEvidence, summary, cleanHeaders, rid, sleep, envRetries } from '../lib/g06.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
let cfg; let ctx; const P = {}; const TOK = {};
const SECRETS = () => [cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, cfg.env.TEST_SUPABASE_ANON_KEY, cfg.env.TEST_DATABASE_URL, cfg.env.TEST_SEED_PASSWORD];
const EVIL = 'https://evil.example';
const HEADER_NAMES = ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-max-age', 'vary'];
const SEC_NAMES = ['strict-transport-security', 'content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'x-dns-prefetch-control', 'x-powered-by', 'server'];

beforeAll(() => { cfg = loadVerifiedTestConfig(); ctx = testContext(); });
// One real backend at a time: the test project's session-mode pooler allows only 15 connections in total and every backend keeps its own pool.
function portalLifecycle(c) {
  beforeAll(async () => { P[c] = await start(c, { cfg, label: 'http' }); TOK[c] = await signIn(ctx, P[c], c); }, 300000);
  afterAll(async () => { await P[c]?.stop(); });
}

// GET endpoints reachable by each role (all verified to answer 200 for that role in TC-48-*-01)
const GETS = {
  ADM: ['/api/auth/me', '/api/profile', '/api/users', '/api/semesters', '/api/roles', '/api/dashboard/summary', '/api/courses'],
  STU: ['/api/auth/me', '/api/profile', '/api/enrollments/me', '/api/assignments', '/api/announcements'],
  LEC: ['/api/auth/me', '/api/profile', '/api/lecture-sections/mine'],
  LAB: ['/api/auth/me', '/api/profile', '/api/lab-sections/mine'],
};
const PROTECTED = { ADM: '/api/users', STU: '/api/enrollments/me', LEC: '/api/lecture-sections/mine', LAB: '/api/lab-sections/mine' };

for (const c of CODES) describe(`portal ${c}`, () => {
portalLifecycle(c);
describe('TC-43 CORS', () => {
  {
    test(T(`TC-43-${c}-01`), async () => {
      const base = P[c].url; const intended = base; const rows = [];
      const origins = { intended, evil: EVIL, null: 'null', lookalike: `${base}.evil.example`, otherPort: base.replace(/:\d+$/, (m) => `:${Number(m.slice(1)) + 1}`), http2https: base.replace('http:', 'https:') };
      const unsafe = [];
      for (const [label, origin] of Object.entries(origins)) {
        for (const [kind, target] of [['GET /api/health', '/api/health'], ['GET / (shell)', '/'], ['GET 401 /api/auth/me', '/api/auth/me']]) {
          const r = await raw(base + target, { headers: { Origin: origin } }); const h = cleanHeaders(r.headers, HEADER_NAMES);
          rows.push({ origin: label, request: kind, status: r.status, acao: h['access-control-allow-origin'] ?? null, acac: h['access-control-allow-credentials'] ?? null, vary: h.vary ?? null });
          const acao = h['access-control-allow-origin'];
          if (acao === '*' || (acao && acao !== intended) || h['access-control-allow-credentials']) unsafe.push(`${label} ${kind}: ACAO=${acao} ACAC=${h['access-control-allow-credentials']}`);
          if (label === 'intended' && acao !== intended) unsafe.push(`intended origin not echoed on ${kind}`);
        }
        const pre = await raw(`${base}/api/profile`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'authorization,content-type' } });
        const ph = cleanHeaders(pre.headers, HEADER_NAMES);
        rows.push({ origin: label, request: 'OPTIONS preflight PATCH /api/profile', status: pre.status, acao: ph['access-control-allow-origin'] ?? null, acam: ph['access-control-allow-methods'] ?? null, acah: ph['access-control-allow-headers'] ?? null, acac: ph['access-control-allow-credentials'] ?? null });
        if (ph['access-control-allow-origin'] === '*' || (ph['access-control-allow-origin'] && ph['access-control-allow-origin'] !== intended) || ph['access-control-allow-credentials']) unsafe.push(`${label} preflight: ${ph['access-control-allow-origin']} ${ph['access-control-allow-credentials']}`);
      }
      // CORS is not authorization: untrusted origin without token is rejected by authentication; with a valid token the server still answers (the browser, not the server, enforces CORS)
      const noTok = await raw(`${base}${PROTECTED[c]}`, { headers: { Origin: EVIL } });
      const withTok = await raw(`${base}/api/auth/me`, { headers: bearer(TOK[c].token, { Origin: EVIL }) });
      const evidence = { evil_noToken: { status: noTok.status, acao: noTok.headers['access-control-allow-origin'] ?? null }, evil_withToken: { status: withTok.status, acao: withTok.headers['access-control-allow-origin'] ?? null } };
      recordEvidence(`TC-43-${c}-01`, { evidence_class: 'isolated integration (raw HTTP against the real backend, NODE_ENV=production, CLIENT_URL = own origin)', http_status: 'see rows', request: { origins, requests: rows.length }, response: { unsafe, rows: rows.filter((r) => ['intended', 'evil', 'null'].includes(r.origin)), authorizationIndependent: evidence },
        checks: ['the intended origin is echoed, no credentials header is ever sent, no wildcard, no untrusted origin reflected (an untrusted origin receives at most the configured intended origin, which the browser compares and rejects)', 'preflight from an untrusted origin is not approved for that origin', 'CORS is not authorization: without a token the protected endpoint answers 401 regardless of Origin'],
        observations: 'cors() with a string origin always sends the configured origin (not the request origin) and Vary: Origin; headers requested in a preflight are reflected, which is standard and harmless without credentials. A permissive server response is not what protects the API: authentication (bearer token) is.' });
      expect(unsafe).toEqual([]); expect(noTok.status).toBe(401); expect(withTok.status).toBe(200); expect(withTok.headers['access-control-allow-origin']).not.toBe(EVIL);
    }, 120000);

    test(T(`TC-43-${c}-02`), async () => {
      const p = await start(c, { cfg, label: 'cors-unset', clientUrl: '' }); const rows = []; const leaked = [];
      try {
        for (const origin of [EVIL, 'null', p.url, undefined]) {
          const h = origin ? { Origin: origin } : {};
          const r = await raw(`${p.url}/api/health`, { headers: h }); const pre = await raw(`${p.url}/api/profile`, { method: 'OPTIONS', headers: { ...h, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'authorization' } });
          for (const [kind, x] of [['GET', r], ['preflight', pre]]) { const acs = Object.keys(x.headers).filter((k) => k.startsWith('access-control-')); rows.push({ origin: origin ?? '(none)', request: kind, status: x.status, accessControlHeaders: acs }); if (acs.length) leaked.push(`${origin} ${kind}: ${acs.join(',')}`); }
        }
      } finally { await p.stop(); }
      recordEvidence(`TC-43-${c}-02`, { evidence_class: 'isolated integration (raw HTTP; second backend started with CLIENT_URL unset)', request: { clientUrl: '(unset)', origins: [EVIL, 'null', 'own origin', '(none)'] }, response: { rows, accessControlHeadersSent: leaked },
        checks: ['with CLIENT_URL unset the application is same-origin only: no Access-Control-* header is returned to any origin, so no browser grants cross-origin read access'], observations: 'This is the safe default of the code (cors({ origin: false })). The production value of CLIENT_URL is not in the repository; the production scenario (BLOCKED) checks the deployed behaviour.' });
      expect(leaked).toEqual([]);
    }, 120000);
  }
});

describe('TC-44 HTTPS and HSTS (transport headers)', () => {
  {
    test(T(`TC-44-${c}-01`), async () => {
      const base = P[c].url; const rows = []; const problems = [];
      for (const target of ['/', '/api/health']) {
        for (const xfp of [undefined, 'https', 'http']) {
          const r = await raw(base + target, { headers: xfp ? { 'X-Forwarded-Proto': xfp } : {} }); const hsts = r.headers['strict-transport-security'] ?? null; const csp = parseCsp(r.headers['content-security-policy']);
          const maxAge = Number(/max-age=(\d+)/i.exec(hsts ?? '')?.[1] ?? 0);
          rows.push({ target, xForwardedProto: xfp ?? '(none)', status: r.status, redirected: r.status >= 300 && r.status < 400, hsts, upgradeInsecureRequests: 'upgrade-insecure-requests' in csp, xPoweredBy: r.headers['x-powered-by'] ?? null, server: r.headers.server ?? null });
          if (!hsts || maxAge < 15552000) problems.push(`${target} xfp=${xfp}: HSTS ${hsts}`);
          if (!('upgrade-insecure-requests' in csp)) problems.push(`${target}: no upgrade-insecure-requests`);
          if (r.headers['x-powered-by']) problems.push('x-powered-by present');
        }
      }
      const hsts = rows[0].hsts;
      recordEvidence(`TC-44-${c}-01`, { evidence_class: 'isolated integration (raw HTTP over loopback http against the real backend, NODE_ENV=production)', request: { paths: ['/', '/api/health'], forwardedProto: ['(none)', 'https', 'http'] }, response: { hstsValue: hsts, maxAgeDays: Math.round(Number(/max-age=(\d+)/i.exec(hsts)[1]) / 86400), includeSubDomains: /includeSubDomains/i.test(hsts), preload: /preload/i.test(hsts), rows, problems },
        checks: ['Strict-Transport-Security is sent with max-age >= 180 days on the shell and the API', 'CSP upgrade-insecure-requests is present in production mode', 'the application never redirects (status stays 200) whatever X-Forwarded-Proto says: the HTTP-to-HTTPS redirect and TLS belong to the Railway edge', 'no x-powered-by / server disclosure'],
        observations: 'preload is not set and is not required here (it needs a deliberate, hard-to-reverse registration). Browsers ignore HSTS received over plain http; this check proves what the application sends, the public behaviour is the production scenario (BLOCKED until origins are supplied).' });
      expect(problems).toEqual([]);
    }, 60000);
  }
  if (c === 'ADM') test(T('TC-44-ALL-01'), () => {
    const facts = {};
    for (const code of CODES) { const d = { ADM: 'admin-portal', STU: 'student-portal', LEC: 'lecturer-portal', LAB: 'lab-teacher-portal' }[code]; const app = fs.readFileSync(path.join(WORKSPACE, '..', d, 'backend/src/app.js'), 'utf8'); facts[code] = { trustProxyInProduction: /if \(env\.isProduction\) app\.set\('trust proxy', 1\)/.test(app), httpsRedirectCode: /x-forwarded-proto|req\.secure|redirect\(.*https/i.test(app), tlsServerCode: /https\.createServer/.test(app) }; }
    const ok = Object.values(facts).every((f) => f.trustProxyInProduction && !f.httpsRedirectCode && !f.tlsServerCode);
    recordEvidence('TC-44-ALL-01', { evidence_class: 'source inspection (app.js of the four backends)', response: facts, checks: ['trust proxy is enabled in production so the app sees the real client/proto behind Railway', 'no TLS termination and no HTTP-to-HTTPS redirect exist in the application: both are the platform edge responsibility', 'HSTS is emitted by helmet (TC-44-*-01)'], observations: 'This establishes WHERE the control lives; whether the production edge redirects HTTP to HTTPS and serves a valid certificate can only be verified against the real origins (TC-44-PROD-ALL-01, BLOCKED).' });
    expect(ok).toBe(true);
  });
});

describe('TC-45 CSP and TC-46 framing headers', () => {
  {
    test(T(`TC-45-${c}-01`), async () => {
      const base = P[c].url; const sup = new URL(cfg.apiUrl).origin; const pages = {}; const problems = [];
      for (const t of ['/', '/login', '/api/health', '/api/auth/me', '/api/does-not-exist']) {
        const r = await raw(base + t); const { enforcing, reportOnly } = cspOf(r); const csp = parseCsp(enforcing); pages[t] = { status: r.status, enforcing: Boolean(enforcing), reportOnly: reportOnly ?? null, csp };
        const bad = (d, pred, msg) => { if (!pred(csp[d])) problems.push(`${t}: ${d} ${msg} (${(csp[d] ?? ['(absent)']).join(' ')})`); };
        if (!enforcing) { problems.push(`${t}: no enforcing CSP`); continue; }
        if (reportOnly) problems.push(`${t}: report-only header present`);
        bad('default-src', (v) => v?.length === 1 && v[0] === "'self'", 'must be self');
        bad('script-src', (v) => v?.length === 1 && v[0] === "'self'", 'must be self only (no unsafe-inline/eval)');
        bad('style-src', (v) => v && !v.some((x) => /unsafe-inline|unsafe-eval|\*|^https?:$|^data:$/.test(x)), 'no unsafe-inline');
        bad('object-src', (v) => v?.length === 1 && v[0] === "'none'", 'must be none');
        bad('base-uri', (v) => v?.length === 1 && v[0] === "'self'", 'must be self');
        bad('form-action', (v) => v?.length === 1 && v[0] === "'self'", 'must be self');
        bad('frame-ancestors', (v) => v?.length === 1 && v[0] === "'none'", 'must be none');
        bad('connect-src', (v) => v && v.includes("'self'") && v.includes(sup) && !v.some((x) => x === '*' || /^https?:$|^wss?:$/.test(x)), 'self + Supabase only');
        bad('img-src', (v) => v && v.every((x) => ["'self'", 'data:'].includes(x)), 'self + data');
        if (!('upgrade-insecure-requests' in csp)) problems.push(`${t}: no upgrade-insecure-requests`);
      }
      const html = (await raw(`${base}/`)).text; const metaCsp = /<meta[^>]+http-equiv=["']?content-security-policy/i.test(html);
      recordEvidence(`TC-45-${c}-01`, { evidence_class: 'isolated integration (raw HTTP against the real backend, NODE_ENV=production)', request: { paths: Object.keys(pages) }, response: { problems, enforcingPolicyOnShell: pages['/'].csp, reportOnlyHeaderSeen: Object.values(pages).some((p) => p.reportOnly), metaCspInHtml: metaCsp, perPath: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, { status: v.status, enforcing: v.enforcing }])) },
        checks: ['an ENFORCING Content-Security-Policy header is sent on the SPA shell, a SPA route, the API, an authenticated-endpoint 401 and a 404; no Report-Only header and no meta CSP', 'default-src and script-src are self only (no unsafe-inline, no unsafe-eval, no wildcard); object-src none; base-uri, form-action self; frame-ancestors none; connect-src self + the Supabase origin', 'upgrade-insecure-requests is present in production mode'],
        observations: 'style-src is also self only (no unsafe-inline): whether the real UI still works under it is proven in the browser (TC-45-*-UI-01), not assumed.' });
      expect(problems).toEqual([]); expect(metaCsp).toBe(false);
    }, 60000);

    test(T(`TC-46-${c}-01`), async () => {
      const base = P[c].url; const rows = []; const problems = [];
      for (const t of ['/', '/login', '/api/health', '/api/auth/me']) {
        const r = await raw(base + t); const csp = parseCsp(r.headers['content-security-policy']); const xfo = r.headers['x-frame-options'] ?? null;
        rows.push({ path: t, status: r.status, frameAncestors: csp['frame-ancestors'] ?? null, xFrameOptions: xfo });
        if (!(csp['frame-ancestors']?.length === 1 && csp['frame-ancestors'][0] === "'none'")) problems.push(`${t}: frame-ancestors ${csp['frame-ancestors']}`);
        if (!/^(DENY|SAMEORIGIN)$/i.test(xfo ?? '')) problems.push(`${t}: X-Frame-Options ${xfo}`);
      }
      recordEvidence(`TC-46-${c}-01`, { evidence_class: 'isolated integration (raw HTTP against the real backend, NODE_ENV=production)', request: { paths: rows.map((r) => r.path) }, response: { rows, problems },
        checks: ["CSP frame-ancestors 'none' is sent on the shell, the login route and API responses", 'X-Frame-Options is also sent (SAMEORIGIN), a legacy fallback for browsers without CSP frame-ancestors; CSP takes precedence in modern browsers, so no origin (not even the same one) may frame the portal'],
        observations: 'Actual framing behaviour in Chromium is TC-46-*-UI-01.' });
      expect(problems).toEqual([]);
    }, 60000);
  }
});

describe('TC-47 transport (authentication without cookies)', () => {
  {
    test(T(`TC-47-${c}-01`), async () => {
      const base = P[c].url; const tok = TOK[c].token; const setCookies = []; const rows = [];
      const probe = async (label, path, opts) => { const r = await raw(base + path, opts); if (r.setCookie.length) setCookies.push(`${label}: ${r.setCookie.length}`); rows.push({ label, status: r.status, setCookieCount: r.setCookie.length }); return r; };
      await probe('health', '/api/health'); await probe('shell', '/'); await probe('401 no token', PROTECTED[c]);
      const auth = await probe('authenticated GET', '/api/auth/me', { headers: bearer(tok) }); await probe('404', '/api/nope', { headers: bearer(tok) });
      const mutation = c === 'ADM' ? { method: 'POST', path: '/api/semesters', body: JSON.stringify({ name: `G06-${rid()}`, startDate: '2031-01-01', endDate: '2031-06-01' }) } : { method: 'PATCH', path: '/api/profile', body: JSON.stringify({ phoneNumber: '0100000000' }) };
      const cookieNames = ['sb-access-token', 'access_token', 'token', 'jwt', 'session', 'sb-auth-token', `sb-${new URL(cfg.apiUrl).hostname.split('.')[0]}-auth-token`];
      const attempts = [];
      const send = async (label, headers, path = '/api/auth/me', method = 'GET', body) => { const r = await raw(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body }); attempts.push({ label, status: r.status }); return r; };
      await send('token only in Cookie header (read)', { Cookie: cookieNames.map((n) => `${n}=${tok}`).join('; ') });
      await send('token only in Cookie header (mutation)', { Cookie: cookieNames.map((n) => `${n}=${tok}`).join('; '), Origin: EVIL, Referer: `${EVIL}/x` }, mutation.path, mutation.method, mutation.body);
      await send('token in query string', {}, `/api/auth/me?access_token=${tok}&token=${tok}`);
      await send('Basic scheme', { Authorization: `Basic ${Buffer.from(`x:${tok}`).toString('base64')}` });
      await send('Bearer with empty token', { Authorization: 'Bearer ' });
      await send('token in a custom header', { 'X-Access-Token': tok, 'X-Auth-Token': tok });
      const legit = await send('bearer header (control)', { Authorization: `Bearer ${tok}` });
      const rejected = attempts.filter((a) => a.label !== 'bearer header (control)'); const bad = rejected.filter((a) => a.status !== 401);
      recordEvidence(`TC-47-${c}-01`, { evidence_class: 'isolated integration (raw HTTP; source map in preflight PF-02)', request: { classes: rows.map((r) => r.label), alternativeTransports: attempts.map((a) => a.label), mutationRoute: `${mutation.method} ${mutation.path}` },
        response: { setCookieOnAnyResponse: setCookies, rows, alternativeTransportResults: attempts, acceptedOnlyBearerHeader: bad.length === 0 && legit.status === 200 },
        checks: ['no response of the portal (shell, API, 401, 404, authenticated) sets a cookie', 'a valid token supplied as a Cookie (under common names), in the query string, in custom headers or with a non-Bearer scheme is rejected with 401, including for the state-changing route and with a hostile Origin/Referer', 'only the explicit Authorization: Bearer header authenticates (positive control 200)', 'therefore a browser cannot attach credentials ambiently to a cross-site request: classic cookie-based CSRF has nothing to ride on'],
        observations: 'The Supabase session is stored by supabase-js in localStorage (checked in the browser scenario). XSS would be the way to steal it, which the CSP (TC-45) addresses; that is a different threat from CSRF.' });
      expect(setCookies).toEqual([]); expect(bad).toEqual([]); expect(legit.status).toBe(200); expect(auth.status).toBe(200);
    }, 60000);
  }
  if (c === 'ADM') test.skip(`TC-47-ALL-NA [NOT APPLICABLE] ${S['TC-47-ALL-NA'].title}`, () => {});
});

const EP_HEADERS = ['cache-control', 'pragma', 'expires', 'vary', 'etag', 'age', 'surrogate-control'];
describe('TC-48 sensitive response caching', () => {
  {
    test(T(`TC-48-${c}-01`), async () => {
      const base = P[c].url; const rows = []; const problems = []; const tok = TOK[c].token;
      const check = async (label, path, headers = bearer(tok), expectStatus) => {
        const r = await raw(base + path, { headers }); const cc = r.headers['cache-control'] ?? null;
        rows.push({ label, path: path.replace(/\d{3,}/g, ':id'), status: r.status, cacheControl: cc, pragma: r.headers.pragma ?? null, expires: r.headers.expires ?? null, vary: r.headers.vary ?? null, etag: Boolean(r.headers.etag), setCookie: r.setCookie.length });
        if (!/\bno-store\b/i.test(cc ?? '')) problems.push(`${label} ${path}: Cache-Control ${cc}`);
        if (expectStatus && r.status !== expectStatus) problems.push(`${label} ${path}: expected ${expectStatus} got ${r.status}`);
        return r;
      };
      for (const p of GETS[c]) await check('authenticated', p, bearer(tok), 200);
      // id-based lists: first section of the teacher / first row where available
      if (c === 'LEC' || c === 'LAB') { const kind = c === 'LEC' ? 'lecture-sections' : 'lab-sections'; const mine = json(await raw(`${base}/api/${kind}/mine`, { headers: bearer(tok) })); const id = (mine?.sections ?? mine?.lectureSections ?? mine?.labSections ?? Object.values(mine ?? {}).find(Array.isArray))?.[0]?.lectureSectionId ?? (Object.values(mine ?? {}).find(Array.isArray))?.[0]?.labSectionId ?? (Object.values(mine ?? {}).find(Array.isArray))?.[0]?.sectionId ?? (Object.values(mine ?? {}).find(Array.isArray))?.[0]?.id; if (id) { await check('authenticated (personal data of students)', `/api/${kind}/${id}/students`, bearer(tok), 200); await check('authenticated', `/api/${kind}/${id}/materials`, bearer(tok), 200); } else problems.push('no section id found for id-based endpoints'); }
      if (c === 'STU') { const enr = json(await raw(`${base}/api/enrollments/me`, { headers: bearer(tok) })); const rows = Object.values(enr ?? {}).find(Array.isArray) ?? []; const id = rows[0]?.courseId ?? rows[0]?.course?.courseId ?? rows[0]?.id; if (id) { await check('authenticated (course data)', `/api/courses/${id}`, bearer(tok), 200); await check('authenticated (course materials)', `/api/courses/${id}/materials`, bearer(tok), 200); } else problems.push('no course id found for id-based endpoints'); }
      await check('401 no token', PROTECTED[c], {}, 401); await check('401 bad token', PROTECTED[c], { Authorization: 'Bearer not.a.token' }, 401); await check('404 unknown', '/api/does-not-exist', bearer(tok), 404);
      await check('400 invalid id', c === 'STU' ? '/api/courses/abc' : c === 'ADM' ? '/api/users/abc' : `/api/${c === 'LEC' ? 'lecture' : 'lab'}-sections/abc`, bearer(tok)); await check('download of an unknown file', '/api/materials/999999999/download', bearer(tok));
      const oa = ctx.account(c === 'STU' ? ACCT.LEC : ACCT.STU); let os = await ctx.signIn(oa.email, oa.password); if (os.status === 429) { await sleep(65000); os = await ctx.signIn(oa.email, oa.password); } const other = os.body?.access_token; await check('403/401 token of another portal', PROTECTED[c], bearer(other)); if (other) await ctx.signOut(other).catch(() => {});
      recordEvidence(`TC-48-${c}-01`, { evidence_class: 'isolated integration (raw HTTP; real backend NODE_ENV=production)', request: { classes: rows.map((r) => r.label), role: c, requests: rows.length }, response: { problems, rows, headersInspected: EP_HEADERS },
        checks: ['every API response class reachable by the role (profile / personal data / academic or administrative lists / errors / unknown download) carries Cache-Control: no-store', 'no ETag-based revalidation and no Set-Cookie on those responses is reported in rows'],
        observations: 'Pragma/Expires are not sent (HTTP/1.0 caches); Cache-Control: no-store is sufficient for current browsers and shared caches. Vary is recorded per response.' });
      expect(problems).toEqual([]);
    }, 120000);

    test(T(`TC-48-${c}-02`), async () => {
      const base = P[c].url; const rows = []; const problems = []; const tokenString = TOK[c].token;
      const shell = await raw(`${base}/`); const asset = /\/assets\/[^"']+\.js/.exec(shell.text)?.[0];
      const targets = ['/', '/login', ...(asset ? [asset] : [])];
      for (const t of targets) {
        const r = await raw(base + t); const cc = r.headers['cache-control'] ?? null; const maxAge = Number(/max-age=(\d+)/.exec(cc ?? '')?.[1] ?? 0);
        const personal = [TOK[c].email, tokenString, cfg.env.TEST_SEED_PASSWORD].filter((x) => x && r.text.includes(x)).map(() => 'user-specific value').concat((r.text.match(/eyJ[\w-]{20,}\.[\w-]{20,}\.[\w-]{10,}/g) ?? []).filter((j) => { try { return JSON.parse(Buffer.from(j.split('.')[1], 'base64url').toString()).role !== 'anon'; } catch { return true; } }).map(() => 'JWT-shaped string whose role is not the public anon role'));
        rows.push({ path: t.replace(/-[\w]{6,}\./, '-<hash>.'), status: r.status, cacheControl: cc, etag: Boolean(r.headers.etag), setCookie: r.setCookie.length, personalDataInBody: personal });
        if (t !== asset && maxAge > 0) problems.push(`${t}: HTML cached for ${maxAge}s`);
        if (personal.length) problems.push(`${t}: user-specific text ${personal}`);
        if (r.setCookie.length) problems.push(`${t}: Set-Cookie`);
      }
      recordEvidence(`TC-48-${c}-02`, { evidence_class: 'isolated integration (raw HTTP; real backend serves the portal dist)', request: { paths: ['/', '/login', 'first JS asset'] }, response: { rows, problems },
        checks: ['the HTML shell is not cached for a period (max-age 0, revalidated with an ETag) and contains no user-specific data, token or cookie', 'static assets are public build output; their cache policy is assessed separately from sensitive API responses and is not required to be no-store'],
        observations: 'Assets are served with express.static defaults (max-age 0 + ETag): safe, only less efficient than hashed immutable caching; not a security finding.' });
      expect(problems).toEqual([]);
    }, 60000);
  }
});

// ---------- TC-49 ----------
const tooLong = 'A'.repeat(5000);
function battery(code, tok) {
  const base = (p) => p; const sec = code === 'ADM' ? '/api/users' : code === 'STU' ? '/api/enrollments/me' : '/api/lecture-sections';
  const idRoute = code === 'ADM' ? '/api/users/' : code === 'STU' ? '/api/courses/' : code === 'LEC' ? '/api/lecture-sections/' : '/api/lab-sections/';
  const mut = code === 'ADM' ? ['POST', '/api/semesters'] : ['PATCH', '/api/profile'];
  const B = (extra = {}) => ({ 'content-type': 'application/json', ...bearer(tok), ...extra });
  const list = [
    ['no token', 'GET', PROTECTED[code], {}], ['garbage token', 'GET', PROTECTED[code], { Authorization: 'Bearer garbage' }],
    ['unsigned (alg none) token', 'GET', PROTECTED[code], { Authorization: 'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxMjM0NTY3ODkwIiwicm9sZSI6ImFkbWluIn0.' }],
    ['malformed JSON body', mut[0], mut[1], B(), '{"phoneNumber":'], ['JSON array instead of object', mut[0], mut[1], B(), '[1,2,3]'], ['JSON null body', mut[0], mut[1], B(), 'null'],
    ['wrong content type', mut[0], mut[1], B({ 'content-type': 'text/plain' }), 'phoneNumber=1'], ['oversized body (200 KB)', mut[0], mut[1], B(), JSON.stringify({ phoneNumber: 'x'.repeat(200000) })],
    ['type confusion (object where text expected)', mut[0], mut[1], B(), JSON.stringify(code === 'ADM' ? { name: { $ne: 1 }, startDate: [], endDate: {} } : { phoneNumber: { $gt: '' } })],
    ['SQL-like text in a field', mut[0], mut[1], B(), JSON.stringify(code === 'ADM' ? { name: "x'; DROP TABLE semesters;--", startDate: 'bad', endDate: 'bad' } : { phoneNumber: "1'; DROP TABLE users;--" })],
    ['overlong text field', mut[0], mut[1], B(), JSON.stringify(code === 'ADM' ? { name: tooLong, startDate: '2031-01-01', endDate: '2031-06-01' } : { phoneNumber: tooLong })],
    ['invalid date', 'POST', code === 'ADM' ? '/api/semesters' : mut[1], B(), JSON.stringify({ name: 'g06', startDate: '2031-02-31', endDate: 'x' })],
    ...['abc', '-1', '0', '99999999999999999999', "1;DROP TABLE users", "1' OR '1'='1", '%00', tooLong, '..%2f..%2fetc%2fpasswd', '..\\..\\windows\\win.ini', '%F0%9F%92%A5'].map((v) => [`invalid id "${v.slice(0, 22)}"`, 'GET', `${idRoute}${v}`, B()]),
    ['malformed percent-encoding in the URL', 'GET', '/api/%E0%A4%A', B()], ['malformed percent-encoding in a non-API (SPA/static) path', 'GET', '/%E0%A4%A', {}], ['malformed percent-encoding in an asset path', 'GET', '/assets/%E0%A4%A', {}], ['unknown API route', 'GET', '/api/does-not-exist', B()], ['wrong method on a GET route', 'DELETE', '/api/auth/me', B()],
    ['SQL-like query string', 'GET', `${sec}?search=${encodeURIComponent("' OR 1=1--")}&limit=-1&offset=abc&x[]=1&x[a]=b`, B()], ['path traversal in the URL', 'GET', '/api/../../etc/passwd', B()],
    ['very long URL', 'GET', `/api/${'a'.repeat(9000)}`, B()], ['HEAD on API', 'HEAD', PROTECTED[code], B()],
  ];
  return list.map(([label, method, path, headers, body]) => ({ label, method, path, headers, body }));
}
async function runBattery(code, base, tok) {
  const rows = []; const leaks = []; const serverErrors = [];
  for (const c of battery(code, tok)) {
    let r; try { r = await raw(base + c.path, { method: c.method, headers: c.headers, body: c.body }); } catch (e) { r = { status: 0, headers: {}, text: String(e.message), setCookie: [] }; }
    // Successful (2xx) responses carry legitimate application data (any text, e.g. course descriptions): only headers and the configured secret values are checked there; error responses are scanned in full
    const ok2xx = r.status >= 200 && r.status < 300; const found = ok2xx ? [...leakScan('', r.headers, []), ...SECRETS().filter((x) => x && String(x).length > 8 && r.text.includes(x)).map(() => 'configured secret value')] : leakScan(r.text, r.headers, SECRETS()); const body = json(r);
    rows.push({ case: c.label, method: c.method, status: r.status, message: typeof body?.message === 'string' ? body.message.slice(0, 80) : (r.text.length ? `(non-JSON ${r.text.length}b)` : '(empty)'), leak: found });
    if (found.length) leaks.push(`${c.label}: ${found.join(', ')}`);
    if (r.status >= 500 || r.status === 0) serverErrors.push(`${c.label}: ${r.status} ${typeof body?.message === 'string' ? body.message : ''}`);
  }
  return { rows, leaks, serverErrors };
}
describe('TC-49 error disclosure', () => {
  {
    test(T(`TC-49-${c}-01`), async () => {
      const x = await runBattery(c, P[c].url, TOK[c].token);
      recordEvidence(`TC-49-${c}-01`, { evidence_class: 'isolated integration (raw HTTP, real backend NODE_ENV=production)', request: { cases: x.rows.map((r) => r.case) }, response: { statuses: summary(x.rows.map((r) => ({ s: String(r.status) })), 's'), leaks: x.leaks, serverErrors: x.serverErrors, rows: x.rows },
        checks: ['no stack trace, SQL/database text, file path, secret/token, internal network detail or implementation detail (checked in body and headers, including the configured secret values) in any response', 'every client-error input answers with a controlled 4xx and a generic message; a 5xx for such input is reported as a server error'], observations: 'Detailed diagnostics exist only in the sanitized server log (error.middleware logSafe).' });
      expect(x.leaks).toEqual([]); expect(x.serverErrors).toEqual([]);
      // regression guard for the framework-4xx mapping: the specific messages of the existing handlers are unchanged
      expect(x.rows.find((r) => r.case.startsWith('oversized body')).message).toBe('The request is too large.'); expect(x.rows.find((r) => r.case === 'malformed JSON body').message).toBe('Invalid JSON body.'); expect(x.rows.find((r) => r.case.startsWith('malformed percent-encoding in a non-API')).status).toBe(400);
    }, 180000);
    test(T(`TC-49-${c}-02`), async () => {
      const p = await start(c, { cfg, label: 'dev', nodeEnv: 'development' });
      try {
        const tok = (await signIn(ctx, p, c)).token; const x = await runBattery(c, p.url, tok);
        const dup = c === 'ADM' ? await (async () => { const name = `G06-${rid()}`; const body = JSON.stringify({ name, startDate: '2031-01-01', endDate: '2031-06-01' }); const H = { 'content-type': 'application/json', ...bearer(tok) }; const a = await raw(`${p.url}/api/semesters`, { method: 'POST', headers: H, body }); const b = await raw(`${p.url}/api/semesters`, { method: 'POST', headers: H, body }); return { first: a.status, duplicate: { status: b.status, message: json(b)?.message, leak: leakScan(b.text, b.headers, SECRETS()) } }; })() : null;
        recordEvidence(`TC-49-${c}-02`, { evidence_class: 'isolated integration (raw HTTP, real backend NODE_ENV=development)', request: { mode: 'development', cases: x.rows.length }, response: { statuses: summary(x.rows.map((r) => ({ s: String(r.status) })), 's'), leaks: x.leaks, serverErrors: x.serverErrors, ...(dup ? { databaseConstraintError: dup } : {}) },
          checks: ['the same battery leaks nothing in development mode either: the error body does not depend on NODE_ENV', ...(dup ? ['a database unique-constraint violation (duplicate semester) returns the mapped friendly 409 message without the constraint name or SQL text'] : [])] });
        expect(x.leaks).toEqual([]); expect(x.serverErrors).toEqual([]); if (dup) { expect(dup.duplicate.status).toBe(409); expect(dup.duplicate.leak).toEqual([]); }
      } finally { await p.stop(); }
    }, 240000);
  }
});

});
