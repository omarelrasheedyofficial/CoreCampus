// Starts portal backends / frontends with ONLY verified test settings. Never loads a portal .env:
// children get a clean environment and a working directory that contains no .env file.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { WORKSPACE, PROJECT_ROOT } from '../config/paths.mjs';
import { parseEnvFile, assertSafeTarget, urlIdentity } from '../config/guard.mjs';
import { redact } from '../helpers/redact.mjs';

export const PORTAL_DEFS = {
  ADM: { folder: 'admin-portal', name: 'Admin' },
  STU: { folder: 'student-portal', name: 'Student' },
  LEC: { folder: 'lecturer-portal', name: 'Lecturer' },
  LAB: { folder: 'lab-teacher-portal', name: 'Lab Teacher' },
};
export const PORTAL_CODES = Object.keys(PORTAL_DEFS);

const RUNTIME = path.join(WORKSPACE, '.runtime');
const EMPTY_CWD = path.join(RUNTIME, 'cwd');
fs.mkdirSync(EMPTY_CWD, { recursive: true });

/** Loads and VERIFIES the test configuration. Throws (fail closed) on anything unverified. */
export function loadVerifiedTestConfig() {
  const env = parseEnvFile(path.join(WORKSPACE, '.env'));
  if (!env) throw new Error('security-tests/.env missing');
  for (const k of ['TEST_DATABASE_URL', 'TEST_SUPABASE_URL', 'TEST_SUPABASE_ANON_KEY', 'TEST_SUPABASE_SERVICE_ROLE_KEY']) {
    if (!env[k]) throw new Error(`Missing ${k}`);
  }
  const allowlist = (env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  assertSafeTarget(env.TEST_SUPABASE_URL, { allowlist });
  assertSafeTarget(env.TEST_DATABASE_URL, { allowlist });
  const apiId = urlIdentity(env.TEST_SUPABASE_URL);
  const dbId = urlIdentity(env.TEST_DATABASE_URL);
  if (!apiId.ref || apiId.ref !== dbId.ref) throw new Error('Database and Auth/API project IDs do not match; refusing.');
  const apiHost = new URL(env.TEST_SUPABASE_URL).hostname.toLowerCase();
  const dbHost = new URL(env.TEST_DATABASE_URL).hostname.toLowerCase();
  return { env, ref: apiId.ref, apiUrl: env.TEST_SUPABASE_URL.replace(/\/+$/, ''), apiHost, dbHost, egressAllow: [apiHost, dbHost] };
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

function baseChildEnv(cfg, extra = {}) {
  const keep = ['SystemRoot', 'windir', 'PATH', 'Path', 'TEMP', 'TMP', 'USERPROFILE', 'COMSPEC', 'PATHEXT', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramData'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  env.NODE_OPTIONS = `--import=${pathToFileURL(path.join(WORKSPACE, 'shared/launch/egress-guard.mjs')).href}`;
  env.SECURITY_EGRESS_ALLOW = cfg.egressAllow.join(',');
  if (process.env.SECURITY_EGRESS_LOG) env.SECURITY_EGRESS_LOG = process.env.SECURITY_EGRESS_LOG;
  return { ...env, ...extra };
}

async function waitFor(url, ms, okFn) {
  const end = Date.now() + ms;
  let last = '';
  while (Date.now() < end) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(4000) }); if (await okFn(r)) return; last = `HTTP ${r.status}`; } catch (e) { last = e.message; }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timeout waiting for ${url} (${last})`);
}

function logTo(child, label) {
  const dir = process.env.SECURITY_EVIDENCE_DIR;
  if (!dir) return;
  const file = path.join(dir, `${label}.log`);
  const w = fs.createWriteStream(file, { flags: 'a' });
  const pipe = (s) => s.on('data', (d) => w.write(redact(d.toString())));
  pipe(child.stdout); pipe(child.stderr);
  child.once('close', () => w.end());
}

/**
 * Starts one portal backend.
 * opts.nodeEnv: 'development' (default) or 'production' (error-detail suppression checks); config is still test-only.
 * opts.mailSinkUrl: loopback URL of the test mail sink -> the OTP e-mail provider call is answered locally (Group 02).
 * opts.syntheticJwks: array of public JWKs -> backend trusts those keys instead of Supabase's (harness-only fetch override).
 */
export async function startBackend(code, opts = {}) {
  const cfg = opts.cfg ?? loadVerifiedTestConfig();
  const def = PORTAL_DEFS[code];
  const backendDir = path.join(PROJECT_ROOT, def.folder, 'backend');
  const port = await freePort();
  const env = baseChildEnv(cfg, {
    NODE_ENV: opts.nodeEnv ?? 'development',
    PORT: String(port),
    CLIENT_URL: opts.clientUrl !== undefined ? opts.clientUrl : `http://127.0.0.1:${port}`, // opts.clientUrl '' = CLIENT_URL unset (CORS disabled), Group 06
    DATABASE_URL: cfg.env.TEST_DATABASE_URL,
    DB_SSL: 'true',
    DB_SSL_CA_PATH: path.join(backendDir, 'certs', 'prod-ca-2021.crt'), // public CA certificate, read-only
    SUPABASE_URL: cfg.apiUrl,
    SUPABASE_SERVICE_ROLE_KEY: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY,
    SUPABASE_JWT_SECRET: '',
    MATERIALS_BUCKET: 'course-materials',
    SUBMISSIONS_BUCKET: 'student-submissions',
    MAX_UPLOAD_MB: '10',
    OTP_SECRET: 'synthetic-test-only-otp-secret-not-real',
    SMTP_EMAIL: '', SMTP_PASSWORD: '', // no email can leave the test harness
    ...(opts.mailSinkUrl ? { SECURITY_MAIL_SINK_URL: opts.mailSinkUrl, RESEND_API_KEY: 'placeholder-not-a-real-key', RESEND_FROM: 'CampusCore Test <otp@campuscore.test>' } : {}),
    ...(opts.syntheticJwks ? { SECURITY_SYNTHETIC_JWKS: JSON.stringify(opts.syntheticJwks) } : {}),
    ...(opts.extraEnv ?? {}), // Group 07: explicit test-only variables (e.g. RATE_LIMIT_REQUIRE_REDIS)
    ...(opts.redisUrl ? { REDIS_URL: opts.redisUrl } : {}), // Group 07: loopback TEST Redis only (the caller validates the URL); never inherited from the parent environment
  });
  const child = spawn(process.execPath, [path.join(backendDir, 'src', 'server.js')], { cwd: EMPTY_CWD, env, stdio: ['ignore', 'pipe', 'pipe'] });
  logTo(child, `backend-${code}-${opts.label ?? 'real'}`);
  let exited = null;
  child.once('exit', (c) => { exited = c; });
  const url = `http://127.0.0.1:${port}`;
  try {
    await waitFor(`${url}/api/health`, 60000, async (r) => r.status === 200 || (opts.readyOn429 === true && r.status === 429 && r.headers.has('ratelimit'))); // readyOn429: a restart that keeps an exhausted shared counter answers 429 with a RateLimit header; that still proves the process is up (Group 07 persistence tests)
  } catch (e) {
    child.kill();
    throw new Error(`backend ${code} failed to start${exited !== null ? ` (exit ${exited})` : ''}: ${redact(e.message)}`);
  }
  return { code, url, port, child, stop: () => { child.kill(); } };
}

