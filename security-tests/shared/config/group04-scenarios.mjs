// Single source of truth for Group 04 (File upload and storage security) scenarios; scenarios-04.json is generated from it.
// Six original categories only (the 35-category matrix is unchanged): TC-30, TC-31, TC-32, TC-33, TC-34, TC-37.
// Upload surface derived from source: Lecturer POST /api/lecture-sections/:id/materials, Lab Teacher POST /api/lab-sections/:id/materials,
// Student PUT /api/assignments/:id/submission. Admin has no upload route (config/storage.js only). No signed URLs anywhere (TC-37).
export const G4_PORTALS = {
  LEC: { name: 'Lecturer', role: 'lecturer' },
  LAB: { name: 'Lab Teacher', role: 'lab_teacher' },
  STU: { name: 'Student', role: 'student' },
  ADM: { name: 'Admin', role: 'admin' },
};
export const CATEGORY_TITLES = {
  'TC-30': 'Valid PDF upload by an authorized role, with metadata, stored object and authorized retrieval',
  'TC-31': 'Unauthorized file extensions are rejected and leave no record or object',
  'TC-32': 'Fake PDF, MIME type and signature validation (extension vs declared MIME vs actual content)',
  'TC-33': 'Oversized file rejection at the actual limit, with no persistent object or metadata',
  'TC-34': 'Filename sanitization and path traversal prevention (storage key stays in the intended namespace)',
  'TC-37': 'Signed URL expiry (applicability decided from source)',
};
const ROUTE = {
  LEC: ['POST', '/api/lecture-sections/:sectionId/materials'],
  LAB: ['POST', '/api/lab-sections/:sectionId/materials'],
  STU: ['PUT', '/api/assignments/:assignmentId/submission'],
};
export const ADM_NA = 'Source inspection: the Admin backend has no upload route and no multer middleware; admin-portal/backend/src/config/storage.js is a helper that no module imports.';

