# Closing the last evidence gaps: commit SHA verification (TC-53-PROD-*-02) and TC-54-ALL-SUP-02

Nothing in this document was executed. It is the procedure and the exact requirements; the results stay BLOCKED until the evidence below exists.

## 1. Commit SHA verification for the four portals (TC-53-PROD-ADM-02, STU-02, LEC-02, LAB-02)

**What is already verified (owner screenshots):** the Redis-connected log line, 1 replica, healthcheck path `/api/health`, restart policy. **What is missing for each portal:** the full Git commit SHA (and branch) of the running deployment. A deployment message or a Railway deployment ID (for example `38dc74c9`) is not a commit SHA and is not accepted as proof.

**Procedure (do it once per portal, during the consolidated deployment):**

1. In the release worktree, print the full SHA that will be deployed:

```powershell
git -C D:\CoreCampus-g07-candidate rev-parse HEAD
```

2. In Railway, open the portal service, then the deployment, then **Details**, and take a screenshot where the **full 40-character commit SHA** and the branch name are both visible (Railway shows it under the deployment source, or hovering the short SHA). If Railway only shows the short SHA, copy it from the deployment's link to GitHub (the URL contains the full SHA).
3. Compare: the Railway SHA must equal the SHA printed in step 1. Write both into the evidence note for that portal.
4. Send me the four screenshots (one per portal). I will record each portal's `-02` result from them. A mismatch is recorded as FAIL, a match as PASS; anything not visible stays BLOCKED.

**Optional automated cross-check (no production change):** after deployment, a read-only `GET /api/health` can return the build SHA only if the service exposes it; the current code does not, so the Railway page is the evidence.

## 2. TC-54-ALL-SUP-02 (no account enumeration on password recovery)

**Why it is BLOCKED:** the synthetic test addresses use `campuscore.test`, which is not deliverable. Supabase answers `400 email_address_invalid` for the existing account but `200` for the unknown one, so the difference comes from the test data, not from the provider. The comparison is only valid with a **deliverable** address.

**Exact requirements (isolated test project only; production must not be used):**

1. A real mailbox that the owner controls, on a normal domain, **not** the owner's personal address unless the owner explicitly decides so. A free, disposable-style mailbox created for the project is enough.
2. That address is created as a confirmed user in the **test** Supabase project (the owner or I create it with the test service key already in the safe configuration).
3. One address of the same domain that does **not** exist as a user (for the comparison).
4. Owner approval to send at most **two** recovery requests (one existing, one unknown); this stays inside the provider's e-mail rate limit.
5. Pass criterion: the two responses have the same HTTP status and the same body shape. A different status or body is recorded as a FAIL (a finding about the provider setting, not about CampusCore code).

The test script is already written (`07-monitoring-rate-limiting/tests/zz-supabase-auth.test.mjs`); it only needs the two addresses in the safe test configuration.

## 3. Summary of what each result needs

| Scenario | Needs from the owner |
|---|---|
| TC-53-PROD-ADM-02 / STU-02 / LEC-02 / LAB-02 | one Railway screenshot per portal with the full SHA, plus `git rev-parse HEAD` output |
| TC-54-ALL-SUP-02 | a deliverable test mailbox, a non-existing address on the same domain, approval for two requests |
