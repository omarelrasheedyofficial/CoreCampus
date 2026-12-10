# 04-file-security (Group 04)

File upload and storage security: TC-30 valid PDF, TC-31 extension, TC-32 fake PDF/MIME/signature (+ malformed multipart), TC-33 size, TC-34 filename/path traversal, TC-37 signed URLs.
Registry: `shared/config/group04-scenarios.mjs` -> `scenarios-04.json` (`node shared/config/gen-scenarios-04.mjs`). Matrix stays at 35 categories.

| File | Evidence type |
|---|---|
| `preflight.mjs` | identity (storage verified independently of the DB), upload surface derived from source, bucket config, S4/cleanup prerequisites, fixtures + storage round trip, preserved remediations |
| `tests/uploads.test.mjs` + `lib/cases/tc30..tc37.mjs` | live API + DB + Storage (Supertest, pg, Storage API read-only); one backend per portal per category block (upload limiter is 40/15 min per process) |
| `tests/uploads-ui.pw.spec.mjs` | Playwright against the real frontends + backends (client-side checks recorded as UX controls only) |
| `tests/not-applicable.test.mjs` | source inspection: Admin has no upload workflow; no signed URLs (TC-37) |
| `lib/g04.mjs`, `lib/up.mjs` | harness: G04- fixtures, Storage API helpers, state snapshots |
| `cleanup.mjs`, `scan-evidence.mjs` | removes only G04 data and objects; post-run redaction scan |

Run (approved groups only): `node shared/reporting/run.mjs --group 04`.
