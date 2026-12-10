# 06-browser-network-security (Group 06: TC-43 to TC-49)

CORS, HTTPS/HSTS, CSP, clickjacking, CSRF, sensitive caching and error disclosure.
- Isolated: real backends of the four portals in NODE_ENV=production against the test project plus Chromium (`tests/http.test.mjs`, `tests/browser.pw.spec.mjs`).
- Production, read-only (owner-approved): `production-verify.mjs` (GET/OPTIONS only, origins in `production-origins.json`).
- Run: `node shared/reporting/run.mjs --group 06` (targeted: `--only ID1,ID2`). Registry: `shared/config/group06-scenarios.mjs` -> `scenarios-06.json`.
- Evidence: `evidence/execution-logs/`, `evidence/normalized/`. Report: `../08-final-report/01-group-reports/GROUP-06-REPORT.md`.
