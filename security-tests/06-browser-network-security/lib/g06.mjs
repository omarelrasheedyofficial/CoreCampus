// Shared Group 06 harness (browser and network security): real portal backends in NODE_ENV=production against the isolated test project,
// raw HTTP helper (headers kept verbatim), CSP parser, leak scanner, test frontend builds, loopback attacker server, evidence recorder.
// Production is never contacted here; production scenarios live in tests/production.test.mjs (read-only GET/OPTIONS, only with supplied origins).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { WORKSPACE, PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { startBackend, stopAll, loadVerifiedTestConfig, PORTAL_DEFS } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { startMailSink } from '../../shared/helpers/mail-sink.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { redact } from '../../shared/helpers/redact.mjs';

export { recordEvidence, stopAll, loadVerifiedTestConfig, testContext, PORTAL_DEFS };
export const CODES = ['ADM', 'STU', 'LEC', 'LAB'];
export const ACCT = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };
export const RUNTIME = path.join(WORKSPACE, '.runtime');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const rid = () => crypto.randomBytes(3).toString('hex').toUpperCase();

/** One real backend per portal; Admin gets the loopback mail sink so the real e-mail OTP step can be completed. */
export async function start(code, { cfg, nodeEnv = 'production', clientUrl, label = 'g06' } = {}) {
  const sink = code === 'ADM' ? await startMailSink() : null;
  const be = await startBackend(code, { cfg, label: `${label}-${nodeEnv}`, nodeEnv, mailSinkUrl: sink?.url, ...(clientUrl !== undefined ? { clientUrl } : {}) });
  return { code, be, sink, url: be.url, async stop() { await stopAll([be]); await sink?.stop(); } };
}

/** Real sign-in (Admin: password + e-mail OTP through the sink). Returns the bearer token (memory only, never logged). */
export async function signIn(ctx, portal, code) {
  const a = ctx.account(ACCT[code]); let r = await ctx.signIn(a.email, a.password);
  for (let i = 0; i < 3 && r.status === 429; i++) { await sleep(65000); r = await ctx.signIn(a.email, a.password); }
  if (r.status !== 200) throw new Error(`sign-in failed for ${code} (${r.status})`);
  const token = r.body.access_token;
  if (code === 'ADM') {
    const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }; const before = portal.sink.count(a.email);
    const send = await fetch(`${portal.url}/api/auth/email-otp/send`, { method: 'POST', headers: H, body: '{}' });
    if (send.status !== 200 || portal.sink.count(a.email) !== before + 1) throw new Error(`OTP send failed (${send.status})`);
    const ver = await fetch(`${portal.url}/api/auth/email-otp/verify`, { method: 'POST', headers: H, body: JSON.stringify({ code: portal.sink.peekCode(a.email) }) });
    if (ver.status !== 200) throw new Error(`OTP verify failed (${ver.status})`);
  }
  return { token, email: a.email, authUserId: ctx.decode(token).sub };
}

/** Raw HTTP with verbatim headers (lower-cased), Set-Cookie list, no redirect following. Transient 503 "Unable to validate session." is replayed and counted. */
export const envRetries = { count: 0 };
export async function raw(url, { method = 'GET', headers = {}, body, timeoutMs = 20000 } = {}) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const buf = Buffer.from(await r.arrayBuffer()); const text = buf.toString('utf8');
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
    const out = { status: r.status, headers: h, setCookie: typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [], text, bytes: buf.length };
    if (out.status === 503 && /Unable to validate session/.test(text)) { envRetries.count++; await sleep(600); continue; }
    return out;
  }
  throw new Error('persistent 503 from session validation');
}
export const bearer = (token, extra = {}) => ({ Authorization: `Bearer ${token}`, ...extra });
export const json = (r) => { try { return JSON.parse(r.text); } catch { return null; } };

// ---------- CSP ----------
export function parseCsp(value) {
  const out = {};
  for (const part of String(value ?? '').split(';').map((x) => x.trim()).filter(Boolean)) { const [name, ...vals] = part.split(/\s+/); out[name.toLowerCase()] = vals; }
  return out;
}
export const cspOf = (r) => ({ enforcing: r.headers['content-security-policy'] ?? null, reportOnly: r.headers['content-security-policy-report-only'] ?? null });

