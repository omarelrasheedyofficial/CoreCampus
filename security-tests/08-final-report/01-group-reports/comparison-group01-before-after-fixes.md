# Group 01: before vs after FIX-01/02/03

- Before: `RUN-20261204T114344Z-G01` (archived in 08-final-report/archive/run-3-before-policy-fix/)
- After: `RUN-20261204T120204Z-G01`

| | PASS | FAIL | BLOCKED | SKIPPED |
|---|---|---|---|---|
| Before | 148 | 0 | 3 | 0 |
| After | 162 | 0 | 4 | 0 |

## Transitions
- (new) -> BLOCKED: 1
- (new) -> PASS: 14
- BLOCKED -> BLOCKED: 3
- PASS -> PASS: 148

## Regressions (PASS before, not PASS now)
none

## New scenarios
- TC-09-ADM-05: PASS
- TC-09-ADM-06: PASS
- TC-09-ADM-07: PASS
- TC-09-ADM-08: PASS
- TC-09-ADM-09: PASS
- TC-09-ADM-10: BLOCKED
- TC-09-LAB-05: PASS
- TC-09-LAB-06: PASS
- TC-09-LAB-07: PASS
- TC-09-LEC-05: PASS
- TC-09-LEC-06: PASS
- TC-09-LEC-07: PASS
- TC-09-STU-05: PASS
- TC-09-STU-06: PASS
- TC-09-STU-07: PASS

## Remaining BLOCKED
- TC-09-ADM-04: The Admin portal keeps the user in an email-OTP step after sign-in (AuthContext status emailOtpRequired redirects every protected page, including /profile, back to /login). The one-time code is emailed through SMTP and stored only
- TC-11-ADM-UI-02: The Admin portal keeps the user in an email-OTP step after sign-in (AuthContext status emailOtpRequired redirects every protected page, including /profile, back to /login). The one-time code is emailed through SMTP and stored only
- TC-09-ADM-10: The Admin portal keeps the user in an email-OTP step after sign-in (AuthContext status emailOtpRequired redirects every protected page, including /profile, back to /login). The one-time code is emailed through SMTP and stored only
- TC-12-ALL-03: Cannot forge a token with Supabase's private signing key, and real tokens live 3600 s; a real expired token would need a 1 h wait or a shortened JWT expiry in the test project dashboard.
