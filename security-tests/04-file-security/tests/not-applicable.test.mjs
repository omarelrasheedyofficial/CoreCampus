// NOT APPLICABLE records backed by SOURCE INSPECTION: Admin has no upload workflow (TC-30..34) and no portal uses signed URLs (TC-37).
// The scenarios themselves are skipped, never reported as PASS. A temp-file positive control proves the scanner would find a match.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { PORTAL_DEFS } from '../../shared/launch/servers.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios, ADM_NA } from '../../shared/config/group04-scenarios.mjs';

const S = buildScenarios();
const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'certs', '.vite'].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out); else if (/\.(js|jsx|mjs)$/.test(e.name)) out.push(f);
  }
  return out;
};
const rel = (root, f) => path.relative(root, f).split('\\').join('/');
const UPLOAD_RE = /multer|\.single\(|\.array\(|multipart|uploadObject|storage\/v1\/object|\.storage\.from\(/;
const SIGNED_RE = new RegExp('create' + 'SignedUrl|create' + 'SignedUploadUrl|create' + 'SignedUrls|get' + 'PublicUrl|signed' + '_?[uU]rl|object/sign/|object/public/');

test('PF-07 source inspection: Admin has no upload workflow; no portal uses signed or public storage URLs', () => {
  const ctrl = path.join(PROJECT_ROOT, 'security-tests/.runtime', 'g04-scan-control.tmp.js');
  fs.writeFileSync(ctrl, "const { data } = await sb.storage.from('b').createSignedUrl(k, 60); upload.single('file');");
  const control = { signed: SIGNED_RE.test(fs.readFileSync(ctrl, 'utf8')), upload: UPLOAD_RE.test(fs.readFileSync(ctrl, 'utf8')) }; fs.rmSync(ctrl, { force: true });
  const report = {};
  for (const [code, def] of Object.entries(PORTAL_DEFS)) {
    const root = path.join(PROJECT_ROOT, def.folder);
    const back = walk(path.join(root, 'backend/src')); const front = walk(path.join(root, 'src'));
    const uploadFiles = back.filter((f) => UPLOAD_RE.test(fs.readFileSync(f, 'utf8'))).map((f) => rel(root, f));
    const importers = back.filter((f) => /from ['"][./]+(?:config\/)?storage\.js['"]/.test(fs.readFileSync(f, 'utf8')) && !/config[\\/]storage\.js$/.test(f)).map((f) => rel(root, f));
    report[code] = { backendFiles: back.length, frontendFiles: front.length, uploadRelatedBackendFiles: uploadFiles, storageHelperImporters: importers, signedOrPublicUrlHits: [...back, ...front].filter((f) => SIGNED_RE.test(fs.readFileSync(f, 'utf8'))).map((f) => rel(root, f)) };
  }
  const admin = report.ADM;
  for (const [id, meta] of Object.entries(S)) {
    if (id.endsWith('-ADM-NA')) recordEvidence(id, { evidence_class: 'source-inspection', http_status: 'n/a', preconditions: 'no server started; admin-portal/backend/src scanned for upload middleware, multipart handling and importers of config/storage.js', response: { portal: 'Admin', ...admin }, checks: ['no multer/multipart handling and no module imports the storage helper'], observations: ADM_NA });
  }
  recordEvidence('TC-37-ALL-01', {
    evidence_class: 'source-inspection', http_status: 'n/a', preconditions: 'no server started; backend/src and src of all four portals scanned for signed-URL, public-URL and object/sign|public usage',
    response: { portals: Object.fromEntries(Object.entries(report).map(([c, r]) => [c, { backendFiles: r.backendFiles, frontendFiles: r.frontendFiles, signedOrPublicUrlHits: r.signedOrPublicUrlHits }])), scannerPositiveControl: control, deliveryMechanism: 'download routes call the storage SDK with the service role after an application authorization check and stream the bytes with Content-Disposition: attachment, nosniff, no-store' },
    checks: ['no signed, signed-upload or public URL is created or used by any backend or frontend source file', 'scanner positive control detects a signed-URL call'],
    observations: 'NOT APPLICABLE: with no signed URLs there is no expiry to test. If signed URLs are introduced later TC-37 must be run (expiry, controlled-clock check, positive control). The supporting private-bucket check is TC-37-ALL-02.',
  });
  expect(control).toEqual({ signed: true, upload: true });
  for (const [c, r] of Object.entries(report)) { expect(r.backendFiles, c).toBeGreaterThan(10); expect(r.signedOrPublicUrlHits, c).toEqual([]); }
  expect(admin.uploadRelatedBackendFiles.filter((f) => !/config\/storage\.js$/.test(f))).toEqual([]); expect(admin.storageHelperImporters).toEqual([]);
});

for (const [id, meta] of Object.entries(S)) if (meta.not_applicable) test.skip(`${id} [NOT APPLICABLE] ${meta.title}`, () => {});
