# Production vs test project: what could differ (Step 1)

Source: all four backends and the Admin frontend read in full for database/Auth/Storage calls; repo migrations 001-004; `setup-admin.sql`; README. No production access was used.

## A. Objects the code needs that the repo migrations do NOT create (confirmed missing in the test project)
| Object | Used by | Evidence | Effect on tests |
|---|---|---|---|
| `public.check_session_activity(p_session_id, p_user_id)` returning boolean | all 4 backends, `authenticate()` | `session.service.js`; PostgREST `PGRST202` on the test project | 22 Group 01 subtests BLOCKED; every valid-token request is 503 |
| `public.issue_email_otp(p_session, p_user, p_hash)` | Admin backend `emailOtp.service.js` | same | Group 02 (OTP) and all Admin API success paths |
| `public.verify_email_otp(p_session, p_user, p_hash)` | Admin backend | same | Group 02 |
| table `public.login_email_otp` (cols seen: `session_id`, `auth_user_id`, `verified_at`) | Admin backend | same | Group 02 |
| Anything those functions read (very likely `auth.sessions`, possibly extra tables/triggers/cron) | unknown until the definitions are seen | | must be reproduced together |

## B. Things the repo says nothing about, but the tests depend on
| Area | Repo state | Why it matters |
|---|---|---|
| RLS policies, table grants, default privileges | Migration 001 only runs `ENABLE ROW LEVEL SECURITY` on 15 tables; **no `CREATE POLICY`, `GRANT`, `REVOKE`** anywhere | An older note (suite no longer on disk, unverified) said the anon key could read 14 of 15 tables in production. With RLS on and no policies that is impossible, so production probably has policies or RLS differences. Decides Group 05 and the data-exposure risk |
| Triggers on `public.*`, `auth.users`, `storage.*`; event triggers; cron jobs | none in repo | Could sync users, enforce password rules, or write session activity |
| Extra functions called by PostgREST (`anon`/`authenticated` EXECUTE) | none in repo | Directly callable from the browser with the public anon key |
| Auth settings: password min length and character rules, leaked-password check, "secure password change", sign-ups on/off, session time-box/inactivity/single-session, JWT expiry, signing keys, rate limits, SMTP/OTP expiry, URL config, hooks | not versioned (dashboard only) | Group 01 FAIL cases TC-09-API-01 and TC-11-API-01 depend entirely on these; so do TC-12, TC-17, Group 02 and Group 07 |
| Storage: buckets, limits, MIME types, storage policies | `setup-storage.js` creates 2 private PDF-only buckets (README mentions only one) | Groups 04 and 05 |
| API settings: exposed schemas, max rows, Data API on/off | dashboard only | Group 05 |

## C. Differences I introduced in the test project (will be reconciled, not assumed)
| Item | Test project | Note |
|---|---|---|
| `ensure_rls` event trigger + `public.rls_auto_enable()` (EXECUTE granted to anon/authenticated) | present | Created by the "Enable RLS on new tables automatically" box at project creation; production may not have it |
| Default privileges grant anon/authenticated/service_role on new public tables | present | From the "Grant API access to new tables automatically" box; production (older project) may differ |
| Sign-ups | **enabled** (`disable_signup=false`) | Compare with production |
| JWT signing | ES256 via JWKS | Production backends have no JWT secret, so they also verify via JWKS: consistent |
| Policies | **none** (all 16 tables RLS-on, 0 policies) | Production unknown |

## D. Hosting differences (later groups, not Group 01)
Production runs on Render (HTTPS, `NODE_ENV=production`, trust proxy, HSTS, no error `detail`); tests run on localhost in development mode. This affects TC-44/TC-49, not authentication.

## Baseline captured from the test project (for the later diff)
`test-project-snapshot.json` (catalog metadata) and `test-project-auth-public-settings.json` in this folder.
