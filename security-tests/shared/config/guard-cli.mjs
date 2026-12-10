// Usage:
//   node shared/config/guard-cli.mjs <url>        -> classify a target WITHOUT contacting it
//   node shared/config/guard-cli.mjs --inspect    -> write 00-setup/evidence/isolation-report.json (redacted)
import fs from 'node:fs';
import path from 'node:path';
import { assessTarget, assessEnvFile, envFiles, productionFingerprints, allowlistFromEnv, parseEnvFile } from './guard.mjs';
import { WORKSPACE } from './paths.mjs';
import { redact } from '../helpers/redact.mjs';

export function inspectIsolation() {
  const prod = productionFingerprints();
  const services = envFiles().map(assessEnvFile);
  const distinctProdIds = prod.set.size;

  // Dedicated test target configuration (security-tests/.env), if the user has provided one.
  const testEnv = parseEnvFile(path.join(WORKSPACE, '.env'));
  const testTargets = {};
  for (const k of ['TEST_DATABASE_URL', 'TEST_SUPABASE_URL']) {
    const v = testEnv?.[k];
    testTargets[k] = v ? assessTarget(v) : { configured: false, allowed: false, classification: 'NOT_CONFIGURED' };
    if (v) testTargets[k].configured = true;
  }
  const isolatedConfigured = Object.values(testTargets).every((t) => t.configured && t.allowed && t.classification !== 'LOCAL')
    || Object.values(testTargets).every((t) => t.configured && t.allowed);

  const anyAppServiceSafe = services.some((s) => s.safe === true);
  const status = isolatedConfigured && !!testEnv ? 'VERIFIED' : 'BLOCKED';
  return {
    generatedAt: new Date().toISOString(),
    status,
    summary: status === 'VERIFIED'
      ? 'Dedicated test targets are configured and are not production.'
      : 'No dedicated non-production Auth/database/storage target is configured, and every application config resolves to the same hosted Supabase project.',
    productionFingerprintCount: distinctProdIds,
    applicationConfigsSources: prod.sources,
    applicationConfigsSafeToSpawn: anyAppServiceSafe,
    services,
    testTargets,
    allowlist: allowlistFromEnv(),
    dockerAvailable: null,
    manualStepsRequired: status === 'VERIFIED' ? [] : [
      'Create a separate, disposable Supabase project (or local Supabase via Docker + Supabase CLI) that is NOT the application project.',
      'Apply admin-portal/database/migrations/001-004 plus the missing SQL objects noted in PLAN_AND_TC04_GUIDE.md (F10) to it.',
      'Copy security-tests/.env.example to security-tests/.env and fill TEST_DATABASE_URL, TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, TEST_SUPABASE_SERVICE_ROLE_KEY and TEST_ALLOWED_HOSTS with the NEW project values.',
      'Create synthetic Admin/Student/Lecturer/Lab Teacher accounts and course data in that project only (never copy production data).',
      'Re-run: npm run security:setup',
    ],
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('guard-cli.mjs')) {
  const arg = process.argv[2];
  if (arg === '--inspect') {
    const report = inspectIsolation();
    const out = path.join(WORKSPACE, '00-setup', 'evidence', 'isolation-report.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, redact(JSON.stringify(report, null, 2)));
    console.log(`isolation status: ${report.status}\nwritten: ${path.relative(WORKSPACE, out)}`);
    process.exit(report.status === 'VERIFIED' ? 0 : 3);
  } else if (arg) {
    const r = assessTarget(arg);
    console.log(JSON.stringify({ target: redact(arg), ...r }, null, 2));
    process.exit(r.allowed ? 0 : 2);
  } else {
    console.error('usage: guard-cli.mjs <url> | --inspect');
    process.exit(64);
  }
}
