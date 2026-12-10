# Group 01: run 1 (pre-parity) vs retest (post-parity)

- Run 1: `RUN-20261204T091726Z-G01` (original results preserved in 08-final-report/archive/run-1-pre-parity/)
- Retest: `RUN-20261204T112919Z-G01`

| | PASS | FAIL | BLOCKED | SKIPPED |
|---|---|---|---|---|
| Run 1 | 107 | 2 | 22 | 0 |
| Retest | 128 | 1 | 2 | 0 |

## Transitions
- BLOCKED -> BLOCKED: 2
- BLOCKED -> PASS: 20
- FAIL -> FAIL: 1
- FAIL -> PASS: 1
- PASS -> PASS: 107

## Scenarios whose outcome changed
| Scenario | Run 1 | Retest | Retest note |
|---|---|---|---|
| PF-06 | BLOCKED | PASS | {"pgProcRows":1,"rpcStatus":200,"otpFunctionsPresent":"2/2 (issue_email_otp, verify_email_otp; relevant to Group 02)"} |
| TC-09-ADM-03 | BLOCKED | PASS | The portal text and backend policy do not require a symbol, while production Auth settings do; a password meeting only the portal policy is refused by Auth. See |
| TC-09-API-01 | FAIL | PASS | Auth enforced a policy at least as strict as these cases. |
| TC-09-LAB-03 | BLOCKED | PASS | The portal text and backend policy do not require a symbol, while production Auth settings do; a password meeting only the portal policy is refused by Auth. See |
| TC-09-LAB-04 | BLOCKED | PASS | The form text and passwordProblem() do not mention a symbol, which production Auth now requires; that mismatch is exercised at API level in TC-09-*-03. |
| TC-09-LEC-03 | BLOCKED | PASS | The portal text and backend policy do not require a symbol, while production Auth settings do; a password meeting only the portal policy is refused by Auth. See |
| TC-09-LEC-04 | BLOCKED | PASS | The form text and passwordProblem() do not mention a symbol, which production Auth now requires; that mismatch is exercised at API level in TC-09-*-03. |
| TC-09-STU-03 | BLOCKED | PASS | The portal text and backend policy do not require a symbol, while production Auth settings do; a password meeting only the portal policy is refused by Auth. See |
| TC-09-STU-04 | BLOCKED | PASS | The form text and passwordProblem() do not mention a symbol, which production Auth now requires; that mismatch is exercised at API level in TC-09-*-03. |
| TC-11-ADM-01 | BLOCKED | PASS | assertions passed |
| TC-11-ADM-C1 | BLOCKED | PASS | Control for TC-11-*-01: proves the 400s there come from the current-password check, not from a dead endpoint or strict policy. |
| TC-11-LAB-01 | BLOCKED | PASS | assertions passed |
| TC-11-LAB-C1 | BLOCKED | PASS | Control for TC-11-*-01: proves the 400s there come from the current-password check, not from a dead endpoint or strict policy. |
| TC-11-LEC-01 | BLOCKED | PASS | assertions passed |
| TC-11-LEC-C1 | BLOCKED | PASS | Control for TC-11-*-01: proves the 400s there come from the current-password check, not from a dead endpoint or strict policy. |
| TC-11-STU-01 | BLOCKED | PASS | assertions passed |
| TC-11-STU-C1 | BLOCKED | PASS | Control for TC-11-*-01: proves the 400s there come from the current-password check, not from a dead endpoint or strict policy. |
| TC-17-ADM-02 | BLOCKED | PASS | assertions passed |
| TC-17-LAB-02 | BLOCKED | PASS | assertions passed |
| TC-17-LEC-02 | BLOCKED | PASS | assertions passed |
| TC-17-STU-02 | BLOCKED | PASS | assertions passed |
