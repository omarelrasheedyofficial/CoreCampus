// Post-run redaction scan of Group 02 / Group 01 evidence: looks for OTP-like codes next to code keywords, JWTs, bearer tokens,
// the shared synthetic password, OTP_SECRET and service keys. Reports counts and file names only.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
const cfg = loadVerifiedTestConfig();
const literals = [cfg.env.TEST_SEED_PASSWORD, cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, cfg.env.TEST_SUPABASE_ANON_KEY, 'synthetic-test-only-otp-secret-not-real', 'placeholder-not-a-real-key'].filter(Boolean);
const pats = { otpContext: /(code|otp)["']?\s*[:=]\s*["']?\d{6}\b|code is:?\s*\d{6}/i, jwt: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./, bearer: /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/ };
const roots = process.argv.slice(2);
const hits = []; let n = 0;
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(json|log|txt|md|csv|html|exit)$/.test(e.name)) { n++; const t = fs.readFileSync(f, 'utf8'); for (const [k, re] of Object.entries(pats)) if (re.test(t)) hits.push(`${k}: ${path.relative(WORKSPACE, f)}`); for (const l of literals) if (t.includes(l)) hits.push(`literal-secret: ${path.relative(WORKSPACE, f)}`); } } };
for (const r of roots) walk(path.join(WORKSPACE, r));
console.log(JSON.stringify({ filesScanned: n, findings: hits }, null, 2));
process.exit(hits.length ? 1 : 0);
