# Group 07 close-out review (2026-12-05)

Read-only review of existing records and source. No application code changed, nothing deployed, no production request sent for this review. Group 08 not started.

## 1. Final state (latest result per scenario)
| | Scenarios | PASS | FAIL | BLOCKED | N/A |
|---|---|---|---|---|---|
| Group 07 | 112 | 87 | 2 | 22 | 1 |
| All groups, every latest record | 550 | 499 | 6 | 25 | 20 |
| All groups, registered scenarios only (what `report.html` shows) | 543 | 493 | 5 | 25 | 20 |

The 7-record difference is five Group 00 setup checks and one Group 04 source inspection (PASS, no registry ID) and the historical Group 03 runner-error record (FAIL, a test-side defect). A note with this rule was added to `TEST-COVERAGE-SUMMARY.md`, `FINAL-SECURITY-ASSESSMENT.md` and `README.md`.

## 2. TC-54 storage evidence (checked)
`TC-54-PROD-{ADM,STU,LEC,LAB}-01` are all PASS, each from its own run (`RUN-20261205T170843Z`, `...171615Z`, `...172002Z`, `...172219Z`). For every portal: HTTP 401, `RateLimit limit=10`, policy `10;w=900`, baseline empty, `auth` and `api` keys value 1, TTL 878 / 828 / 862 / 881, and reading time + TTL equals request time + 900 s within 1 s. Each run file points to the request JSON and the two redacted screenshots; all referenced files exist. The recorder derives PASS from those numbers (it can return FAIL); it does not set PASS by hand.

## 3. No fabricated or wrongly changed results
Status changes in Group 07: 61 across 112 scenarios; 13 went BLOCKED to PASS, all explained:
- `TC-53-{ADM,STU,LEC,LAB}-07`, `TC-53-ALL-09`, `TC-53-ALL-10`: BLOCKED because preflight PF-02 had an outdated policy; PASS in `RUN-20261205T123004Z` after PF-02 was corrected and the live tests actually ran (execution logs exist).
- `TC-53-PROD-*-01`: BLOCKED by a recorder defect (registry entries without items became placeholders), fixed and re-recorded (documented in the Group 07 report).
- `TC-54-PROD-{STU,LEC,LAB}-01`: BLOCKED "not executed yet" placeholders, replaced when each portal was actually run.
- Not changed to PASS, still BLOCKED: `TC-53/54-*-03`, `TC-53-*-04`, `TC-53-PROD-*-02`, `-ADM/STU-07`, `TC-53-ALL-08`, `TC-53-PROD-ALL-03`, `TC-54-ALL-SUP-02/03`. Original FAIL records are preserved in their run files.
- **Evidence-quality caveats (not fabrication, but weaker):** (a) `TC-53-PROD-LAB-06` PASS rests on readings the owner typed in chat (no screenshot, no timestamps); (b) all four restarts are the owner's statement, no Railway restart timestamps; (c) Lab Teacher deployed commit `38dc74c9` is not in the repository, so no SHA is verified for any service; (d) all Redis readings are owner-supplied console output, not read by me. To upgrade (a) and (b) the owner would send the Railway restart entry and a Lab Teacher before/after screenshot pair.

