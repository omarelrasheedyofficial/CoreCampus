// NOT APPLICABLE records (Student, Lecturer, Lab Teacher) backed by SOURCE INSPECTION, plus the registered real-delivery limitation.
// The inspection is evidence for the "no OTP in this portal" claim; the scenarios themselves are skipped, never reported as PASS.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios, OTP_PORTALS, CATEGORY_TITLES, NA_REASON } from '../../shared/config/group02-scenarios.mjs';
import { PORTAL_DEFS } from '../../shared/launch/servers.mjs';

const S = buildScenarios();
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'certs', '.vite'].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out); else if (/\.(js|jsx|mjs|sql)$/.test(e.name)) out.push(f);
  }
  return out;
};
// Specific to the Admin email-OTP feature. (Supabase's own recovery-link verifyOtp() call in ResetPasswordPage is a different mechanism and is deliberately not matched.)
const OTP_RE = /email[-_]?otp|login_email_otp|issue_email_otp|verify_email_otp|EmailVerification|emailOtpRequired/i;

test('PF-08 source inspection: Student, Lecturer and Lab Teacher portals contain no email-OTP implementation; Admin does', () => {
  const found = {};
  for (const P of Object.keys(OTP_PORTALS)) {
    const root = path.join(PROJECT_ROOT, PORTAL_DEFS[P].folder);
    const files = [...walk(path.join(root, 'backend', 'src')), ...walk(path.join(root, 'src'))];
    found[P] = { filesScanned: files.length, filesWithOtpReferences: files.filter((f) => OTP_RE.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f).replace(/\\/g, '/')) };
  }
  for (const [id, meta] of Object.entries(S)) if (meta.not_applicable) {
    recordEvidence(id, {
      evidence_class: 'source-inspection', http_status: 'n/a', preconditions: 'no server started; backend/src and src of the portal scanned for OTP routes/middleware/UI',
      response: { portal: meta.portal, ...found[Object.entries(OTP_PORTALS).find(([, d]) => d.name === meta.portal)[0]] },
      checks: ['no reference to email-OTP routes, DB functions or UI in this portal'], observations: NA_REASON,
    });
  }
  expect(found.ADM.filesWithOtpReferences.length).toBeGreaterThan(0);
  for (const P of ['STU', 'LEC', 'LAB']) { expect(found[P].filesScanned, P).toBeGreaterThan(10); expect(found[P].filesWithOtpReferences, P).toEqual([]); }
});

for (const [id, meta] of Object.entries(S)) {
  if (meta.not_applicable) test.skip(`${id} [NOT APPLICABLE] ${meta.title}`, () => {});
  if (meta.kind === 'blocked') test.skip(`${id} [BLOCKED] ${meta.title}`, () => {});
}
