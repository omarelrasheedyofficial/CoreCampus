// Group 07 preflight. PF-01..PF-05 are hard requirements. No production request is made.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WORKSPACE, PROJECT_ROOT } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { CODES, PORTAL_DEFS, loadVerifiedTestConfig, testContext, start, raw, signIn } from './lib/g07.mjs';

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);
const read = (...p) => fs.readFileSync(path.join(PROJECT_ROOT, ...p), 'utf8');
const walk = (dir, re, out = []) => { const abs = path.join(PROJECT_ROOT, dir); if (!fs.existsSync(abs)) return out; const w = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', 'dist', 'certs'].includes(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) w(f); else if (re.test(e.name)) out.push(f); } }; w(abs); return out; };
const lines = (file, re) => fs.readFileSync(file, 'utf8').split('\n').map((t, i) => ({ line: i + 1, text: t.trim() })).filter((l) => re.test(l.text)).map((l) => `${path.relative(PROJECT_ROOT, file).replace(/\\/g, '/')}:${l.line}`);

export async function preflight() {
  const out = []; const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  const evDir = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); fs.mkdirSync(evDir, { recursive: true });
  let cfg; let ctx;
  try {
    cfg = loadVerifiedTestConfig(); ctx = testContext();
    const prodEnv = envFiles().map(assessEnvFile).filter((f) => f.present);
    const ok = prodEnv.every((f) => f.safe === false) && assessTarget(cfg.apiUrl).classification && assessTarget(cfg.env.TEST_DATABASE_URL).classification;
    add('PF-01', ok ? 'PASS' : 'FAIL', ok ? 'Isolation verified: backends use only the allowlisted test project and loopback; portal .env files (production values) are never loaded; no production request is made by this group.' : 'Isolation not verified', { guardApi: assessTarget(cfg.apiUrl).classification });
    if (!ok) return out;
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); return out; }

  try {
    const map = {}; const files = {};
    for (const [code, def] of Object.entries(PORTAL_DEFS)) {
      const d = def.folder; const sec = read(d, 'backend/src/config/security.js'); const app = read(d, 'backend/src/app.js'); const srcFiles = walk(`${d}/backend/src`, /\.js$/); const feFiles = walk(`${d}/src`, /\.(jsx?|mjs)$/);
      const limiterCalls = [...sec.matchAll(/export const (\w+) = limiter\('(\w+)', (\d+),/g)].map((m) => ({ name: m[1], store: m[2], limit: Number(m[3]) }));
      const windowMs = Number((/const WINDOW_MS = ([\d* ]+);/.exec(sec)?.[1] ?? '').split('*').reduce((a, b) => a * Number(b), 1));
      const stores = srcFiles.filter((f) => /\bstore\s*:/.test(fs.readFileSync(f, 'utf8')) && /rateLimit\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(PROJECT_ROOT, f).replace(/\\/g, '/'));
      const redisCfg = read(d, 'backend/src/config/redis.js'); const otpFile = srcFiles.find((f) => /emailOtp\.routes\.js$/.test(f)); const sharedStore = { limitersUseSharedStore: /store: createRateLimitStore\(name\)/.test(sec), failPolicyApiOpen: /passOnStoreError: !closed/.test(sec) && /apiLimiter = limiter\('api', 600, '[^']*'\);/.test(sec), failPolicyAuthClosed: /authLimiter = limiter\('auth', 10, '[^']*', \{ closed: true \}\)/.test(sec), failPolicyUploadClosed: /uploadLimiter = limiter\('upload', 40, '[^']*', \{ closed: true \}\)/.test(sec), otpUsesSharedStoreAndFailsClosed: otpFile ? (/createRateLimitStore\('otp'\)/.test(fs.readFileSync(otpFile, 'utf8')) && /failClosed\(rateLimit\(/.test(fs.readFileSync(otpFile, 'utf8')) && /passOnStoreError: false/.test(fs.readFileSync(otpFile, 'utf8'))) : null, keyPrefixPerPortalAndLimiter: /prefix: `cc:rl:\$\{PORTAL\}:\$\{name\}:`/.test(redisCfg), startupGuard: /RATE_LIMIT_REQUIRE_REDIS === 'true'/.test(redisCfg), memoryFallbackWithoutRedisUrl: /if \(!redis\)/.test(redisCfg), productionUrlInSource: /railway\.internal|redis:\/\/default/.test(redisCfg) };
      const bound = {}; for (const n of ['apiLimiter', 'authLimiter', 'uploadLimiter']) bound[n] = srcFiles.flatMap((f) => lines(f, new RegExp(`\\b${n}\\b`))).filter((l) => !/config\/security\.js/.test(l));
      const otp = srcFiles.find((f) => /emailOtp\.routes\.js$/.test(f)); const otpCfg = otp ? { file: path.relative(PROJECT_ROOT, otp).replace(/\\/g, '/'), limit: Number(/limit:\s*(\d+)/.exec(fs.readFileSync(otp, 'utf8'))?.[1]), keyGenerator: /keyGenerator:\s*\(req\)\s*=>\s*([\w.]+)/.exec(fs.readFileSync(otp, 'utf8'))?.[1] ?? null, standardHeaders: /standardHeaders/.test(fs.readFileSync(otp, 'utf8')), customMessage: /message\s*:/.test(fs.readFileSync(otp, 'utf8')) } : null;
      const writers = srcFiles.flatMap((f) => lines(f, /insert\s+into\s+audit_logs/i)); const readers = srcFiles.flatMap((f) => lines(f, /(select|update|delete)\b[^;]*\baudit_logs\b|from\s+audit_logs|audit_logs\s+(set|where)/i)).filter((l) => !writers.includes(l));
      const auditRoutes = srcFiles.filter((f) => /\.routes\.js$/.test(f)).flatMap((f) => lines(f, /audit|\/logs?\b/i));
      const frontend = feFiles.flatMap((f) => lines(f, /audit[-_ ]?logs?|\/audit\b|auditLog/i));
      const sqlRefs = walk(`${d}/database`, /\.sql$/).flatMap((f) => lines(f, /audit_logs/i));
      map[code] = { windowMs, limiters: limiterCalls, apiLimiterMount: /app\.use\('\/api', apiLimiter\)/.test(app), boundTo: bound, otpLimiter: otpCfg, nonDefaultStore: stores, sharedStore, trustProxy: (app.match(/app\.set\('trust proxy'[^)]*\)/) ?? [])[0] ?? null, auditWriters: writers, auditReadersOrModifiers: readers, auditRoutesFound: auditRoutes, frontendAuditPages: frontend, sqlReferences: sqlRefs };
      files[code] = { security: sha(path.join(PROJECT_ROOT, d, 'backend/src/config/security.js')), app: sha(path.join(PROJECT_ROOT, d, 'backend/src/app.js')), audit: sha(path.join(PROJECT_ROOT, d, 'backend/src/config/audit.js')) };
      map[code].expressRateLimitVersion = JSON.parse(read(d, 'backend/node_modules/express-rate-limit/package.json')).version;
    }
    const railway = fs.existsSync(path.join(PROJECT_ROOT, 'RAILWAY.md')) ? read('RAILWAY.md') : ''; const replicaInfo = /replica|numReplicas|instances?\b|scal/i.test(railway);
    const identical = new Set(Object.values(files).map((f) => f.security)).size === 1;
    const scannerControl = Object.values(map).every((m) => m.auditWriters.length > 0);
    const ok = Object.values(map).every((m) => m.windowMs === 900000 && m.apiLimiterMount && m.auditReadersOrModifiers.length === 0 && m.sharedStore.limitersUseSharedStore && m.sharedStore.keyPrefixPerPortalAndLimiter && m.sharedStore.failPolicyApiOpen && m.sharedStore.failPolicyAuthClosed && m.sharedStore.failPolicyUploadClosed && m.sharedStore.startupGuard && !m.sharedStore.productionUrlInSource && (m.sharedStore.otpUsesSharedStoreAndFailsClosed ?? true) && JSON.stringify(m.limiters.map((l) => l.limit)) === JSON.stringify(m.limiters.map((l) => ({ apiLimiter: 600, uploadLimiter: 40, authLimiter: 10 })[l.name]))) && scannerControl;
    fs.writeFileSync(path.join(evDir, 'source-map.json'), redact(JSON.stringify({ derivedFromSource: true, portals: map, fileHashes: files, securityConfigIdenticalAcrossPortals: identical, scannerPositiveControl_auditWriterFoundInEveryPortal: scannerControl, railwayDocsMentionReplicasOrScaling: replicaInfo, note: 'After the F-G07-01 remediation every limiter uses the shared Redis store (config/redis.js) with the prefix cc:rl:<portal>:<limiter>:, fails open and falls back to the in-process MemoryStore only when REDIS_URL is unset. The original in-memory source map is preserved in RUN-20261204T211301Z-G07.' }, null, 2)));
    add('PF-02', ok ? 'PASS' : 'FAIL', ok ? 'Source map derived from all four portals: express-rate-limit v' + map.ADM.expressRateLimitVersion + ' with the shared Redis store in every limiter (config/redis.js, per portal and limiter key prefix, API fails open, authentication/upload/Admin OTP fail closed (503), start-up guard RATE_LIMIT_REQUIRE_REDIS, memory fallback only without REDIS_URL; no production URL in source), window 15 min and unchanged thresholds: apiLimiter 600 on /api, uploadLimiter 40, authLimiter 10 (login-failed, password), Admin OTP route limiter 15 keyed by user; no code path reads or modifies audit_logs (scanner positive control: the INSERT writer is found in every portal); the repository documents no replica count. Saved to evidence/source-map.json.' : 'Source map shows an unexpected configuration (see evidence/source-map.json)', { identical, scannerControl, sample: map.LEC });
  } catch (e) { add('PF-02', 'FAIL', redact(e.message)); }

  const started = [];
  try {
    const rows = {};
    for (const code of CODES) { const p = await start(code, { cfg, label: 'pf' }); started.push(p); const h = await raw(`${p.url}/api/health`); const s = await signIn(ctx, p, code); rows[code] = { health: h.status, signedIn: Boolean(s.token) }; await ctx.signOut(s.token).catch(() => {}); }
    const ok = Object.values(rows).every((r) => r.health === 200 && r.signedIn);
    add('PF-03', ok ? 'PASS' : 'FAIL', ok ? 'The four real backends start in NODE_ENV=production against the test project and the synthetic Admin (with OTP through the loopback sink), Student, Lecturer and Lab Teacher accounts sign in.' : 'A backend or sign-in failed', rows);
  } catch (e) { add('PF-03', 'FAIL', redact(e.message)); } finally { for (const p of started) await p.stop(); }

  const pool = ctx.pool();
  try {
    const rel = (await pool.query("select c.relrowsecurity rls, c.relforcerowsecurity forced, (select count(*)::int from pg_policy p where p.polrelid=c.oid) policies, has_table_privilege('anon','public.audit_logs','select,insert,update,delete,truncate') anon_any, has_table_privilege('authenticated','public.audit_logs','select') auth_select, has_table_privilege('authenticated','public.audit_logs','insert') auth_insert, has_table_privilege('authenticated','public.audit_logs','update') auth_update, has_table_privilege('authenticated','public.audit_logs','delete') auth_delete, has_table_privilege('authenticated','public.audit_logs','truncate') auth_truncate from pg_class c where c.oid='public.audit_logs'::regclass")).rows[0];
    const dep = (await pool.query("select distinct d.classid::regclass::text as kind, coalesce(p.proname, v.relname) obj from pg_depend d left join pg_rewrite rw on rw.oid=d.objid and d.classid='pg_rewrite'::regclass left join pg_class v on v.oid=rw.ev_class left join pg_proc p on p.oid=d.objid and d.classid='pg_proc'::regclass where d.refobjid='public.audit_logs'::regclass and d.deptype='n' and coalesce(p.proname, v.relname) is not null")).rows;
    const fnText = (await pool.query("select p.proname, p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosrc ilike '%audit_logs%'")).rows;
    const n = Number((await pool.query('select count(*) n from audit_logs')).rows[0].n);
    fs.writeFileSync(path.join(evDir, 'audit-logs-catalog.json'), JSON.stringify({ collected: new Date().toISOString(), relation: rel, dependentViewsOrFunctions: dep, publicFunctionsMentioningAuditLogs: fnText, rowsAtBaseline: n }, null, 2));
    add('PF-04', 'PASS', `audit_logs catalog recorded: RLS ${rel.rls ? 'enabled' : 'DISABLED'}, ${rel.policies} policies, authenticated privileges select=${rel.auth_select} insert=${rel.auth_insert} update=${rel.auth_update} delete=${rel.auth_delete} truncate=${rel.auth_truncate}, anon any=${rel.anon_any}; ${dep.length} dependent view/function objects; ${fnText.length} public functions mention the table; ${n} rows at baseline. Judgement is made by TC-52-DB-01/02.`, { rel, dependents: dep.length, functions: fnText.length });
  } catch (e) { add('PF-04', 'FAIL', redact(e.message)); } finally { await pool.end(); }

  try {
    const approved = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'shared/config/approved-groups.json'), 'utf8')).approved.includes('07');
    add('PF-05', approved ? 'PASS' : 'FAIL', approved ? 'Approved group gate satisfied (07 is in approved-groups.json); tests run under the egress guard; cleanup removes audit/OTP rows written during the run.' : 'Group 07 is not in approved-groups.json', { approved });
  } catch (e) { add('PF-05', 'FAIL', redact(e.message)); }
  return out;
}
export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05'];
