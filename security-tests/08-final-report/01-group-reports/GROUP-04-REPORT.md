# Group 04 report: File upload and storage security (TC-30, TC-31, TC-32, TC-33, TC-34, TC-37)

Consolidated result (latest verified run per scenario, 53 registered scenarios): **47 PASS, 0 FAIL, 0 BLOCKED, 0 SKIPPED, 6 NOT APPLICABLE**.
Nothing in production was contacted, nothing was deployed to Railway, no database/schema change was made. Application code changed only for the approved fix in section 4.

## 1. Runs (execution dates and run IDs preserved)
| Run ID | Date (UTC) | Scope | Result |
|---|---|---|---|
| `RUN-20261204T182421Z-G04` | 2026-12-04 18:24 | full group, first official run | 42 PASS, 5 FAIL (3 real defect, 2 test bug), 6 N/A. Kept. |
| `RUN-20261204T183133Z-G04` | 2026-12-04 18:31 | full group, after the test fix | 44 PASS, 3 FAIL (the defect), 6 N/A. Supplies the results of the scenarios that were not retested. |
| `RUN-20261204T185041Z-G04` | 2026-12-04 18:50 | **targeted retest** after the approved fix (13 scenarios + preflight) | 19 PASS, 0 FAIL. |
| `RUN-20261204T190214Z-G04` | 2026-12-04 19:02 | **targeted retest** after the F-G04-02 / F-G04-03 fixes (17 scenarios + preflight): TC-32-*-01, TC-34-*-01 and valid-PDF controls TC-30-*-01, TC-31-*-01, TC-33-*-01, TC-30-LEC/STU-UI-01 | 23 PASS, 0 FAIL. Counts above unchanged (47 PASS / 6 N/A). |
An interrupted third full run (started only to add the PF-07 id) was stopped and its synthetic data cleaned; it produced no result file. Per the agreed strategy no further full rerun was done: passing scenarios keep their earlier evidence and run IDs; the central report takes the latest record per scenario. The new `--only <ids>` runner option records only the selected scenarios (a normalized-file repair for the first use of it is noted in that run's `runner_notes`).

## 2. Preflight (all PASS, run 185041; PF-07 source inspection recorded in the same run)
| ID | Result | Detail |
|---|---|---|
| PF-01 | PASS | Auth/API, database and **Storage API** resolve to the one allowlisted test project; storage was probed independently (an object written through the Storage API appears in the DB storage schema of the same project and was removed); portal `.env` files (production) never loaded; frontend env generated for the test project |
| PF-02 | PASS | Upload surface derived from source: Lecturer `POST /api/lecture-sections/:id/materials`, Lab Teacher `POST /api/lab-sections/:id/materials`, Student `PUT /api/assignments/:id/submission`; **Admin has no upload route and no multer**. Rules and file hashes in `04-file-security/evidence/config-under-test.json` |
| PF-03 | PASS | Both buckets private, PDF-only, 10485760-byte limit (read from the Storage API); the application limit (multer, `MAX_UPLOAD_MB` default 10) equals it. S4 differences recorded (below) |
| PF-04 | PASS | Synthetic accounts sign in; G04 fixture create/drop and a storage round trip work |
| PF-05 | PASS | FIX-01/04/06, the two Group 03 fixes and the S1/S2 sync are present |
| PF-06 | PASS | Approved-group gate (04 added after your approval), no G04 leftovers |
| PF-07 | PASS | Source inspection with scanner positive control: Admin has no upload workflow; no signed/public URL use anywhere |

## 3. Results per category and portal (consolidated)
| Category | Lecturer | Lab Teacher | Student | Admin | Shared | Total |
|---|---|---|---|---|---|---|
| TC-30 valid PDF | 5 PASS | 5 PASS | 3 PASS | N/A | | 13 PASS, 1 N/A |
| TC-31 extension | 2 PASS | 2 PASS | 2 PASS | N/A | | 6 PASS, 1 N/A |
| TC-32 fake PDF / MIME / signature (+ malformed multipart) | 3 PASS | 3 PASS | 3 PASS | N/A | | 9 PASS, 1 N/A |
| TC-33 size | 2 PASS | 2 PASS | 2 PASS | N/A | 1 PASS (Storage) | 7 PASS, 1 N/A |
| TC-34 filename / traversal | 1 PASS | 1 PASS | 2 PASS | N/A | | 4 PASS, 1 N/A |
| TC-37 signed URL | | | | | 1 PASS (private-bucket supporting control) | 1 PASS, 1 N/A (TC-37-ALL-01) |
Evidence types: live API + DB + Storage 28, browser (Playwright) 12, source inspection 7 (incl. N/A and PF-07), preflight 6.
Client-side checks (type, name, 10 MB) are recorded as UX controls (`*-UI-01`); every server-side claim is proven by direct API calls, DB rows and the Storage API, not by the UI.

What was verified, by category:
- **TC-30:** valid PDF accepted through the API and the real UI forms; DTO, DB row, stored object (size, MIME, bytes by hash) and key shape `lecture-sections|lab-sections/<id>/<uuid>.pdf` / `assignment-<a>/student-<s>/<uuid>.pdf`; owner, enrolled student and owning teacher can retrieve (attachment, nosniff, no-store); dropped student, other teacher, wrong role and no token denied; resubmission replaces only the student's own object.
- **TC-31:** 16 disallowed names (.txt .exe .php .html .svg .js .docx .zip .pdf.exe .pdfx, no extension, trailing dot ...) rejected 400 although content is a valid PDF with MIME application/pdf; `.pdf`/`.PDF` controls accepted; nothing stored by rejections.
- **TC-32:** text/HTML/JS content named .pdf, whitespace/BOM/lowercase/truncated signature, valid PDF declared text/plain / octet-stream / image/png / x-pdf, empty file, missing file, wrong field name, two files: all 400, nothing stored. Malformed multipart envelopes (section 4): now 400.
- **TC-33:** exactly 10485760 bytes accepted and stored with that size; 10485761 and 11 MiB rejected with 413; nothing stored; Storage itself also refuses 10485761 bytes and a non-PDF MIME in both buckets (Storage answers HTTP 400 with `statusCode 413/415` in the body).
- **TC-34:** 14 hostile filenames (`../`, `..\`, absolute, encoded, CR/LF, 400-char, markup, unicode, reserved name ...): the key is always server-generated, the stored name is a safe basename (max 255), download headers have no CR/LF, sentinel objects inside and outside the namespace unchanged, path-like ids in the URL rejected, student 1 cannot touch student 3's object.
- **TC-37:** **NOT APPLICABLE**: no `createSignedUrl`/signed/public URL anywhere (source scan of 4 backends and 4 frontends with a positive control); downloads are streamed by the backend after an authorization check. Supporting control TC-37-ALL-02: both buckets private; anonymous public/authenticated storage URLs do not return the object (service-role control proves the object exists).
- **Admin:** NOT APPLICABLE for TC-30..34 (no upload workflow; `config/storage.js` is imported by no module).

## 4. Findings
**F-G04-01 (Low, FIXED and retested): malformed multipart upload returned HTTP 500.** Scenarios TC-32-LEC-02, TC-32-LAB-02, TC-32-STU-02.
- Observed: multipart without a boundary, a body truncated before the closing boundary and a NUL byte in the filename header answered 500 "An unexpected error occurred." on all three portals.
- Root cause: busboy (inside multer) reports malformed multipart as a plain `Error` ("Boundary not found", "Unexpected end of form", "Malformed part header"), not a `MulterError`, so the shared error middleware skipped its 400 branch and used the generic 500 branch. No leak (generic message; detail only in the server log), nothing stored; impact is a client error reported as a server error (noise, misleading monitoring, easy to trigger).
- Fix (approved): `lecturer-portal`, `lab-teacher-portal` and `student-portal` `backend/src/middleware/upload.middleware.js` (identical change): `uploadSinglePdf` now wraps the multer parser and maps known malformed-multipart parser errors to `AppError(400, "The upload request is malformed. Please choose a PDF file and try again.")`; `MulterError` (413 size, 400) handling and everything else are unchanged. Unknown errors still return 500 so real server faults are not masked.
- Retest (run 185041): the 6 malformed-envelope cases are 4xx with that message on all three portals, nothing stored, and a valid upload afterwards succeeds. Controls: TC-30-LEC/LAB/STU-01 and TC-30-LEC/STU-UI-01 (valid upload, API and real form), TC-32-*-01 (content/MIME rejections), TC-33-LEC-01 (413 and exact-limit acceptance) all PASS.
- Two earlier FAIL results were test bugs, not product defects: TC-33-LEC/LAB-01 read the wrong object after earlier blocks had filled the folder (fixed by selecting the new key), and the first TC-32-STU-UI-01 attempt did not accept the "Replace previous submission?" confirm dialog.

**F-G04-02 (Low, FIXED and retested; formerly H-G04-1): content validation was signature-only.** Fixed after your approval of the Group 04 results.
- Change: `backend/src/middleware/upload.middleware.js` in the Lecturer, Lab Teacher and Student portals (identical). `requirePdf` is now async; after the existing extension, MIME, signature and empty-file checks the buffer must parse as a PDF document with Mozilla **pdf.js** (`pdfjs-dist` ^5.7.284, actively maintained, added to the three backends' `package.json`). Parse only: no rendering, no `eval`, no system fonts, no XFA. A parse failure answers 400 "The file is not a valid PDF document. It may be corrupted or incomplete." The three controllers now `await requirePdf(...)`. No other upload logic changed.
- Retest (TC-32-LEC/LAB/STU-01, run 190214): markup after `%PDF-`, a bare signature, the old signature-only synthetic file, a half-truncated valid PDF and binary garbage after the header are all 400, nothing stored. Valid-PDF controls all PASS: TC-30-*-01 (API), TC-30-LEC/STU-UI-01 (real forms), TC-31-*-01 `.pdf`/`.PDF` controls, TC-33-*-01 (a valid 10485760-byte PDF still accepted and 10485761 still 413).
- Test-harness change: the synthetic `makePdf` used by Group 04 was only PDF-shaped, so it now produces a well-formed one-page PDF of exact size (`makeSigOnlyPdf` keeps the old file for the negative tests).
- Notes: pdfjs-dist 5.7 requires Node >= 22.13 (the Railway Node version was not checked and no deploy was made; pin Node accordingly before deploying). Parsing runs in-process on at most 10 MiB per request behind the existing upload limiter; a structural parse is not an antivirus scan (still out of scope), and a document with unusual but valid structure could in theory be refused.

**F-G04-03 (Info, FIXED and retested): over-long filename gave the misleading message "Only PDF files are allowed."** `cleanFilename` no longer truncates; `requirePdf` rejects a cleaned name longer than 255 characters with 400 "The file name is too long. Please rename the file so the name is at most 255 characters." Retest (TC-34-*-01, run 190214): 400- and 256-character names return that message with nothing stored; a 255-character name is accepted and stored whole. Note: this replaces the earlier silent truncation, so very long names that used to be cut to 255 are now refused.

**Former hypothesis H-G04-1 (superseded by F-G04-02):** A file that starts with `%PDF-` followed by non-PDF content (harmless markup in the probe) is accepted and stored. Mitigations observed: server-chosen content type `application/pdf`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, private bucket. The app does not verify a well-formed PDF (trailer, structure) or scan for malware. Proposal if wanted: structural PDF check (trailer/xref or a parser) and optional AV scanning; risk: false rejections of unusual but valid PDFs.

Observations (Info): `file.pdf ` (trailing space) is trimmed and accepted; `evil.exe.pdf` is accepted by design and harmless because the key never contains the filename; the upload limiter (40 requests / 15 min) is in memory per process (relates to deferred FIX-08, Group 07); 413 above the app limit was verified at the backend only, not through a Railway proxy.

## 5. S4 and schema state (not changed)
Test-only unique `storage_key` constraints were not relied on (keys are UUIDs, protection asserted at the API/Storage level); `submissions_grading_consistency` was not exercised (no grading in Group 04); `ON DELETE RESTRICT` was handled by child-first cleanup. Production parity of those controls remains unverified; no schema change was made. Bucket limits, MIME and privacy match the production snapshot (read from the Storage API for the test project).

## 6. Cleanup, redaction, limitations
- Cleanup (run 185041): 0 G04 semesters/courses/assignments/materials left, 0 stray probe objects, seeded fixtures intact (11 users, 5 courses, 14 enrollments), lecturer sign-in 200; synthetic audit rows written during the run removed. Fixture objects are also removed by listing their prefixes (covers objects with no DB row).
- Redaction scan over `04-file-security/evidence` and `08-final-report`: 2421 files, **0 findings**. Egress: 0 blocked attempts; only the test project hosts were contacted.
- Limitations: test project only; antivirus/content scanning, large-volume/DoS behaviour and signed URLs (not used) are out of scope; Group 04 does not claim manual TC-35/36 coverage.
- Still blocked from earlier groups: real expired JWT, real reset e-mail, real OTP e-mail delivery; FIX-08 deferred to Group 07; consolidated regression is planned for Group 08.

## 7. Commands
```
node shared/reporting/run.mjs --group 04                      # full group (first runs: 182421, 183133)
node shared/reporting/run.mjs --group 04 --only TC-32-LEC-02,...  # targeted retest (185041)
node shared/reporting/run.mjs --group 04 --only TC-32-LEC-01,...,TC-34-STU-01 plus the TC-30/31/33 controls   # 190214
node 04-file-security/scan-evidence.mjs 04-file-security/evidence 08-final-report
```
Redaction scan after the retest: 2479 files, 0 findings. Production, Railway and the database schema were not touched. Group 05 has **not** been started.