export function buildScenarios() {
  const s = {};
  const add = (id, o) => { s[id] = { portal: 'N/A', role: 'N/A', method: 'N/A', endpoint: 'N/A', environment: 'local backend + test project (isolated)', kind: 'runtime', ...o, category: id.match(/^(TC-\d+|PF)/)[1] }; };
  const pa = (id, code, o) => add(id, { portal: G4_PORTALS[code].name, role: G4_PORTALS[code].role, method: ROUTE[code]?.[0] ?? 'N/A', endpoint: ROUTE[code]?.[1] ?? 'N/A', ...o, title: `[${G4_PORTALS[code].name}] ${o.title}` });
  const BR = { kind: 'browser', environment: 'local frontend + backend + test project (Playwright)' };

  add('PF-01', { title: 'Preflight: identity of database, Auth, storage (bucket config read from the storage API), backend and browser targets is the isolated test project; production .env files are never loaded', kind: 'preflight' });
  add('PF-02', { title: 'Preflight: upload routes, middleware, limits and storage helpers derived from source; actual role/endpoint matrix recorded; Admin has no upload workflow', kind: 'preflight' });
  add('PF-03', { title: 'Preflight: both buckets private, PDF-only, 10485760-byte limit (storage API), compared with the application limit; S4 differences and cleanup prerequisites recorded', kind: 'preflight' });
  add('PF-04', { title: 'Preflight: synthetic accounts sign in, fixtures (G04- semester, courses, sections, enrollments) can be created, and the storage round trip (put, info, delete under g04-probe/) works', kind: 'preflight' });
  add('PF-05', { title: 'Preflight: approved Group 01-03 remediations are present in the code under test (password policy, OTP lockout, Group 03 validation fixes) and the schema sync state is recorded', kind: 'preflight' });
  add('PF-06', { title: 'Preflight: no G04 leftovers from an earlier run and the approved group gate is satisfied', kind: 'preflight' });

  add('PF-07', { title: 'Source inspection: the Admin backend has no upload workflow and no portal uses signed or public storage URLs (scanner positive control included); supports the NOT APPLICABLE records', kind: 'source-inspection', environment: 'source inspection (no server started)' });

  for (const c of ['LEC', 'LAB']) {
    const what = c === 'LEC' ? 'lecture-section' : 'lab-section';
    pa(`TC-30-${c}-01`, c, { title: `A valid harmless PDF is uploaded to an owned ${what}: 201, metadata (title, original filename, MIME, size) is correct, the row and the stored object exist with the same size and the key stays under ${what}s/<id>/<uuid>.pdf` });
    pa(`TC-30-${c}-02`, c, { title: 'Authorized retrieval: the owner downloads the same bytes (attachment, nosniff, no-store); an enrolled student reads it in the Student portal; a dropped student, another teacher and an unauthenticated caller are denied', method: 'GET', endpoint: '/api/materials/:materialId/download' });
    pa(`TC-30-${c}-03`, c, { title: 'Authorization on upload: no token (401), a student token (403) and a teacher who does not own the section (403/404) cannot upload; no row and no object is created' });
    pa(`TC-30-${c}-UI-01`, c, { ...BR, title: 'Browser: the real upload form accepts a valid PDF and the new material appears in the list (database row and stored object verified)' });
  }
  pa('TC-30-STU-01', 'STU', { title: 'A valid harmless PDF is submitted for an open assignment: success, submission row and stored object exist (key assignment-<a>/student-<s>/<uuid>.pdf), the student downloads the same bytes, a resubmission replaces only its own object' });
  pa('TC-30-STU-03', 'STU', { title: 'Authorization on submit: no token (401), a teacher token (403), a student with a dropped enrollment (404) cannot submit; no row and no object is created' });
  pa('TC-30-STU-UI-01', 'STU', { ...BR, title: 'Browser: the real submission form accepts a valid PDF and shows the submission (row and stored object verified)' });
  for (const t of ['LEC', 'LAB']) pa(`TC-30-${t}-04`, t, { title: 'Authorized retrieval of a student submission: the teacher who owns the assignment section downloads the stored bytes; another teacher and an unauthenticated caller are denied', method: 'GET', endpoint: '/api/submissions/:submissionId/download' });

  for (const c of ['LEC', 'LAB', 'STU']) {
    pa(`TC-31-${c}-01`, c, { title: 'Disallowed extensions (.txt, .exe, .php, .html, .svg, .js, .docx, .zip, .pdf.exe, .pdfx, no extension, trailing dot) are rejected with 400 even when the content is a valid PDF and the MIME is application/pdf; positive controls (.pdf, .PDF) are accepted; no row or object is created by a rejection' });
    pa(`TC-31-${c}-UI-01`, c, { ...BR, title: 'Browser: a .txt file is stopped by the client-side check (no request is sent); this is recorded as a UX control only, the server-side rejection is TC-31-' + c + '-01' });
    pa(`TC-32-${c}-01`, c, { title: 'Content and MIME checks: text/HTML/script content named .pdf with MIME application/pdf is rejected (signature); a valid PDF declared as text/plain, octet-stream or image/png is rejected (MIME); an empty file, a missing file, a wrong field name and extra files are rejected; none leaves a row or object. Signature-only acceptance is recorded as a limitation' });
    pa(`TC-32-${c}-02`, c, { title: 'Malformed multipart envelopes (no boundary, truncated body, header line without a colon, NUL byte in the filename header, JSON/text body instead of multipart) are answered with a controlled 4xx error, never a 5xx, and store nothing' });
    pa(`TC-32-${c}-UI-01`, c, { ...BR, title: 'Browser: a text file renamed .pdf with MIME application/pdf passes the client-side check and is rejected by the server (the real defence); nothing is stored' });
    pa(`TC-33-${c}-01`, c, { title: 'Size limit: a PDF of exactly 10485760 bytes is accepted, 10485761 and 11 MiB bytes are rejected with 413; rejections leave no row or object' });
    pa(`TC-33-${c}-UI-01`, c, { ...BR, title: 'Browser: a file larger than 10 MB is stopped by the client-side check (no request is sent); UX control only, the server-side limit is TC-33-' + c + '-01' });
    pa(`TC-34-${c}-01`, c, { title: 'Hostile filenames (../, ..\\, absolute, encoded, NUL, CR/LF, long, markup, unicode) never influence the storage key or overwrite another object; the stored original filename is a safe basename and the download header is safe' });
  }
  pa('TC-34-STU-02', 'STU', { title: 'Namespace isolation: a student upload with a hostile filename stays inside assignment-<a>/student-<s>/; another student\'s object and a sentinel object in the same bucket are unchanged' });
  for (const n of ['30', '31', '32', '33', '34']) pa(`TC-${n}-ADM-NA`, 'ADM', { title: `${CATEGORY_TITLES['TC-' + n]} (NOT APPLICABLE: Admin has no upload workflow)`, kind: 'source-inspection', environment: 'source inspection (no server started)', not_applicable: ADM_NA });
  add('TC-33-ALL-01', { portal: 'All portals (storage)', title: '[Storage] The bucket limits are enforced by Storage itself, independent of the application: a PDF of 10485760 bytes is stored, 10485761 bytes and a non-PDF MIME are refused by the storage API (probe keys under g04-probe/, removed afterwards)', kind: 'runtime', environment: 'test project Storage API (service role, synthetic probe keys)' });
  add('TC-37-ALL-01', { portal: 'All portals', title: '[All portals] Signed URL expiry: source inspection of all four backends and frontends finds no createSignedUrl/signed/public URL use; files are streamed by the backend after an application authorization check', kind: 'source-inspection', environment: 'source inspection (no server started)', not_applicable: 'No signed URLs are used (source evidence in the record), so there is no expiry to test.' });
  add('TC-37-ALL-02', { portal: 'All portals (storage)', title: '[Storage] Supporting control for TC-37: the buckets are private; an anonymous request to the public and authenticated storage URL of a stored object and a download without a token do not return the object', kind: 'runtime', environment: 'local backend + test project Storage API (anonymous requests)' });
  return s;
}