## 4. F-G07-03 (limiter key is not the client address): likely cause and safest fix
**Observation.** The client part of every key is `79.127.178.81` or `.82`, never the caller's address (`197.134.*.*`); it flips between the two for the same portal over time (Admin and Student `.82` then `.81`; Lecturer and Lab Teacher `.81` then `.82`) and stayed the same across a mobile-data to Wi-Fi change. Both addresses are in one /24 owned by the platform edge.
**Likely root cause (inference, not yet measured).** Express runs with `trust proxy 1`, so `req.ip` is the right-most `X-Forwarded-For` entry. If Railway's edge adds a second hop (one proxy appends the client, a second appends its own address), the right-most entry is an edge proxy address, and the limiter key becomes an edge address shared by every user passing through that proxy. Two edge proxies would explain the two alternating addresses. Railway documents `X-Real-IP` only, and staff replies on its forum say the hop count is not fixed.
**Impact.** All users behind one edge address share one bucket: 600 API and 10 authentication requests per 15 minutes for everyone. One noisy user can make others get 429 (availability), and per-user limiting is not achieved. A bypass by forged `X-Forwarded-For` is not possible in the three edge models I tested locally; the fourth model (edge leaves a lone forged value untouched) is excluded only by the production probe.
**Safest remediation (after approval).** 1. Run the prepared log-only diagnostic (branch `diagnostic-client-ip-logging`, masked addresses, `GET /api/health` only, capped at 50 lines) on Admin and the Postman probe to see the real header chain. 2. Then, depending on the chain, set `trust proxy` to the exact trusted hop count or to the platform's address ranges (never `true`), keep `ipKeyGenerator(req.ip)`, test locally with the 13 diagnostic tests extended to the observed chain, and roll out Admin first. 3. Do not switch to `X-Real-IP` or the leftmost `X-Forwarded-For` without the probe result. Rollback: revert the one setting. Details: `F-G07-03-INVESTIGATION.md`, `F-G07-03-DIAGNOSTIC-PACKAGE.md`.

## 5. `pdfjs-dist` advisory (F-G07-SCA-01)
- **Advisory:** GHSA-hq66-cqwq-w95j (CVE-2026-16633 per the search snippets), "PDF.js: Arbitrary JavaScript execution upon opening a malicious PDF", severity high, CWE-79. The `npm audit` JSON in `evidence/scan-reports/` shows CVSS score 0 / no vector (the registry record lacks one); a search snippet quotes 8.6 (CVSS 4.0). I could read only search snippets, not the full advisory page, so verify at https://github.com/advisories/GHSA-hq66-cqwq-w95j.
- **Affected versions:** `>=5.6.83 <6.2.108`. **Fixed in:** 6.2.108. `npm audit` offers `pdfjs-dist@6.5.438` (a semver-major change).
- **Installed:** `5.7.284` (`package.json` `^5.7.284`, lock file 5.7.284) in the Student, Lecturer and Lab Teacher backends; Admin and all frontends do not use it.
- **Dependency path:** direct dependency of each of the three backends (`campuscore-<portal>-portal-backend` > `pdfjs-dist`); no transitive path. Used only in `src/middleware/upload.middleware.js` (`isWellFormedPdf`), imported from `pdfjs-dist/legacy/build/pdf.mjs`.
- **Exploitability here (analysis, not proven):** the advisory is about PDF.js scripts running in the page that opens a malicious PDF. This code only parses an uploaded PDF in Node (`getDocument` with `isEvalSupported:false`, `enableXfa:false`, no rendering, no scripting, no page or browser context), so the described impact is unlikely to apply, but the library does parse attacker-supplied files in the backend, so the fix should still be applied.
- **Fix plan (needs approval, source change):** upgrade to a fixed version (6.2.108 or later), check the `legacy/build/pdf.mjs` path and Node engine requirement (5.7.284 needs Node 22.13+), rerun the PDF upload tests in the isolated environment (F-G04-02 scenarios), rerun `npm audit`, then deploy portal by portal. Alternative if the upgrade is not wanted now: document the risk acceptance with the reasoning above.

## 6. Which blocked scenarios really need production
| Scenario | Needs production? | Alternative |
|---|---|---|
| `TC-53-PROD-*-02` (SHA, "Redis connected" log, replicas) | read-only Railway dashboard, no traffic | owner screenshots |
| `TC-53-PROD-{ADM,STU}-07` | yes, but only one `GET /api/health` plus one Redis scan (no audit row) | none |
| `TC-53-PROD-ALL-03` (`100.64.0.1` keys) | read-only Redis and Railway healthcheck settings | none |
| `TC-53-ALL-08` (isolation per limiter) | partly done (api and auth separate on all four); OTP/upload would need real use | source review already shows prefix per `createRateLimitStore(name)`; could be re-scoped to source plus production observation |
| `TC-53-*-04` (sharing between instances) | literal test needs a second replica (approval) | accept as inference: the counter lives in Redis and survived restarts (`-06`), so it does not depend on the process |
| `TC-53-*-03`, `TC-54-*-03` (429 enforcement) | not recommended in production (shared bucket, audit rows, user lock-out) | enforcement logic is the library's; the Redis-backed headers already count down in production (599, 598, 597) and enforcement with the in-memory store passed in the isolated environment; a real Redis in the isolated environment would close it, but the owner declined one |
| `TC-54-ALL-SUP-02/03` (Supabase Auth limits) | no: dashboard setting, outside the application | owner screenshot of the Supabase Auth rate-limit page, or document as out of scope |
| `TC-53-PROD-ALL-02/04` FAIL (F-G07-03) | yes: the edge exists only in production | source review explains `req.ip`; diagnostic deploy + probe measures the edge |

