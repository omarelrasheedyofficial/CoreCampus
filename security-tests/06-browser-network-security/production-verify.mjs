// PRODUCTION verification for Group 06: SAFE, LOW-VOLUME, READ-ONLY requests only (~16 per portal, 300 ms apart):
//   GET / , GET /login, GET first JS asset, GET /api/health, OPTIONS /api/profile (preflight), GET http://<host>/ (redirect check, not followed),
//   unauthenticated GET /api/auth/me (no token / bogus token / bogus cookie), GET unknown route, two malformed-URL GETs.
// NO token, NO credentials, NO login attempt, NO POST/PUT/PATCH/DELETE, NO upload, NO brute force. Nothing in production is created, changed or deleted.
// Records PRODUCTION scenarios (TC-43..TC-49-PROD-ALL-01) in a normalized run, separate from the isolated-environment scenarios.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { buildScenarios } from '../shared/config/group06-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../shared/reporting/normalize.mjs';

const ORIGINS = { ADM: 'https://campuscore-admin-production.up.railway.app', STU: 'https://campuscore-student-production.up.railway.app', LEC: 'https://campuscore-lecturer-production.up.railway.app', LAB: 'https://campuscore-lab-teacher-production.up.railway.app' };
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G06`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '06-browser-network-security/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
process.env.SECURITY_EVIDENCE_DIR = rawDir;
const { recordEvidence, parseCsp, leakScan } = await import('./lib/g06.mjs');
fs.writeFileSync(path.join(WORKSPACE, '06-browser-network-security/production-origins.json'), JSON.stringify(ORIGINS, null, 2));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let requests = 0; const log = [];
async function req(url, { method = 'GET', headers = {} } = {}) {
  if (!['GET', 'OPTIONS'].includes(method)) throw new Error('only GET/OPTIONS are allowed in production');
  await sleep(300); requests++;
  try {
    const r = await fetch(url, { method, headers: { 'user-agent': 'campuscore-security-verification/1.0 (read-only)', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const text = await r.text(); const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
    log.push({ method, url: url.replace(/^(https?:\/\/[^/]+).*/, '$1') + new URL(url).pathname.slice(0, 40), status: r.status });
    return { status: r.status, headers: h, text, setCookie: r.headers.getSetCookie?.() ?? [] };
  } catch (e) { log.push({ method, url: new URL(url).pathname.slice(0, 40), error: String(e.cause?.code ?? e.name) }); return { status: 0, headers: {}, text: '', setCookie: [], error: String(e.cause?.code ?? e.message).slice(0, 80) }; }
}
const EVIL = 'https://evil.example';
const data = {};
for (const [c, o] of Object.entries(ORIGINS)) {
  const d = data[c] = {};
  d.shell = await req(`${o}/`); d.login = await req(`${o}/login`);
  const asset = /\/assets\/[^"']+\.js/.exec(d.shell.text)?.[0]; d.assetPath = asset ? asset.replace(/-[\w-]{6,}\./, '-<hash>.') : null; d.asset = asset ? await req(o + asset) : null;
  d.health = await req(`${o}/api/health`); d.healthEvil = await req(`${o}/api/health`, { headers: { Origin: EVIL } }); d.healthOwn = await req(`${o}/api/health`, { headers: { Origin: o } });
  const pre = (origin) => req(`${o}/api/profile`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  d.preEvil = await pre(EVIL); d.preNull = await pre('null'); d.preOwn = await pre(o);
  d.http = await req(o.replace('https://', 'http://') + '/');
  d.me = await req(`${o}/api/auth/me`); d.meBad = await req(`${o}/api/auth/me`, { headers: { Authorization: 'Bearer not.a.real.token' } }); d.meCookie = await req(`${o}/api/auth/me`, { headers: { Cookie: 'sb-access-token=not.a.real.token; access_token=not.a.real.token' } });
  d.unknown = await req(`${o}/api/does-not-exist`); d.malformed = await req(`${o}/api/%E0%A4%A`); d.traversal = await req(`${o}/api/..%2f..%2fetc%2fpasswd`);
}
const hd = (r, k) => r.headers[k] ?? null;
const per = (fn) => Object.fromEntries(Object.keys(ORIGINS).map((c) => [c, fn(data[c], ORIGINS[c])]));
const ok = (rows) => Object.values(rows).every((r) => r.problems.length === 0);
const results = {};

results['TC-43-PROD-ALL-01'] = per((d, o) => { const problems = []; const probes = { evilGet: d.healthEvil, evilPreflight: d.preEvil, nullPreflight: d.preNull };
  for (const [k, r] of Object.entries(probes)) { const a = hd(r, 'access-control-allow-origin'); if (a === '*' || a === EVIL || a === 'null') problems.push(`${k}: ACAO ${a}`); if (hd(r, 'access-control-allow-credentials')) problems.push(`${k}: credentials header`); }
  if (d.preEvil.status === 0) problems.push('preflight request failed');
  return { requests: ['GET /api/health (Origin evil.example)', 'GET /api/health (Origin own)', 'OPTIONS /api/profile (evil, null, own)'], healthStatus: d.health.status, evilOrigin: { acao: hd(d.healthEvil, 'access-control-allow-origin'), acac: hd(d.healthEvil, 'access-control-allow-credentials'), vary: hd(d.healthEvil, 'vary') }, evilPreflight: { status: d.preEvil.status, acao: hd(d.preEvil, 'access-control-allow-origin'), acam: hd(d.preEvil, 'access-control-allow-methods') }, nullPreflight: { status: d.preNull.status, acao: hd(d.preNull, 'access-control-allow-origin') }, ownOrigin: { acao: hd(d.healthOwn, 'access-control-allow-origin'), acac: hd(d.healthOwn, 'access-control-allow-credentials'), preflightAcao: hd(d.preOwn, 'access-control-allow-origin') }, interpretation: hd(d.healthOwn, 'access-control-allow-origin') ? 'CLIENT_URL is set: the configured origin is echoed' : 'no Access-Control-* header for the own origin: cross-origin access disabled (CLIENT_URL unset); the single-origin deployment serves the SPA and the API from the same origin so it does not need CORS', problems }; });

results['TC-44-PROD-ALL-01'] = per((d, o) => { const problems = []; const hsts = hd(d.shell, 'strict-transport-security'); const maxAge = Number(/max-age=(\d+)/i.exec(hsts ?? '')?.[1] ?? 0);
  if (!o.startsWith('https://')) problems.push('origin is not https'); if (d.shell.status !== 200) problems.push(`GET / status ${d.shell.status} (TLS connection ${d.shell.error ?? 'ok'})`);
  if (!hsts || maxAge < 15552000) problems.push(`HSTS ${hsts}`);
  const loc = hd(d.http, 'location'); if (!(d.http.status >= 300 && d.http.status < 400 && /^https:\/\//i.test(loc ?? ''))) problems.push(`plain-http request answered ${d.http.status} ${loc ?? ''} (no redirect to https)`);
  if (hd(d.shell, 'x-powered-by')) problems.push('x-powered-by');
  return { tlsHandshakeAndCertificateAccepted: d.shell.status > 0, shellStatus: d.shell.status, hsts, maxAgeDays: Math.round(maxAge / 86400), includeSubDomains: /includeSubDomains/i.test(hsts ?? ''), preload: /preload/i.test(hsts ?? ''), httpRequest: { status: d.http.status, redirectsToHttps: /^https:\/\//i.test(loc ?? ''), location: (loc ?? '').replace(/^(https?:\/\/[^/]+).*/, '$1/…') }, hstsOnApi: hd(d.health, 'strict-transport-security') ? true : false, upgradeInsecureRequests: 'upgrade-insecure-requests' in parseCsp(hd(d.shell, 'content-security-policy')), poweredBy: hd(d.shell, 'x-powered-by'), server: hd(d.shell, 'server'), problems }; });

results['TC-45-PROD-ALL-01'] = per((d) => { const problems = []; const pages = { '/': d.shell, '/login': d.login, '/api/health': d.health, '401': d.me, '404': d.unknown }; const out = {};
  for (const [k, r] of Object.entries(pages)) { const csp = parseCsp(hd(r, 'content-security-policy')); out[k] = { status: r.status, enforcing: Boolean(hd(r, 'content-security-policy')), reportOnly: hd(r, 'content-security-policy-report-only') };
    if (!hd(r, 'content-security-policy')) { problems.push(`${k}: no CSP`); continue; } if (hd(r, 'content-security-policy-report-only')) problems.push(`${k}: report-only header`);
    const one = (dir, v) => { if ((csp[dir] ?? []).join(' ') !== v) problems.push(`${k}: ${dir} = ${(csp[dir] ?? ['(absent)']).join(' ')}`); };
    one('default-src', "'self'"); one('script-src', "'self'"); one('object-src', "'none'"); one('base-uri', "'self'"); one('form-action', "'self'"); one('frame-ancestors', "'none'");
    if ((csp['style-src'] ?? []).some((v) => /unsafe|\*/.test(v))) problems.push(`${k}: style-src permissive`); if (!(csp['connect-src'] ?? []).includes("'self'") || (csp['connect-src'] ?? []).some((v) => v === '*' || /^https?:$/.test(v))) problems.push(`${k}: connect-src`); if (!('upgrade-insecure-requests' in csp)) problems.push(`${k}: upgrade-insecure-requests`); }
  const csp = parseCsp(hd(d.shell, 'content-security-policy')); return { perPath: out, shellPolicy: { ...csp, 'connect-src': (csp['connect-src'] ?? []).map((v) => v.replace(/^https:\/\/[a-z0-9]{12,}\.supabase\.co$/, 'https://<production-project>.supabase.co')) }, problems }; });

results['TC-46-PROD-ALL-01'] = per((d) => { const problems = []; const pages = { '/': d.shell, '/login': d.login, '/api/health': d.health, '401': d.me }; const rows = {};
  for (const [k, r] of Object.entries(pages)) { const fa = parseCsp(hd(r, 'content-security-policy'))['frame-ancestors'] ?? null; const xfo = hd(r, 'x-frame-options'); rows[k] = { status: r.status, frameAncestors: fa, xFrameOptions: xfo }; if ((fa ?? []).join(' ') !== "'none'") problems.push(`${k}: frame-ancestors ${fa}`); if (!/^(DENY|SAMEORIGIN)$/i.test(xfo ?? '')) problems.push(`${k}: X-Frame-Options ${xfo}`); }
  return { rows, problems }; });

results['TC-47-PROD-ALL-01'] = per((d) => { const problems = []; const all = { shell: d.shell, login: d.login, health: d.health, me: d.me, meBad: d.meBad, meCookie: d.meCookie, unknown: d.unknown, ...(d.asset ? { asset: d.asset } : {}) };
  const cookies = Object.entries(all).filter(([, r]) => r.setCookie.length).map(([k, r]) => `${k}: ${r.setCookie.length}`); if (cookies.length) problems.push(`Set-Cookie on ${cookies}`);
  for (const k of ['me', 'meBad', 'meCookie']) if (all[k].status !== 401) problems.push(`${k}: expected 401, got ${all[k].status}`);
  return { responsesChecked: Object.keys(all).length, setCookieResponses: cookies, noToken: d.me.status, bogusBearer: d.meBad.status, bogusCookieOnly: d.meCookie.status, note: 'no credentials of any kind were used; state-changing CSRF attempts are NOT sent to production (isolated test environment only)', problems }; });

results['TC-48-PROD-ALL-01'] = per((d) => { const problems = []; const maxAge = Number(/max-age=(\d+)/.exec(hd(d.shell, 'cache-control') ?? '')?.[1] ?? 0); if (maxAge > 0) problems.push(`shell max-age ${maxAge}`);
  const rows = { shell: [d.shell.status, hd(d.shell, 'cache-control')], login: [d.login.status, hd(d.login, 'cache-control')], '401 no token': [d.me.status, hd(d.me, 'cache-control')], '401 bad token': [d.meBad.status, hd(d.meBad, 'cache-control')], '404': [d.unknown.status, hd(d.unknown, 'cache-control')], health: [d.health.status, hd(d.health, 'cache-control')] };
  for (const k of ['401 no token', '401 bad token', '404', 'health']) if (!/no-store/i.test(rows[k][1] ?? '')) problems.push(`${k}: Cache-Control ${rows[k][1]}`);
  return { rows, shellEtag: Boolean(hd(d.shell, 'etag')), assetCacheControl: d.asset ? hd(d.asset, 'cache-control') : null, note: 'authenticated sensitive responses are NOT requested in production (no token); they are verified in the isolated test environment (TC-48-*-01)', problems }; });

results['TC-49-PROD-ALL-01'] = per((d) => { const problems = []; const cases = { 'no token': d.me, 'bogus bearer': d.meBad, 'bogus cookie only': d.meCookie, 'unknown route': d.unknown, 'malformed percent-encoding': d.malformed, 'encoded traversal': d.traversal }; const rows = [];
  for (const [k, r] of Object.entries(cases)) { const ok2 = r.status >= 200 && r.status < 300; const leaks = ok2 ? leakScan('', r.headers, []) : leakScan(r.text, r.headers, []); let msg = null; try { msg = JSON.parse(r.text).message?.slice(0, 70) ?? null; } catch { /* html or empty */ } rows.push({ case: k, status: r.status, message: msg, leaks }); if (leaks.length) problems.push(`${k}: ${leaks}`); if (r.status >= 500 || r.status === 0) problems.push(`${k}: status ${r.status}`); }
  return { rows, problems }; });

const registry = Object.fromEntries(Object.entries(buildScenarios()).filter(([id]) => /-PROD-ALL-01$/.test(id))); const items = []; const evidenceOfRun = {};
for (const [id, rows] of Object.entries(results)) {
  const pass = ok(rows); const problems = Object.fromEntries(Object.entries(rows).filter(([, r]) => r.problems.length).map(([c, r]) => [c, r.problems]));
  recordEvidence(id, { evidence_class: 'PRODUCTION read-only (GET/OPTIONS only; no token, no credentials, no mutation)', request: { origins: Object.fromEntries(Object.entries(ORIGINS).map(([c, o]) => [c, o])), requestsToProductionInThisRun: requests, userAgent: 'campuscore-security-verification/1.0 (read-only)' }, response: { perPortal: rows, problems }, checks: [registry[id].title], observations: 'Production result. Isolated test-environment results are recorded separately (TC-xx-<portal>-nn).' });
  items.push({ runner: 'production-readonly', title: `${id} ${registry[id].title}`, outcome: pass ? 'PASS' : 'FAIL', message: pass ? '' : `production verification found: ${redact(JSON.stringify(problems)).slice(0, 400)}`, file: 'production-verify.mjs' });
  console.log(id, pass ? 'PASS' : 'FAIL', pass ? '' : JSON.stringify(problems).slice(0, 500));
}
fs.writeFileSync(path.join(evRoot, 'production-requests.json'), JSON.stringify({ runId, requestCount: requests, methods: [...new Set(log.map((l) => l.method))], requests: log }, null, 2));
const records = buildRecords({ runId, groupName: '06-browser-network-security', categoryId: 'GROUP-06', registry, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).replace(/\\/g, '/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = 'PRODUCTION (Railway public origins); read-only GET/OPTIONS only; no token, no credentials, no state change; low volume';
const notes = [`PRODUCTION verification (read-only). ${requests} GET/OPTIONS requests in total (4 portals). Not part of the isolated test suite; test-environment results are unchanged.`];
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '06', group_name: '06-browser-network-security', started: startedAt, finished: new Date().toISOString(), runner_notes: notes, summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)), 'requests:', requests);
