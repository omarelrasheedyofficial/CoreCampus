# Environment parity (production -> isolated test project)

Goal: make the test project equivalent to production **for the controls under test**, without copying user data or credentials and without touching production.

| Step | Who | What | Output |
|---|---|---|---|
| 1 | done | Gap analysis from code and repo | `GAP-ANALYSIS.md` |
| 2 | **you** | Run `snapshot.sql` once in the **production** SQL editor (SELECT-only, catalog metadata) | save the CSV as `env-parity/production-snapshot.csv` |
| 3 | **you** | Fill `MANUAL-SETTINGS-CHECKLIST.md` (Auth/Storage/API settings) | send the filled table |
| 4 | me | Diff production vs `test-project-snapshot.json`; list every difference that affects a tested control | diff report for your approval |
| 5 | me, after approval | Apply the approved SQL objects/settings to the **test project only** (no data, no credentials) | parity report |
| 6 | me | Re-run Group 01 and compare with the first run | updated Group 01 report |

Safety: `snapshot.sql` has no INSERT/UPDATE/DELETE/DDL; `snapshot.mjs` (test project) runs it in `BEGIN READ ONLY` and refuses any other target. Nothing in this folder contains a key or password.
