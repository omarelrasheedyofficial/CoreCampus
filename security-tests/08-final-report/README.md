# 08-final-report: results, reports and evidence index

Everything here is generated from, or written about, actual executions. Nothing was typed in as a result. Latest record per scenario counts; failed records are never deleted; BLOCKED is never PASS.

## Folder map

| Folder / file | What it contains |
|---|---|
| `results.json`, `results.csv`, `report.html` | All execution records and the latest result per scenario. Rebuilt by `npm run security:report` (these three stay in this folder because the report generator writes here). |
| `invalid-run-records.json` | Placeholder runs flagged `excluded_from_latest` (kept in all outputs, never deleted). |
| `01-group-reports/` | One report per group (`GROUP-02` to `GROUP-08`), Group 07 closeout, checklist and limitations register, Group 08 handover and owner checklist, Group 01 before/after comparisons. |
| `02-final-assessment/` | Start here for the coursework: `FINAL-SECURITY-ASSESSMENT.md`, `FINDINGS-AND-REMEDIATION.md`, `FINAL-TEST-STATISTICS.md`, `TEST-COVERAGE-SUMMARY.md`, `ROLE-PERMISSION-MATRIX.md`, `COURSEWORK-SECURITY-SUMMARY.md`, `REDACTION-REPORT-G08.md`. |
| `03-findings-investigations/` | Detailed write-ups of single findings: `F-G06-02` (Railway edge 502) and `F-G07-03` (client IP: investigation, diagnostic package, diagnostic results, remediation). |
| `04-deployment-and-operations/` | Procedures and rollout records: production deployment and migration 005, Admin deploy and verify, Student/Lecturer/Lab Teacher rollout, TC-54 auth limiter procedure, Supabase Auth configuration review. |
| `ADMIN-REDIS-DEPLOY/` | Redis runbooks and the production verification data (kept here because scripts write to and read from it). |
| `evidence/` | `npm audit` and Semgrep scan reports, per-group scan files. |
| `evidence-g08/` | Group 08 regression and retest logs. |
| `archive/` | Original application files before each approved fix (with hashes) and earlier result sets. Historical evidence: do not delete. |
| `scripts/` | Generators: `gen-final-docs.mjs`, `gen-g08-stats.mjs`, `update-coverage-matrix.mjs`. |

## Regenerate after new runs (from `D:\LLMs_system\security-tests`)
```powershell
npm run security:report
node 08-final-report/scripts/gen-g08-stats.mjs
node 08-final-report/scripts/gen-final-docs.mjs
node 08-final-report/scripts/update-coverage-matrix.mjs
```
