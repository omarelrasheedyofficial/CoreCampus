// Target safety guard. FAILS CLOSED: only loopback or an explicit, non-production allowlist entry is permitted.
// Pure functions: nothing here opens a network connection.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PROJECT_ROOT, PORTALS, WORKSPACE } from './paths.mjs';

const URL_KEYS = /^(VITE_SUPABASE_URL|SUPABASE_URL|DATABASE_URL|CLIENT_URL|VITE_[A-Z_]*PORTAL_URL)$/;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[?::1\]?|.+\.localhost)$/i;

export const fp = (s) => crypto.createHash('sha256').update(String(s).toLowerCase()).digest('hex').slice(0, 12);

export function envFiles() {
  const files = [];
  for (const p of PORTALS) files.push(path.join(PROJECT_ROOT, p, '.env'), path.join(PROJECT_ROOT, p, 'backend', '.env'));
  return files;
}

export function parseEnvFile(file) {
  const out = {};
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

// Returns fingerprints (host + project-ref) for a URL string, or null if unparseable.
export function urlIdentity(value) {
  let u;
  try { u = new URL(value); } catch { return null; }
  // A shared Supabase pooler host is NOT an identity (many projects use it); identity there is the project ref in the username.
  const isPooler = /\.pooler\.supabase\.(co|com)$/i.test(u.hostname);
  const ids = new Set(isPooler ? [] : [fp(u.hostname)]);
  const sub = u.hostname.match(/^([a-z0-9]{12,})\.supabase\.(co|com)$/i);
  if (sub) ids.add(fp(sub[1]));
  const user = decodeURIComponent(u.username || '');
  const ref = user.match(/^postgres\.([a-z0-9]{12,})$/i);
  if (ref) ids.add(fp(ref[1]));
  return { host: u.hostname, ids: [...ids], isPooler, ref: ref?.[1] ?? sub?.[1] ?? null };
}

// Fingerprints of every service the existing application is configured to use (treated as PRODUCTION).
export function productionFingerprints() {
  const set = new Set();
  const sources = [];
  for (const f of envFiles()) {
    const env = parseEnvFile(f);
    if (!env) continue;
    sources.push(path.relative(PROJECT_ROOT, f));
    for (const [k, v] of Object.entries(env)) {
      if (!URL_KEYS.test(k)) continue;
      const id = urlIdentity(v);
      if (id && !LOOPBACK.test(id.host)) id.ids.forEach((x) => set.add(x));
    }
  }
  return { set, sources };
}

export function allowlistFromEnv(env = process.env) {
  // process env wins; otherwise read security-tests/.env (values stay in memory)
  const raw = env.TEST_ALLOWED_HOSTS ?? parseEnvFile(path.join(WORKSPACE, '.env'))?.TEST_ALLOWED_HOSTS ?? '';
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/**
 * assessTarget(url) -> { allowed, classification, reason }
 * classification: LOCAL | ALLOWLISTED | PRODUCTION | UNKNOWN | INVALID
 */
export function assessTarget(value, { allowlist = allowlistFromEnv(), prod = productionFingerprints().set } = {}) {
  const id = urlIdentity(value);
  if (!id) return { allowed: false, classification: 'INVALID', reason: 'Unparseable target; fail closed.' };
  if (id.ids.some((x) => prod.has(x))) {
    return { allowed: false, classification: 'PRODUCTION', reason: 'Matches a service configured by the existing application (production).' };
  }
  if (LOOPBACK.test(id.host)) return { allowed: true, classification: 'LOCAL', reason: 'Loopback host and not a known production fingerprint.' };
  if (id.isPooler) {
    // Shared pooler: allowed only if its project ref's own host (<ref>.supabase.co) is allowlisted.
    if (id.ref && allowlist.includes(`${id.ref}.supabase.co`.toLowerCase())) {
      return { allowed: true, classification: 'ALLOWLISTED', reason: 'Pooler project ref is allowlisted and not production.' };
    }
    return { allowed: false, classification: 'UNKNOWN', reason: 'Pooler URL whose project ref is not allowlisted; fail closed.' };
  }
  if (allowlist.includes(id.host.toLowerCase())) {
    return { allowed: true, classification: 'ALLOWLISTED', reason: 'Explicitly allowlisted in TEST_ALLOWED_HOSTS.' };
  }
  return { allowed: false, classification: 'UNKNOWN', reason: 'Not loopback and not explicitly allowlisted; fail closed.' };
}

export function assertSafeTarget(value, opts) {
  const r = assessTarget(value, opts);
  if (!r.allowed) throw new Error(`UNSAFE_TARGET (${r.classification}): ${r.reason}`);
  return r;
}

// Assess every URL in an env file (e.g. a backend that a test would spawn). Safe only if all non-empty URLs pass.
export function assessEnvFile(file) {
  const env = parseEnvFile(file);
  if (!env) return { file: path.relative(PROJECT_ROOT, file), present: false, safe: null, findings: [] };
  const prod = productionFingerprints().set;
  const findings = [];
  for (const [k, v] of Object.entries(env)) {
    if (!URL_KEYS.test(k) || !v) continue;
    const r = assessTarget(v, { allowlist: [], prod });
    findings.push({ key: k, classification: r.classification, allowed: r.allowed, fingerprint: urlIdentity(v)?.ids[0] ?? null });
  }
  // CLIENT_URL / portal URLs are browser origins, not data stores; only data-store keys decide isolation.
  const dataKeys = findings.filter((f) => /SUPABASE_URL|DATABASE_URL/.test(f.key));
  const safe = dataKeys.length > 0 && dataKeys.every((f) => f.allowed);
  return { file: path.relative(PROJECT_ROOT, file), present: true, safe, findings };
}
