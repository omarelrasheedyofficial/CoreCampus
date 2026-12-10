# 05-database-security (Group 05: TC-40, TC-41, TC-42)

Database-layer checks against the isolated `campuscore-test` project only (never production).
- `preflight.mjs` PF-01..PF-05 (identity + effective roles, fixtures, catalog inventory, preserved remediations, gate)
- `tests/tc40.test.mjs`, `tc41.test.mjs`, `tc42.test.mjs` (catalog inspection, live SQL under `SET LOCAL ROLE` in rolled-back transactions, live Data API)
- `lib/g05.mjs` harness, `cleanup.mjs` (synthetic G05 data, OTP fixture rows, audit rows since run start)
- Run: `node shared/reporting/run.mjs --group 05` (targeted retest: `--only TC-40-ALL-02,...`)
- Redaction scan: `node 04-file-security/scan-evidence.mjs 05-database-security/evidence 08-final-report`
- Evidence: `evidence/execution-logs/<run>/`, `evidence/normalized/`, `evidence/catalog-inventory.json`
