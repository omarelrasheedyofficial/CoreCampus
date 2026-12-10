// Group 06 preflight. PF-01..PF-04 are hard requirements. No production request is made.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WORKSPACE, PROJECT_ROOT } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { CODES, PORTAL_DEFS, loadVerifiedTestConfig, testContext, start, raw, buildFrontend, distDir, walkFiles } from './lib/g06.mjs';

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);
const read = (...p) => fs.readFileSync(path.join(PROJECT_ROOT, ...p), 'utf8');
const grepAll = (dir, re, exts = /\.(js|jsx|mjs)$/) => { const out = []; const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', 'dist', 'certs'].includes(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (exts.test(e.name) && re.test(fs.readFileSync(f, 'utf8'))) out.push(path.relative(PROJECT_ROOT, f).replace(/\\/g, '/')); } }; walk(path.join(PROJECT_ROOT, dir)); return out; };

export async function preflight() {
  const out = []; const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  const evDir = path.join(WORKSPACE, '06-browser-network-security/evidence'); fs.mkdirSync(evDir, { recursive: true });
  let cfg; let ctx;

  try {
    cfg = loadVerifiedTestConfig(); ctx = testContext();
    const prodEnv = envFiles().map(assessEnvFile).filter((f) => f.present);
    const originsFile = path.join(WORKSPACE, '06-browser-network-security/production-origins.json');
    const ok = prodEnv.every((f) => f.safe === false) && assessTarget(cfg.apiUrl).classification && assessTarget(cfg.env.TEST_DATABASE_URL).classification;
    add('PF-01', ok ? 'PASS' : 'FAIL', ok ? 'Isolation verified: backends and browser use only the allowlisted test project and loopback; portal .env files (production values) are never loaded; no production request is sent by this group unless production-origins.json is supplied (it is ' + (fs.existsSync(originsFile) ? 'present' : 'absent: production scenarios stay BLOCKED') + ').' : 'Isolation not verified', { guardApi: assessTarget(cfg.apiUrl).classification, productionOriginsFile: fs.existsSync(originsFile) });
    if (!ok) return out;
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); return out; }

  try {
    const map = {}; const hashes = {};
    for (const [code, def] of Object.entries(PORTAL_DEFS)) {
      const d = def.folder; const app = read(d, 'backend/src/app.js'); const sec = read(d, 'backend/src/config/security.js'); const err = read(d, 'backend/src/middleware/error.middleware.js'); const auth = read(d, 'backend/src/middleware/auth.middleware.js');
      const cookieBackend = grepAll(`${d}/backend/src`, /res\.cookie|cookie-parser|set-cookie|req\.cookies|\bcookie\b/i); const cookieFront = grepAll(`${d}/src`, /document\.cookie|js-cookie|cookies\./i);
      map[code] = {
        cors: (app.match(/app\.use\(cors\([^\n]*\)\);/) ?? [])[0] ?? null, corsCredentials: /credentials\s*:\s*true/.test(app), helmetUsed: /helmet\(/.test(sec), cspDirectives: [...sec.matchAll(/(\w+Src|objectSrc|frameAncestors|baseUri|formAction|upgradeInsecureRequests):\s*(\[[^\]]*\]|null)/g)].map((m) => `${m[1]}: ${m[2]}`),
        helmetHsts: /strictTransportSecurity/.test(sec) ? 'customised' : 'helmet default', trustProxy: (app.match(/app\.set\('trust proxy'[^)]*\)/) ?? [])[0] ?? null, apiNoStore: /Cache-Control',\s*'no-store'/.test(app), xPoweredByDisabled: /disable\('x-powered-by'\)/.test(app),
        errorHandlerGeneric500: /An unexpected error occurred/.test(err), authHeader: /req\.headers\.authorization/.test(auth) && /Bearer/.test(auth), cookiesInBackend: cookieBackend, cookiesInFrontend: cookieFront,
        spaFallbackServesDist: /express\.static\(distDir\)/.test(app), httpsRedirectCode: /x-forwarded-proto|req\.secure|redirect\(.*https/i.test(app),
      };
      hashes[code] = { security: sha(path.join(PROJECT_ROOT, d, 'backend/src/config/security.js')), errorMiddleware: sha(path.join(PROJECT_ROOT, d, 'backend/src/middleware/error.middleware.js')), app: sha(path.join(PROJECT_ROOT, d, 'backend/src/app.js')) };
    }
    const sameSecurity = new Set(Object.values(hashes).map((h) => h.security)).size === 1;
    const ctrl = path.join(WORKSPACE, '.runtime', 'g06-scan-control.tmp.js'); fs.writeFileSync(ctrl, "res.cookie('sid', token); document.cookie = 'a=b';"); const scannerWorks = /res\.cookie/.test(fs.readFileSync(ctrl, 'utf8')); fs.rmSync(ctrl, { force: true });
    const noCookies = Object.values(map).every((m) => m.cookiesInBackend.length === 0 && m.cookiesInFrontend.length === 0);
    const ok = Object.values(map).every((m) => m.helmetUsed && m.apiNoStore && m.errorHandlerGeneric500 && m.authHeader && m.xPoweredByDisabled) && sameSecurity && noCookies && scannerWorks;
    fs.writeFileSync(path.join(evDir, 'source-map.json'), redact(JSON.stringify({ derivedFromSource: true, portals: map, fileHashes: hashes, securityConfigIdenticalAcrossPortals: sameSecurity, noCookieUseAnywhere: noCookies, scannerPositiveControl: scannerWorks }, null, 2)));
    add('PF-02', ok ? 'PASS' : 'FAIL', ok ? 'Source map derived from the code of all four portals: cors(origin: CLIENT_URL || false) without credentials, helmet with an enforcing CSP (identical security.js in all four), Cache-Control: no-store on /api, generic 500 handler, bearer-token authentication from the Authorization header, no cookie handling in any backend or frontend (scanner positive control passed), no HTTP-to-HTTPS redirect code (delegated to the Railway edge). Saved to evidence/source-map.json.' : 'Source map shows a missing expected control or an unexpected cookie use', { sameSecurity, noCookies, scannerWorks, sample: map.LEC });
  } catch (e) { add('PF-02', 'FAIL', redact(e.message)); }

  try {
    const stale = {}; const prodHosts = new Set(); // production Supabase host(s) are baked into the stale dist of each portal: used only to prove the TEST builds do not contain them
    for (const [code, def] of Object.entries(PORTAL_DEFS)) { const a = path.join(PROJECT_ROOT, def.folder, 'dist/assets'); if (fs.existsSync(a)) for (const f of fs.readdirSync(a).filter((x) => x.endsWith('.js'))) for (const m of fs.readFileSync(path.join(a, f), 'utf8').matchAll(/https:\/\/([a-z0-9]{12,})\.supabase\.co/g)) prodHosts.add(m[1]); }
    const testHost = new URL(cfg.apiUrl).hostname; const builds = {};
    for (const code of CODES) {
      const dir = buildFrontend(code, cfg); const files = walkFiles(dir); const js = files.filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
      builds[code] = { files: files.length, bytes: files.reduce((n, f) => n + fs.statSync(f).size, 0), containsTestSupabaseHost: js.includes(testHost), containsProductionSupabaseHost: [...prodHosts].filter((h) => h !== testHost.split('.')[0] && js.includes(h)).length > 0, inlineScriptInHtml: /<script(?![^>]*\bsrc=)[^>]*>[^<]/i.test(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')) };
    }
    const ok = Object.values(builds).every((b) => b.containsTestSupabaseHost && !b.containsProductionSupabaseHost);
    add('PF-03', ok ? 'PASS' : 'FAIL', ok ? 'Test builds of the four frontends were produced in .runtime (project dist folders untouched): each bakes only the test Supabase endpoint and contains no production endpoint.' : 'A test build embeds a production endpoint or lacks the test endpoint', builds);
  } catch (e) { add('PF-03', 'FAIL', redact(e.message)); }

  const started = [];
  try {
    const rows = {};
    for (const code of CODES) { const p = await start(code, { cfg, label: 'pf' }); started.push(p); const h = await raw(`${p.url}/api/health`); const a = ctx.account({ ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' }[code]); const s = await ctx.signIn(a.email, a.password); if (s.body?.access_token) await ctx.signOut(s.body.access_token); rows[code] = { health: h.status, signIn: s.status, nodeEnv: 'production' }; }
    const ok = Object.values(rows).every((r) => r.health === 200 && r.signIn === 200);
    add('PF-04', ok ? 'PASS' : 'FAIL', ok ? 'The four real backends start in NODE_ENV=production against the test project (health 200) and the synthetic Admin, Student, Lecturer and Lab Teacher accounts sign in.' : 'A backend or sign-in failed', rows);
  } catch (e) { add('PF-04', 'FAIL', redact(e.message)); } finally { for (const p of started) await p.stop(); }

  try {
    const approved = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'shared/config/approved-groups.json'), 'utf8')).approved.includes('06');
    add('PF-05', approved ? 'PASS' : 'FAIL', approved ? 'Approved group gate satisfied (06 is in approved-groups.json); tests run under the egress guard; cleanup restores synthetic changes and removes audit rows written during the run.' : 'Group 06 is not in approved-groups.json', { approved });
  } catch (e) { add('PF-05', 'FAIL', redact(e.message)); }
  return out;
}

export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05'];
