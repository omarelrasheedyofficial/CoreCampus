# Group 07: accepted limitations (the 8 BLOCKED scenarios)

Owner accepted these as documented testing limitations (2026-12-05). None is converted to PASS: the evidence is insufficient. No further manual testing was requested and production configuration is unchanged.

| Scenario | Why BLOCKED | Security implication | Recommended future verification |
|---|---|---|---|
| TC-53-PROD-ADM-02 | Railway shows deployment IDs, not the full Git commit SHA, so "deployed code = reviewed commit" is not proven (Admin: 2c7feb12, then 22ac7951 and 9d6520d5). Redis connection, variables and logs ARE evidenced. | Low: behaviour is confirmed by startup logs and production keys; provenance of the build is not cryptographically tied to a commit. | Owner opens the deployment's source link in Railway/GitHub (commit shown there) and records the SHA. |
| TC-53-PROD-STU-02 | Same (b2622da0, then 821e7ace). | Same. | Same. |
| TC-53-PROD-LEC-02 | Same (e93cde5d, then 385474aa). | Same. | Same. |
| TC-53-PROD-LAB-02 | Same (38dc74c9, then a341ea1b). | Same. | Same. |
| TC-53-PROD-ADM-07 | After the production restart, the Redis scan following the first post-restart request was never taken, so the post-restart counter behaviour is only partly evidenced (persistence itself is PASS in TC-53-PROD-ADM-06). | Low: counters were shown to survive the restart; the ADM-07 question is whether a request after restart continues the old window. | At the next planned restart: one `GET /api/health`, then SCAN/GET/TTL before and after. |
| TC-53-PROD-STU-07 | Same for Student. | Same. | Same. |
| TC-53-PROD-ALL-03 | The 100.64.0.1 keys are now captured and the Lecturer and Lab Teacher ones match their deployment healthcheck to the second (value 1), but Admin (3) and Student (2) hold more hits than their deployment healthchecks explain, and Redis does not record the caller. See `ALL-03` reconciliation below. | The shared 100.64.0.1 bucket (600 per 15 min) is the fallback for peer-only traffic. Internet callers always carry X-Real-IP and cannot enter it; a service inside the Railway environment (private network) could, and could exhaust it for the healthcheck only (deployment-time check, so low impact). | Optional: a short log-only counter of requests that fall back to the peer address, or Railway HTTP logs for the window. Not needed to run safely. |
| TC-54-ALL-SUP-02 | E-mail enumeration protection of Supabase Auth cannot be shown from dashboard settings; it needs a deliverable test mailbox and sign-up/sign-in responses compared for existing vs new addresses. Settings seen: sign-up ON, confirm e-mail OFF, CAPTCHA OFF, leaked-password protection OFF. | Medium-Low: possible sign-up enumeration and bulk sign-up (see `SUPABASE-AUTH-CONFIGURATION-REVIEW.md`). | Test with an owned mailbox in a test project; and apply the review's recommendations (disable open sign-up, leaked-password protection, CAPTCHA with frontend support). |

## ALL-03: 100.64.0.1 key reconciliation (from the four retests)
| Key | Value | TTL at final scan | Healthcheck (deploy log) | Reading |
|---|---|---|---|---|
| `cc:rl:admin:api:100.64.0.1` | 3 | 27 | 22:50:42 (22ac7951), 22:53:39 (9d6520d5) | 2 healthchecks explain 2 at most; third unattributed |
| `cc:rl:student:api:100.64.0.1` | 2 | 584 | 23:09:28 (821e7ace) | one healthcheck explains 1; second unattributed |
| `cc:rl:lecturer:api:100.64.0.1` | 1 | 772 | 23:16:58 | TTL implies read ~128 s after the healthcheck: matches |
| `cc:rl:lab-teacher:api:100.64.0.1` | 1 | 786 | 23:21:03 | TTL implies ~114 s: matches |
Mechanism: the healthcheck has no X-Real-IP, so the middleware keeps the socket peer `100.64.0.x` (designed fallback; `ipKeyGenerator` still applied). The original "three value-1 keys" under the old behaviour cannot be re-observed, so ALL-03 stays BLOCKED (record `RUN-` of `record-all03-reconciled.mjs`).

## Closure statement
Group 07 is closed with these documented limitations. Open decisions outside the group: merge `fix/client-ip-trusted-proxies` into `main`, `pdfjs-dist` upgrade (F-G07-SCA-01), Supabase recommendations. Group 08 not started; it needs the owner's explicit authorization.
