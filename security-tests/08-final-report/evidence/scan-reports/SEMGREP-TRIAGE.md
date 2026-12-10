# Semgrep SAST: run and triage (2026-12-05)

Tool: Semgrep 1.187.0, run locally with `--metrics=off` (rules downloaded from the Semgrep registry; no source uploaded).
Rule packs: p/javascript, p/typescript, p/nodejs, p/expressjs, p/react, p/owasp-top-ten.
Scope: `src` (React front end) and `backend/src` of the four portals; excluded `node_modules`, `dist`, `certs`, `.env*`.
Raw output: `semgrep-raw.json` (same folder). 400 files scanned, 0 skipped.

## Result: 6 findings, all one rule (`express...direct-response-write`, CWE-79, WARNING)

| Portal | File | Line |
|---|---|---|
| Lecturer | backend/src/modules/materials/materials.controller.js | 29 |
| Lecturer | backend/src/modules/submissions/submissions.controller.js | 12 |
| Lab Teacher | backend/src/modules/materials/materials.controller.js | 29 |
| Lab Teacher | backend/src/modules/submissions/submissions.controller.js | 12 |
| Student | backend/src/modules/materials/materials.controller.js | 12 |
| Student | backend/src/modules/submissions/submissions.controller.js | 14 |

## Triage: all 6 FALSE POSITIVE (not exploitable as written)

The rule flags `res.send(buffer)` because the body could be HTML. In these six download handlers:
- The body is a stored PDF `Buffer`, not a string built from user input.
- The `Content-Type` is not client-controlled: upload code sets `mimeType: 'application/pdf'` (upload.middleware.js) and the submission download hard-codes `'application/pdf'`.
- The response uses `res.attachment(filename)` (download, not inline), `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
- Only PDFs pass upload validation (Group 04: 47 PASS).

Residual note: the stored `mime_type` column is read back for materials; it is only ever written from the hard-coded value, so there is no path for a user to set it.

## Coverage gaps
- 3 `PartialParsing` notices (JSX syntax Semgrep could not fully parse, a few columns each): admin `UserDetailPage.jsx:95`, lecturer and lab-teacher `AssignmentSubmissionsPage.jsx:102`. The rest of those files was analysed.
- Pattern-based tool: it does not find missing authorization checks or business-logic flaws. Those are covered by the runtime groups 01-07.
- Rules are community packs, not a tuned custom ruleset.