/** Starts a Vite dev server for a portal with a test-only config (envDir is a generated dir with test values only). */
export async function startFrontend(code, backendPort, opts = {}) {
  const cfg = opts.cfg ?? loadVerifiedTestConfig();
  const def = PORTAL_DEFS[code];
  const portalDir = path.join(PROJECT_ROOT, def.folder);
  const port = await freePort();
  const dir = path.join(RUNTIME, `fe-${code}`);
  fs.mkdirSync(dir, { recursive: true });
  const portals = {};
  for (const c of PORTAL_CODES) portals[c] = `http://127.0.0.1:${c === code ? port : 1}`;
  const envLines = [
    `VITE_SUPABASE_URL=${cfg.apiUrl}`,
    `VITE_SUPABASE_ANON_KEY=${cfg.env.TEST_SUPABASE_ANON_KEY}`,
    `VITE_STUDENT_PORTAL_URL=${portals.STU}`, `VITE_LECTURER_PORTAL_URL=${portals.LEC}`,
    `VITE_LAB_TEACHER_PORTAL_URL=${portals.LAB}`, `VITE_ADMIN_PORTAL_URL=${portals.ADM}`,
  ];
  fs.writeFileSync(path.join(dir, '.env'), envLines.join('\n') + '\n');
  const req = createRequire(path.join(portalDir, 'package.json'));
  const reactPlugin = pathToFileURL(req.resolve('@vitejs/plugin-react')).href;
  const viteBin = path.join(portalDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const configFile = path.join(dir, 'vite.test.config.mjs');
  fs.writeFileSync(configFile, `import react from ${JSON.stringify(reactPlugin)};
export default {
  root: ${JSON.stringify(portalDir)},
  envDir: ${JSON.stringify(dir)},
  cacheDir: ${JSON.stringify(path.join(dir, 'cache'))},
  plugins: [react()],
  server: { host: '127.0.0.1', port: ${port}, strictPort: true, proxy: { '/api': 'http://127.0.0.1:${backendPort}' } },
};
`);
  const env = baseChildEnv(cfg, {});
  const child = spawn(process.execPath, [viteBin, '--config', configFile], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  logTo(child, `frontend-${code}`);
  const url = `http://127.0.0.1:${port}`;
  try {
    await waitFor(`${url}/`, 60000, async (r) => r.ok && (await r.text()).includes('CampusCore'));
  } catch (e) { child.kill(); throw new Error(`frontend ${code} failed to start: ${redact(e.message)}`); }
  return { code, url, port, child, stop: () => { child.kill(); } };
}

export async function stopAll(list) {
  for (const s of list) { try { s?.stop(); } catch { /* ignore */ } }
  await new Promise((r) => setTimeout(r, 300));
}
