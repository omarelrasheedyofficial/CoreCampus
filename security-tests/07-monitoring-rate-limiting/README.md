# Group 07: Monitoring and rate limiting (TC-52, TC-53, TC-54)

Audit-log access and integrity (TC-52), API rate limiting backed by Redis (TC-53), authentication rate limiting (TC-54), and client-IP identification (finding F-G07-03).
Final status: see `../08-final-report/01-group-reports/GROUP-07-CLOSEOUT.md` and `GROUP-07-REPORT.md`. Registry: `../shared/config/group07-scenarios.mjs` -> `scenarios-07.json`.

## Folder map

| Folder / file | What it contains | Runs against |
|---|---|---|
| `tests/` | **The automated tests** (Vitest). Run by `node shared/reporting/run.mjs --group 07`. | Isolated test project + real backends; Redis = Node test double (NOT real Redis) |
| `lib/` | Helpers used by the tests: `g07.mjs` (start backends, sign in, raw requests) and `resp-test-redis.mjs` (Redis protocol test double). | - |
| `preflight.mjs`, `cleanup.mjs` | Runner contract: isolation checks before the group runs, cleanup of synthetic data after. Called by `run.mjs`; do not move. | Isolated |
| `production-redis/` | Scripts that read or record **production** Redis/rate-limit evidence: `production-verify-redis.mjs` (read-only GET /api/health), `record-production-redis*.mjs`, `record-redis-retest.mjs`, `record-persistence.mjs`, `pilot-*.mjs` (restart persistence pilots). | Production, read-only / owner-supplied readings |
| `client-ip-f-g07-03/` | Everything for **finding F-G07-03** (limiter keyed by the edge address): `investigate-client-ip.mjs`, `diagnostic-tests.mjs`, the probe recorders (`record-p2p4`, `record-p3-final`, `record-fg0703-diagnostic`), the X-Real-IP retest recorders (`record-admin-xrealip-retest`, `record-xrealip-portal`, `record-all-xrealip-final`), `record-all03-reconciled`, `record-all08-isolated`, `record-network-change`, `record-f-g07-03`. | Simulated edge (isolated) and owner-supplied production readings |
| `deployment-evidence/` | Recorders for the Railway deployment evidence of TC-53-PROD-*-02: `record-adm02-partial`, `record-stu02-partial`, `record-lec02-partial`, `record-lab02-partial`. | Owner-supplied screenshots |
| `auth-rate-limit/` | TC-54 support: `record-sup03.mjs` (Supabase Auth limits), `record-tc54-auth-storage.mjs` and its input `tc54-executed.json`. | Owner-supplied readings |
| `evidence/` | **Do not move.** Raw run evidence (`execution-logs/`, `normalized/`), screenshots, Redis test-double logs, F-G07-03 experiment files. Paths in `results.json` point here. | - |

## Which test file covers what

| File in `tests/` | Categories | Topic |
|---|---|---|
| `audit.test.mjs` | TC-52 | Audit-log access by role, forged `login-failed` events |
| `ratelimit.test.mjs` | TC-53, TC-54 (and one TC-52) | Per-client API and authentication limits, 429 and Retry-After |
| `redis.test.mjs` | TC-53 | Shared-store behaviour provable without a real Redis (unreachable Redis policy, persistence with the test double) |
| `clientip.test.mjs` | TC-53 | F-G07-03 fix: client-IP source behind a simulated two-hop edge |
| `recovery.test.mjs` | TC-53, TC-54 | Real-time window recovery after exhaustion (about 16 minutes; run on its own) |
| `zz-supabase-auth.test.mjs` | TC-54 | Supabase Auth password sign-in and recovery throttling of the test project (runs last on purpose) |

## Commands (from `D:\LLMs_system\security-tests`)
- Whole group: `node shared/reporting/run.mjs --group 07`
- One scenario: `node shared/reporting/run.mjs --group 07 --only TC-53-ADM-03`
- Production scripts (`production-redis/`, `client-ip-f-g07-03/record-*`) only with owner approval; they are not part of the normal run.