## 7. Consistency check
- `results.json` has 3887 records; `results.csv` has 3887 data rows; latest-per-scenario recomputed from the JSON gives 550 (499/6/25/20), identical to `TEST-COVERAGE-SUMMARY.md`, `FINAL-SECURITY-ASSESSMENT.md`, `README.md`; `report.html` shows the 543-scenario view (493/5/25/20), reconciled in section 1. Group 07 112 = 87/2/22/1 in the JSON and the coverage summary. `coverage-matrix.csv` is in the workspace root and was regenerated.
- All screenshots referenced by the TC-54 and persistence records exist; client addresses are blacked out except the last octet; unredacted originals are only in `07-monitoring-rate-limiting/evidence/persistence/private-unredacted/` (not for submission). The redaction scan over all evidence folders reports no findings; no full public IP and no Redis URL with credentials in any text file.
- Known stale or open items: the Lab Teacher second-run readings (17:00:42, 17:01:22) are saved but not recorded; `GROUP-07-REPORT.md` section 7 still describes the earlier phases in their original wording (history, intentionally not rewritten).

## 8. Completion summary
Done: Redis rate limiting deployed and verified on all four portals (connection, prefixes, counters, TTL, 900 s window, restart persistence, authentication limiter storage); audit forgery (F-G07-02) fixed in source and retested in the isolated environment; original FAIL records preserved.
Open: F-G07-03 (key identity), F-G07-01 residuals (enforcement and multi-instance, documented limits), F-G07-SCA-01 (`pdfjs-dist`), evidence-only items (SHAs, logs, replica counts, `100.64.0.1` keys), Supabase provider limits. `main` consolidation (fast-forward to `ddc3c9d`) not executed.

## 9. Addendum (later on 2026-12-05): isolated Redis run
Sections 1 and 6 above describe the state before the isolated run. Current state: Group 07 114 = 101 PASS / 2 FAIL / 10 BLOCKED / 1 N/A; all groups 552 = 513 / 6 / 13 / 20 (registered only 545 = 507 / 5 / 13 / 20); 3,933 records. TC-53-{c}-03, -04, TC-54-{c}-03 and TC-53-ALL-08 are PASS from the isolated run against a Redis test double (not real Redis). See `GROUP-07-REPORT.md` section 8e and `GROUP-07-COMPLETION-CHECKLIST.md`.

## 10. Addendum (evening of 2026-12-05)
Current state: Group 07 125 = 114 PASS / 2 FAIL / 8 BLOCKED / 1 N/A; all groups 563 = 526 / 6 / 11 / 20 (registered only 556 = 520 / 5 / 11 / 20); 4,069 records. New: probes P2, P3 (closed), P4 recorded; Railway evidence for all four services recorded (partial: SHA and healthcheck interval not visible; the Lab Teacher value `38dc74c9` is a deployment ID, which explains the earlier SHA discrepancy and removes caveat (c) in section 3 as a contradiction, not as a verified SHA); Supabase rate-limit configuration recorded; candidate fix (opt-in X-Real-IP source, branch pushed, not deployed) tested; healthcheck interval dropped as a requirement (deployment-time checks). See `F-G07-03-REMEDIATION.md` and `GROUP-07-COMPLETION-CHECKLIST.md`.

## 11. Addendum (night of 2026-12-05)
Group 07 final: 129 = 120 PASS / 0 FAIL / 8 BLOCKED / 1 N/A; all groups 567 = 532 / 4 / 11 / 20 (registered 560 = 526 / 3 / 11 / 20); 4,079 records. F-G07-03 remediated for the tested public ingress; see `GROUP-07-COMPLETION-CHECKLIST.md`.
