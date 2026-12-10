// Redaction for logs, reports and evidence. Never print secret values.
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, PORTALS } from '../config/paths.mjs';

const SECRET_KEY = /(KEY|SECRET|PASSWORD|TOKEN|DATABASE_URL|SMTP_EMAIL)/i;
let literalSecrets = null;
// Values that exist only at run time (e.g. one-time codes captured by the mail sink). Memory only, never written to disk.
const runtimeSecrets = new Set();
export function registerRuntimeSecret(v) { if (typeof v === 'string' && v.length >= 4) runtimeSecrets.add(v); }

// Load literal secret values from the portal .env files IN MEMORY ONLY so they can be scrubbed from output.
function loadLiteralSecrets() {
  if (literalSecrets) return literalSecrets;
  const values = new Set();
  const files = [path.join(PROJECT_ROOT, 'security-tests', '.env')];
  for (const p of PORTALS) files.push(path.join(PROJECT_ROOT, p, '.env'), path.join(PROJECT_ROOT, p, 'backend', '.env'));
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      const v = m[2].trim().replace(/^["']|["']$/g, '');
      if (v.length >= 8 && (SECRET_KEY.test(m[1]) || /supabase\.(co|com)/i.test(v))) values.add(v);
    }
  }
  literalSecrets = [...values].sort((a, b) => b.length - a.length);
  return literalSecrets;
}

export function redact(input) {
  if (input === undefined || input === null) return input;
  let s = typeof input === 'string' ? input : JSON.stringify(input);
  for (const v of loadLiteralSecrets()) s = s.split(v).join('[REDACTED]');
  for (const v of runtimeSecrets) s = s.split(v).join('[REDACTED_OTP]');
  s = s
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]')
    .replace(/(postgres(?:ql)?:\/\/)[^\s"'@]+@/gi, '$1[REDACTED]@')
    .replace(/[a-z0-9-]+\.(?:pooler\.)?supabase\.(?:co|com)/gi, '[REDACTED_SUPABASE_HOST]')
    .replace(/((?:key|secret|password|token|authorization)["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;]{6,}/gi, '$1[REDACTED]')
    .replace(/(verification code is:?\s*)\d{6}/gi, '$1[REDACTED_OTP]')
    .replace(/(["']?(?:otp|code)["']?\s*[:=]\s*["']?)\d{6}\b/gi, '$1[REDACTED_OTP]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{10,}/g, 'Bearer [REDACTED]');
  return s;
}

export function redactDeep(value) {
  return JSON.parse(redact(JSON.stringify(value)));
}
