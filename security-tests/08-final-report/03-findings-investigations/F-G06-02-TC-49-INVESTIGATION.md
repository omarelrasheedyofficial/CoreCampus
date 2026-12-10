# F-G06-02 / TC-49-PROD-ALL-01 targeted investigation (Group 08, 2026-12-06)

**Verdict: Railway edge limitation. Not fixable in application code. TC-49-PROD-ALL-01 stays FAIL.** No new production request was sent.

## Evidence
1. **Original production result** (`RUN-20261204T203551Z-G06`, read-only): `GET /api/%E0%A4%A` returned HTTP 502 on all four portals; all other error cases were generic (401/404 JSON, no leaks).
2. **Response origin** (`06-browser-network-security/evidence/diag-production-malformed-url.mjs`, recorded in `GROUP-06-REPORT.md` F-G06-02): `server: railway-hikari`, `x-railway-edge`, `content-type: text/plain`, body `upstream error` (14 bytes). The application never emits text/plain or that body; its errors are JSON. Well-formed encodings (`/api/ok%20x`, `/api/%C0%AF`) reach Express and get the normal 404 JSON, so the portals themselves are reachable and healthy; only invalid percent-encoding is intercepted before the application.
3. **Same URLs against the real backends of the reconcile branch** (this investigation, isolated test project, loopback; log `evidence-g08/tc49-local-recheck.log`), all four portals (ADM, STU, LEC, LAB): `/api/%E0%A4%A` -> 404 `Endpoint not found.`; `/api/%zz` -> 404 same; `/%E0%A4%A` -> 400 `The request could not be processed.` All `application/json`, no stack, path or library text. TC-49-{ADM,STU,LEC,LAB}-01/-02 PASS (`RUN-20261205T225227Z-G06`).
4. Application logs for the production request were not available and are not needed: a request that Express never receives writes no application log. This is the one inference; it rests on points 2 and 3 (response headers/body are the edge's, and the application answers the identical URL with a non-5xx).

## Does the request reach Express?
Evidence says no (edge-generated response). Even if it did, the application (reconcile branch and the earlier code) answers 4xx JSON. No middleware can change a response that Railway's proxy produces before forwarding.

## Security impact
Confidentiality: none (generic 14-byte body, no version, path, stack or backend detail). Integrity: none. Availability: a malformed URL yields a 5xx from the edge for that single request only; it does not crash or degrade the application (the `/api/health` check and following requests were normal). Monitoring noise: 5xx counters at the platform may count such requests. Severity: Informational. Residual risk: low; scanners may report "5xx on malformed URL" as a false positive attributable to the platform.

## Why no application remediation
The only possible controls are in front of the application (Railway edge rules or a custom proxy/CDN that normalises or rejects bad encodings with a 400). Railway offers no setting for this and adding infrastructure is out of scope. A code change cannot influence it.

## Status
- TC-49-PROD-ALL-01: **FAIL** (criterion "no 5xx for client-error input" not met in production), retained; classification: platform limitation. Counts unchanged: registered 560 = 528 PASS / 1 FAIL / 11 BLOCKED / 20 N/A; aggregate 567 = 534 / 2 / 11 / 20 (the second FAIL is the historical Group 03 runner-error record, a test defect).
- Optional owner action (non-essential): raise with Railway support, or accept the platform behaviour in the coursework as a documented limitation.
- Files changed: none in the application. Documentation only.
