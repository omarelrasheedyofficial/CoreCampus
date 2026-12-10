# CampusCore automated security tests (KH6000CMD)

Separate test workspace; **this folder holds only tests, evidence and reports; application code lives in the portals' own folders** (approved fixes were applied there, see `08-final-report/02-final-assessment/FINDINGS-AND-REMEDIATION.md`). Its own `package.json` and `node_modules`.

## Status (2026-12-05)
Groups 00 to 07 are executed and consolidated; Group 08 (final regression) is **not started**. Latest result per scenario: 563 scenarios, 526 PASS, 6 FAIL, 11 BLOCKED, 20 NOT APPLICABLE (the report summary shows the 556 registered scenarios: 520/5/11/20; 7 unregistered records explain the difference) (see `08-final-report/02-final-assessment/TEST-COVERAGE-SUMMARY.md`). Open items: F-G07-01 (Redis rate limiting: store, persistence and auth-limiter storage verified in production on all four portals; restart persistence, enforcement, two-instance sharing and per-limiter isolation verified only in the isolated environment against a Redis TEST DOUBLE, not real Redis; see GROUP-07-COMPLETION-CHECKLIST.md; F-G07-03 candidate fix on local branch fix/client-ip-trusted-proxies, not deployed: see 08-final-report/03-findings-investigations/F-G07-03-REMEDIATION.md), F-G07-03 (limiter key is the platform edge address, observed on Admin; same source in all four portals), F-G07-SCA-01 (`pdfjs-dist` advisory), F-G06-02 (Railway edge 502), F-G05-01 (test project only). Start with `08-final-report/02-final-assessment/FINAL-SECURITY-ASSESSMENT.md`.
Group approval is still enforced one group at a time in `shared/config/approved-groups.json`.

## Tools
Vitest (API/DB/unit), Supertest (HTTP), Playwright Test (browser; own runner, `*.pw.spec.mjs`), `pg` (SQL), Node orchestrator in `shared/reporting/`.

## Commands (PowerShell, from `security-tests/`)
```powershell
npm run security:setup                     # Group 00 smoke checks + report
npm run security:test -- --group 00        # a single approved group
npm run security:test:all                  # all APPROVED groups only
npm run security:report                    # rebuild 08-final-report/results.{json,csv} + report.html
node shared/config/guard-cli.mjs <url>     # classify a target; contacts nothing
node shared/config/guard-cli.mjs --inspect # write redacted isolation report
```
Exit codes: 0 all pass, 1 any FAIL, 3 any BLOCKED, 78 nothing approved to run.

## Safety rules (enforced in code)
* `shared/config/guard.mjs` fails closed: only loopback, or hosts in `TEST_ALLOWED_HOSTS`, and never anything matching a service configured in the portal `.env` files (fingerprints only, values never printed).
* **Never run a portal backend from its own folder in tests**: it loads its own `.env` (production Supabase). Spawn it only with an explicit isolated environment after `assessEnvFile`/`assertSafeTarget` pass.
* Missing results are BLOCKED, never PASS. Raw outputs are kept under `<group>/evidence/execution-logs/<runId>/` (git-ignored); every run has a distinct run ID.
* Logs/reports pass through `shared/helpers/redact.mjs`.

## Results
`results.json`, `results.csv`, `report.html` in `08-final-report/` are generated only from real executions. `coverage-matrix.csv` holds one row per category with its status recomputed from the real results (`node 08-final-report/scripts/update-coverage-matrix.mjs`).
Infrastructure (`INFRA`) results validate tooling only and are not CampusCore control evidence.

## Isolated environment (required before Groups 01-07 live tests)
See `00-setup/README.md` and `.env.example`.
