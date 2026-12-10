# Group 08 report: final regression and security assessment (2026-12-06)

## 1. Scope and environments
Group 08 has no scenario registry of its own (no invented IDs). It is a regression of Groups 01-07 plus triage, targeted remediation and release reconciliation. Evidence environments are kept apart:
- **ISOLATED**: Supabase test project + real application code of branch `fix/release-reconcile-g01-g07` (worktree `D:\CoreCampus-g07-candidate`), synthetic data only. Groups 02, 03, 04, 06 were rerun here.
- **TEST DOUBLE**: Node RESP server, NOT real Redis (Group 07 rate-limit persistence/sharing scenarios).
- **PROD (owner-supplied observations)**: Groups 05-07 production readings from earlier sessions. Not repeated; nothing was sent to production in Group 08.
- **Source inspection**.
**Nothing from the reconcile branch is production-verified.** Production still runs `ddc3c9d` + `959f573`.

## 2. Results (latest result per scenario; see FINAL-TEST-STATISTICS.md)
| Scope | Total | PASS | FAIL | BLOCKED | N/A |
|---|---:|---:|---:|---:|---:|
| Registered scenarios | 560 | 528 | 1 | 11 | 20 |
| Aggregate incl. 7 unregistered entries | 567 | 534 | 2 | 11 | 20 |
| Group 07 | 129 | 120 | 0 | 8 | 1 |
Baseline (start of Group 08): registered 526/3/11/20, aggregate 532/4/11/20. Historical execution records: 4,831 (all retained).

## 3. Regression on the reconcile branch (ISOLATED)
Group 02 (36/37 first pass), 03, 04, 06 reran sequentially. First pass failures were all test-side: overlapping runners contaminated fixtures; an invalid stub PDF (correctly rejected by the new PDF structure check); missing `.runtime` folder; a combined Playwright run aborted by the production spec and left 23 UI scenarios SKIPPED. After harness fixes and targeted reruns (`evidence-g08/retest-targeted-1.log`, `-2.log`) every one is PASS; no application defect was found in the reconcile code.
Excluded records: 14 placeholder BLOCKED records of `TC-43..49-PROD-ALL-01` from two runs without production origins are flagged `excluded_from_latest` via `08-final-report/invalid-run-records.json` (kept in all outputs, never deleted) so the genuine earlier production results stay "latest".

## 4. Disposition of the four baseline FAIL entries
| Entry | Disposition |
|---|---|
| TC-40-ALL-02, TC-42-ALL-02 | Real finding F-G05-01 (anon/authenticated could reach `schema_migrations` and 14 sequences). Fixed on the isolated test project (`fixes/apply-g05-testdb-revoke.mjs`, rollback SQL provided); retest PASS, evidence `05-database-security/evidence/g08-testdb-revoke.json`. Production needed no change: the owner had already revoked the sequence grants and `schema_migrations` does not exist there (TC-40-PROD-01/-02, TC-42-PROD-01 PASS). |
| TC-49-PROD-ALL-01 | Stays FAIL. Malformed percent-encoded URL gets a Railway edge 502 before reaching the app: platform limitation, no application disclosure. Not fixable in code. |
| UNREGISTERED:[runner-error] (Group 03) | Harness defect (no tests matched an argument); not a control failure. Preserved; later valid runs exist. |

## 5. Release gap and dependency
- 38 files of Group 01-06 fixes were missing from the release tree; applied in commit `ce40e98`, tested.
- `pdfjs-dist` 5.7.284 -> 6.5.438 (`a21d629`): advisory GHSA-hq66-cqwq-w95j concerns viewer script execution; this application only parses PDFs in Node, so real exposure is low, but the upgrade is applied and PDF tests pass.

## 6. Remaining BLOCKED (11, accepted as justified)
TC-11-ADM-X2, TC-12-ALL-03 (test project cannot reproduce), TC-29-ALL-DB-02 (schema drift), and the 8 Group 07 items (platform logs/SHA, replica count, restart sequence, 100.64.0.1 origin, Supabase auth limits). Reasons are in `GROUP-07-LIMITATIONS-REGISTER.md`.

## 7. Conclusion
Independent work is complete. Final closure for production depends on the owner deploying the reconcile branch and applying migration 005 (`GROUP-08-OWNER-CHECKLIST.md`). This report does not claim the application is secure.

## 8. TC-49-PROD-ALL-01 targeted closure (2026-12-06)
Investigated again: the 502 `upstream error` is produced by the Railway edge (`server: railway-hikari`, text/plain); the same URLs return 404/400 JSON from all four real backends on the reconcile branch. Not fixable in code; FAIL retained, classified platform limitation. Details: `F-G06-02-TC-49-INVESTIGATION.md`. No code changed, no production request sent, counts unchanged. Group 08 testing is closed.
