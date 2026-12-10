# Group 08 morning handover (2026-12-06)

**Isolated verification is complete. Production verification of the reconcile branch has NOT happened.**

1. **Completed:** triage of the four FAILs; release gap found and closed on a local branch (38 files); `pdfjs-dist` upgrade; test-project grants fix; regression of Groups 02/03/04/06 on the reconcile branch; harness fixes; invalid-record exclusion mechanism; stats, coverage matrix, reports, procedures; redaction scan; branch pushed (new branch, no service tracks it).
2. **Final counts (latest per scenario):** registered 560 = 528 PASS / 1 FAIL / 11 BLOCKED / 20 N/A. Aggregate 567 = 534 / 2 / 11 / 20 (7 unregistered entries: 5 setup, 1 source inspection PASS, 1 historical runner-error FAIL). Records: 4,831.
3. **Automated/manual/hybrid (registered, from registry `kind`):** automated 454, hybrid 51, manual (owner evidence) 41, unknown 11 (8 Group-00/infra entries without `kind` and 3 blocked at definition). Details: `FINAL-TEST-STATISTICS.md`.
4. **Vulnerabilities found and fixed (this group):** F-G05-01 DB grants (test project fixed in Group 08; production was already fixed and verified by the owner in Group 05); release gap of Groups 01-06 fixes (in branch, not deployed); `pdfjs-dist` advisory (in branch, not deployed).
5. **Remaining:** TC-49 Railway edge 502 on malformed URL (platform, no disclosure); private-network trust of `X-Real-IP`; production lacks all reconcile fixes and migration 005 (Admin OTP cumulative lock); 11 justified BLOCKED.
6. **Changed application files:** the 38 files in `ce40e98` (Admin `identity.js`, `error.middleware.js`, `emailOtp.service.js`, `password.service.js`, `sections.service.js`, `users.service.js`, `validation.js`, migration 005, three frontend files; Student/Lecturer/Lab Teacher error/upload/password/validation/controller files, their frontend password files) plus `package.json`/lock for `pdfjs-dist` (`a21d629`).
7. **Branch / SHA:** `fix/release-reconcile-g01-g07`, HEAD `a21d6294f9f2ea9e5f3d977d3e4c0704fd856931` (parent commit `ce40e98`; base `959f573`). Pushed to origin. Not merged, not deployed.
8. **Regression:** ISOLATED test project, real code of the branch. Test-double Redis results for Group 07 are not real Redis. Production results are the earlier owner-supplied observations.
9. **Deployment readiness:** ready for owner-controlled staged deployment (Lab Teacher, Lecturer, Student, Admin) after migration 005; procedure `PRODUCTION-DEPLOYMENT-AND-MIGRATION-005-PROCEDURE.md`. Not ready to claim production fixed until the startup logs and the `to_regclass` check are recorded.
10. **Owner actions:** (a) apply migration 005, then deploy the branch portal by portal; (b) send the four startup logs. (Production grants need no action: already revoked by the owner and verified, TC-40-PROD-01/-02.) Everything else is optional. See `GROUP-08-OWNER-CHECKLIST.md`.

Deliverables: `GROUP-08-REPORT.md`, `FINAL-SECURITY-ASSESSMENT.md`, `FINDINGS-AND-REMEDIATION.md`, `COURSEWORK-SECURITY-SUMMARY.md`, `TEST-COVERAGE-SUMMARY.md`, `FINAL-TEST-STATISTICS.md`, `results.json/csv`, `report.html`, `REDACTION-REPORT-G08.md`.

**Update (TC-49):** re-investigated, platform limitation, FAIL retained, no code change and no new owner action beyond the optional Railway ticket. See `F-G06-02-TC-49-INVESTIGATION.md`. Group 08 testing is closed.