// ---------- leak scanner (response bodies and headers) ----------
export function leakScan(text, headers = {}, secrets = []) {
  const t = String(text ?? ''); const found = [];
  if (/\n\s+at\s+\S+.*\(.*:\d+:\d+\)|\bat\s+(?:async\s+)?[\w.<>$]+\s+\(.*:\d+:\d+\)|\.js:\d+:\d+/.test(t)) found.push('stack trace');
  if (/[A-Za-z]:\\\\?[\w .\\-]+|\/(?:home|app|usr|var|opt|srv|etc)\/[\w./-]+|node_modules|\\src\\|\/src\/[\w./-]+\.js/.test(t)) found.push('file path');
  if (/\b(select|insert\s+into|update|delete\s+from)\b[\s\S]{0,80}\b(from|into|set|where|values)\b/i.test(t) || /syntax error at or near|relation "|column "|violates (?:unique|foreign|check|not-null)|pg_catalog|duplicate key value|invalid input syntax|SQLSTATE|PostgresError|\bpostgres(?:ql)?\b/i.test(t)) found.push('SQL / database detail');
  if (/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/.test(t) || /sb_(?:secret|publishable)_/i.test(t) || /postgres(?:ql)?:\/\//i.test(t) || /service_role|apikey|SUPABASE_[A-Z_]+/.test(t)) found.push('secret / token');
  for (const s of secrets.filter(Boolean)) if (String(s).length > 8 && t.includes(s)) found.push('configured secret value');
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|getaddrinfo|\b\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}\b/.test(t)) found.push('internal network detail');
  if (/\b(?:TypeError|ReferenceError|SyntaxError|RangeError)\b|\[object Object\]|Cannot read propert|undefined is not|express|multer|busboy|pdfjs|helmet/i.test(t)) found.push('implementation detail');
  const hdr = Object.entries(headers).filter(([k, v]) => /^(x-powered-by)$/i.test(k) || (/^server$/i.test(k) && /express|node/i.test(v)));
  if (hdr.length) found.push(`header ${hdr.map(([k]) => k).join(',')}`);
  return [...new Set(found)];
}

// ---------- test frontend builds (outside the project's dist folders) ----------
export function distDir(code) { return path.join(RUNTIME, `dist-g06-${code}`); }
export function buildFrontend(code, cfg) {
  const def = PORTAL_DEFS[code]; const portalDir = path.join(PROJECT_ROOT, def.folder); const dir = path.join(RUNTIME, `fe-g06-${code}`); fs.mkdirSync(dir, { recursive: true });
  const pp = Object.fromEntries(CODES.map((c) => [c, 'http://127.0.0.1:1']));
  fs.writeFileSync(path.join(dir, '.env'), [`VITE_SUPABASE_URL=${cfg.apiUrl}`, `VITE_SUPABASE_ANON_KEY=${cfg.env.TEST_SUPABASE_ANON_KEY}`, `VITE_STUDENT_PORTAL_URL=${pp.STU}`, `VITE_LECTURER_PORTAL_URL=${pp.LEC}`, `VITE_LAB_TEACHER_PORTAL_URL=${pp.LAB}`, `VITE_ADMIN_PORTAL_URL=${pp.ADM}`].join('\n') + '\n');
  const req = createRequire(path.join(portalDir, 'package.json')); const reactPlugin = pathToFileURL(req.resolve('@vitejs/plugin-react')).href;
  const out = distDir(code); fs.rmSync(out, { recursive: true, force: true });
  const cfgFile = path.join(dir, 'vite.build.config.mjs');
  fs.writeFileSync(cfgFile, `import react from ${JSON.stringify(reactPlugin)};\nexport default { root: ${JSON.stringify(portalDir)}, envDir: ${JSON.stringify(dir)}, cacheDir: ${JSON.stringify(path.join(dir, 'cache'))}, plugins: [react()], build: { outDir: ${JSON.stringify(out)}, emptyOutDir: true } };\n`);
  const env = { ...process.env, VITE_SUPABASE_URL: cfg.apiUrl, VITE_SUPABASE_ANON_KEY: cfg.env.TEST_SUPABASE_ANON_KEY };
  const r = spawnSync(process.execPath, [path.join(portalDir, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', cfgFile], { cwd: dir, env, encoding: 'utf8', timeout: 240000 });
  if (r.status !== 0) throw new Error(`frontend build failed for ${code}: ${redact((r.stderr || r.stdout || '').slice(-300))}`);
  return out;
}
export function walkFiles(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walkFiles(f, out); else out.push(f); } return out; }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
/** Serves the TEST build for document/asset requests on the backend's origin, with the response headers of the REAL backend (CSP etc.), so the real policy is
 *  enforced by Chromium on the real build. /api and everything else passes through to the real backend. */
export async function serveTestBuild(context, origin, dist, realHeaders) {
  const hdr = { ...realHeaders }; for (const k of ['content-length', 'content-type', 'etag', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'date', 'last-modified']) delete hdr[k];
  await context.route(`${origin}/**`, async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/api')) return route.continue();
    let file = path.join(dist, decodeURIComponent(u.pathname)); const inside = path.resolve(file).startsWith(path.resolve(dist));
    if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
    return route.fulfill({ status: 200, headers: { ...hdr, 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' }, body: fs.readFileSync(file) });
  });
}

// ---------- loopback "attacker" origin (harmless pages only) ----------
export async function startAttacker(pages = {}) {
  const hits = []; const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); hits.push(`${req.method} ${u.pathname}`);
    if (u.pathname === '/x.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('window.__external_script_ran = true;'); }
    if (u.pathname === '/neutral') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>neutral</title><p id="neutral">neutral page</p>'); }
    const p = pages[u.pathname]; if (!p) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(typeof p === 'function' ? p(u) : p);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { origin: `http://127.0.0.1:${port}`, hits, port, stop: () => new Promise((r) => server.close(r)), pages };
}

export const summary = (rows, key = 'result') => rows.reduce((a, r) => { a[r[key]] = (a[r[key]] ?? 0) + 1; return a; }, {});
export function cleanHeaders(h, names) { const o = {}; for (const n of names) if (h[n] !== undefined) o[n] = h[n]; return o; }
