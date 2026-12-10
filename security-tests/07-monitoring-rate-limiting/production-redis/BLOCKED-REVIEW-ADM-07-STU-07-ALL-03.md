# Review of the Redis evidence for TC-53-PROD-ADM-07, TC-53-PROD-STU-07 and TC-53-PROD-ALL-03

Date of review: 2026-12-06. Method: re-reading the stored records and the owner-supplied Redis screenshots only. No production request, restart or configuration change was made. A scenario is resolved only if its **original** criterion is satisfied by the evidence.

## TC-53-PROD-ADM-07 and TC-53-PROD-STU-07

- **Original criterion:** after the restart, one more `GET /api/health` continues the surviving counter (RateLimit remaining below 597, reset below 900).
- **Evidence that exists:** the `-06` records (counter 3 before and 3 after the restart, TTL falling 826 to 760 for Admin and 873 to 823 for Student) prove that the counter **survived** the restart. They are PASS and are not changed.
- **What the `-07` request returned:** remaining = 599 and reset = 900, that is a fresh counter, not about 596.
- **Why this is not closed:** two explanations remain possible and the evidence cannot separate them: (a) the request was counted under a different Redis key, because the client part of the key was not stable before the F-G07-03 fix; (b) the counter was reset for new requests. A Redis `SCAN/GET/TTL` taken within 15 minutes after that one request would separate them. No such scan exists, and the window has long expired.
- **Why it cannot be repaired now:** repeating it needs a new production restart, which is outside this task (production must not be restarted or modified).
- **Note:** the F-G07-03 retests of 2026-12-05 (key ends in the caller's own address, TTL at most 900) make explanation (a) the likely one, but "likely" is not evidence. **Status: stays BLOCKED.**

## TC-53-PROD-ALL-03

- **Original criterion:** explain the origin of the three extra keys with client part `100.64.0.1` (value 1) seen earlier, and show they are harmless.
- **Evidence that exists:** the later scan lists four such keys, one per portal prefix. Two (Lecturer, Lab Teacher) match the Railway deployment healthcheck to within seconds (TTL 772 and 786, each holding exactly 1). Admin (3) and Student (2) hold more hits than the deployments explain; Redis does not record the caller.
- **Why this is not closed:** the keys that were originally observed under the old behaviour cannot be matched to the later scan, and the extra hits on Admin and Student are unattributed. Only Railway request logs of the time could attribute them.
- **Security reading (already documented):** the bucket for `100.64.0.1` is shared (600 requests per 15 minutes) and only receives peer-only traffic; internet callers always carry `X-Real-IP`. **Status: stays BLOCKED, accepted as a documented limitation.**

## What would close them (owner, optional)

1. ADM-07 / STU-07: during the consolidated deployment (when a restart is planned anyway), take a `SCAN cc:rl:<portal>:api:*` with `TTL` immediately after one `GET /api/health`, then run the retest scripts in this folder.
2. ALL-03: export the Railway HTTP log lines for the 100.64.0.x addresses of the retest window for the Admin and Student services.
