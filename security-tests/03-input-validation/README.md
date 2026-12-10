# 03-input-validation (Group 03)

Input validation and business logic: TC-26 reflected XSS, TC-27 input validation, TC-28 mass assignment, TC-29 business rules.
Registry: `shared/config/group03-scenarios.mjs` -> `scenarios-03.json` (`node shared/config/gen-scenarios-03.mjs`). Matrix stays at 35 categories.

| File | Evidence type |
|---|---|
| `preflight.mjs` | identity (DB/Auth/storage/backend/browser), schema drift review + state file, fixtures, Admin OTP harness, preserved remediations |
| `tests/tc27-*.test.mjs` | live API + DB (Supertest + pg), per portal; positive control + rejection matrix + before/after DB snapshot |
| `tests/tc28-*.test.mjs` | live API + DB; protected columns compared in the database |
| `tests/tc29-*.test.mjs` | live API + DB (controlled-time fixtures only for deadlines/graded state) |
| `tests/db-level.test.mjs` | direct SQL on the isolated test DB inside rolled-back transactions; drift-dependent probes are BLOCKED until the schema is aligned |
| `tests/tc26-api.test.mjs` | live API (Supertest): marker never reflected, JSON + nosniff |
| `tests/tc26-source.test.mjs` | source inspection (no server started) |
| `tests/tc26-ui.pw.spec.mjs` | Playwright against the real frontends + backends + test project |
| `lib/g03.mjs` | shared harness (fixture `G03-*`, snapshots, safe-error checks, transient-503 replay) |
| `cleanup.mjs`, `scan-evidence.mjs` | removes only G03 synthetic data; post-run redaction scan |

Run (approved groups only): `node shared/reporting/run.mjs --group 03`. Schema sync proposal (NOT applied): `env-parity/g03-proposal/`.
