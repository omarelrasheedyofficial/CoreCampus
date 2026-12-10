// Single source of truth for Group 01 scenarios (tests import it; scenarios-01.json is generated from it).
// kind: integration-live (real test project + real backend code) | integration-synthetic-idp (real backend code, synthetic token issuer)
//       | unit-source (imports/reads application source, no server) | blocked
export const PORTALS = {
  ADM: { name: 'Admin', protectedPath: '/api/users', role: 'admin' },
  STU: { name: 'Student', protectedPath: '/api/enrollments', role: 'student' },
  LEC: { name: 'Lecturer', protectedPath: '/api/lecture-sections', role: 'lecturer' },
  LAB: { name: 'Lab Teacher', protectedPath: '/api/lab-sections', role: 'lab_teacher' },
};

export const BLOCK_SESSION_FN = {
  reason: 'public.check_session_activity(p_session_id, p_user_id) does not exist in the test project (PostgREST PGRST202). authenticate() calls it after JWT verification for every protected route, so any request that needs an authenticated success path returns 503 "Unable to validate session."',
  requires: 'Approved SQL definition of check_session_activity (export from production, read-only, or approved re-creation) applied to the test project only.',
};

export const BLOCK_ADMIN_OTP = {
  reason: 'The Admin portal keeps the user in an email-OTP step after sign-in (AuthContext status emailOtpRequired redirects every protected page, including /profile, back to /login). The one-time code is emailed through SMTP and stored only as an HMAC; the test project has no mail capture and the OTP check must not be bypassed.',
  requires: 'Group 02 OTP harness: an approved SMTP capture sink (or test inbox) for the test project, then re-run this scenario.',
};

export const CATEGORY_TITLES = {
  'TC-01': 'Protected API rejects a request without authentication',
  'TC-02': 'Protected API rejects an invalid or malformed JWT',
  'TC-03': 'Protected API rejects a JWT with an invalid signature',
  'TC-09': 'Frontend and backend enforce the password policy and boundaries',
  'TC-10': 'Incorrect password rejected; no account-existence disclosure',
  'TC-11': 'Password change rejects incorrect current password',
  'TC-12': 'Protected API rejects an expired JWT',
  'TC-17': 'Independent sessions/identities do not share authentication state',
};

export function buildScenarios() {
  const s = {};
  const add = (id, o) => { s[id] = { portal: 'N/A', role: 'N/A', method: 'N/A', endpoint: 'N/A', environment: 'isolated-test-project', kind: 'integration-live', ...o, category: id.match(/^(TC-\d+|PF)/)[1] }; };

  add('PF-01', { title: 'Preflight: database, Auth and API resolve to the same verified non-production project', kind: 'preflight' });
  add('PF-02', { title: 'Preflight: DB users rows match Auth identities; token issuer equals test project', kind: 'preflight' });
  add('PF-03', { title: 'Preflight: egress guard refuses a non-allowlisted host without contacting it', kind: 'preflight' });
  add('PF-04', { title: 'Preflight: test backends start with test-only config and write only to the test DB', kind: 'preflight' });
  add('PF-05', { title: 'Preflight: schema/migrations present (tables, RLS, roles)', kind: 'preflight' });
  add('PF-06', { title: 'Preflight: required function check_session_activity present', kind: 'preflight' });
  add('PF-07', { title: 'Preflight: synthetic Admin/Student/Lecturer/Lab Teacher accounts authenticate', kind: 'preflight' });
  add('PF-08', { title: 'Preflight: frontends are built with the test project only (browser egress guard)', kind: 'preflight' });

  for (const [P, d] of Object.entries(PORTALS)) {
    const base = { portal: d.name, role: d.role };
    add(`TC-01-${P}-01`, { ...base, title: `[${d.name}] GET /api/auth/me without Authorization header returns 401`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project' });
    add(`TC-01-${P}-02`, { ...base, title: `[${d.name}] GET ${d.protectedPath} without Authorization header returns 401`, method: 'GET', endpoint: d.protectedPath, environment: 'local backend + test project' });
    add(`TC-01-${P}-03`, { ...base, title: `[${d.name}] Non-Bearer scheme and empty Bearer value return 401`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project' });
    add(`TC-01-${P}-C1`, { ...base, title: `[${d.name}] Control: backend reachable (GET /api/health 200) so 401s are not a dead fixture`, method: 'GET', endpoint: '/api/health', environment: 'local backend + test project' });

    add(`TC-02-${P}-01`, { ...base, title: `[${d.name}] Bearer value that is not a JWT returns 401`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project' });
    add(`TC-02-${P}-02`, { ...base, title: `[${d.name}] Three-segment garbage token returns 401`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project' });
    add(`TC-02-${P}-03`, { ...base, title: `[${d.name}] Wrong segment counts and oversized token return 401`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project' });
    add(`TC-02-${P}-C1`, { ...base, title: `[${d.name}] Control: genuine Supabase-issued token passes the JWT layer (is not rejected as invalid)`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project (real JWKS)' });

    add(`TC-03-${P}-01`, { ...base, title: `[${d.name}] ES256 token signed with an untrusted key returns 401`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });
    add(`TC-03-${P}-02`, { ...base, title: `[${d.name}] Unsigned token (alg none) returns 401`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });
    add(`TC-03-${P}-03`, { ...base, title: `[${d.name}] Valid token with tampered payload (original signature) returns 401`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });
    add(`TC-03-${P}-04`, { ...base, title: `[${d.name}] Synthetic-key token against the real-JWKS backend returns 401`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project (real JWKS)' });
    add(`TC-03-${P}-05`, { ...base, title: `[${d.name}] Algorithm-confusion token (HS256) returns 401`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });
    add(`TC-03-${P}-C1`, { ...base, title: `[${d.name}] Control: identical claims signed with the trusted key pass the JWT layer`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });

    add(`TC-12-${P}-01`, { ...base, title: `[${d.name}] Token expired one hour ago returns 401`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });
    add(`TC-12-${P}-02`, { ...base, title: `[${d.name}] Token expired a few seconds ago returns 401`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });
    add(`TC-12-${P}-C1`, { ...base, title: `[${d.name}] Control: same claims with future exp pass the JWT layer (rejection is caused by expiry)`, kind: 'integration-synthetic-idp', method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + synthetic token issuer' });

    add(`TC-09-${P}-01`, { ...base, title: `[${d.name}] Backend requiredPassword() enforces 10-72 chars + upper/lower/digit/symbol at boundaries (Auth symbol set)`, kind: 'unit-source', environment: 'application source imported in test process' });
    add(`TC-09-${P}-02`, { ...base, title: `[${d.name}] Frontend passwordProblem() matches backend policy on the same boundary set`, kind: 'unit-source', environment: 'application source evaluated in test process' });
    add(`TC-09-${P}-03`, { ...base, title: `[${d.name}] POST /api/auth/password rejects weak new password (live API)`, method: 'POST', endpoint: '/api/auth/password', environment: 'local backend + test project (real JWKS)' });
    add(`TC-09-${P}-04`, { ...base, title: `[${d.name}] Change-password form shows policy error for weak password (live UI)`, environment: 'local frontend + backend + test project', ...(P === 'ADM' ? { environment: 'local frontend + backend + test project; Admin email-OTP gate completed through the normal flow (mock mail sink, Group 02 harness)' } : {}) });

    add(`TC-09-${P}-05`, { ...base, title: `[${d.name}] FIX-01: hint text and frontend/backend messages name the symbol requirement and agree with each other${P === 'ADM' ? ' (also the Admin New user form)' : ''}`, kind: 'unit-source', environment: 'application source evaluated in test process' });
    add(`TC-09-${P}-06`, { ...base, title: `[${d.name}] FIX-03: changePassword() turns Supabase password rejections into clear 400 messages, no raw text, sanitised log`, kind: 'unit-source', environment: 'real portal code with mocked Supabase responses' });
    add(`TC-09-${P}-07`, { ...base, title: `[${d.name}] FIX-03 contract: real Supabase admin update with a weak password returns code weak_password / 422 (what the translation relies on)`, method: 'PUT', endpoint: '/auth/v1/admin/users/:id', environment: 'portal supabase-js client + test project Auth' });
    add(`TC-10-${P}-01`, { ...base, title: `[${d.name}] POST /api/auth/login-failed gives identical responses for known and unknown emails`, method: 'POST', endpoint: '/api/auth/login-failed', environment: 'local backend + test project' });
    add(`TC-10-${P}-UI-01`, { ...base, title: `[${d.name}] Sign-in with wrong password for an existing account shows the generic error`, environment: 'local frontend + backend + test project' });
    add(`TC-10-${P}-UI-02`, { ...base, title: `[${d.name}] Sign-in with a non-existent email shows the identical generic error`, environment: 'local frontend + backend + test project' });
    add(`TC-10-${P}-UI-C1`, { ...base, title: `[${d.name}] Control: correct credentials create a Supabase session in the portal (login form works)`, environment: 'local frontend + backend + test project' });

    add(`TC-11-${P}-01`, { ...base, title: `[${d.name}] POST /api/auth/password with wrong current password returns 400 and password unchanged`, method: 'POST', endpoint: '/api/auth/password', environment: 'local backend + test project (real JWKS)' });
    add(`TC-11-${P}-C1`, { ...base, title: `[${d.name}] Control: password change with the correct current password succeeds`, method: 'POST', endpoint: '/api/auth/password', environment: 'local backend + test project (real JWKS)' });

    add(`TC-11-${P}-02`, { ...base, title: `[${d.name}] Mandatory first-login change: flagged account gets 428 on protected routes, can change password with its temporary password, flag clears`, method: 'POST', endpoint: '/api/auth/password', environment: 'local backend + test project (real JWKS)' });
    add(`TC-11-${P}-03`, { ...base, title: `[${d.name}] Recovery/administrative-reset link session sets a new password without the current one (backend), old password stops working`, method: 'POST', endpoint: '/api/auth/password', environment: 'local backend + test project (real JWKS)' });
    add(`TC-11-${P}-04`, { ...base, title: `[${d.name}] Direct Auth password change by this account without/with wrong current password is rejected; correct current password still works`, method: 'PUT', endpoint: '/auth/v1/user', environment: 'test project Auth (Require current password ON)' });
    add(`TC-11-${P}-UI-01`, { ...base, title: `[${d.name}] Recovery link in the browser: Continue, weak/no-symbol rejected with a message, strong password saved, redirect to login, new password works`, environment: 'local frontend + backend + test project' });
    add(`TC-11-${P}-UI-02`, { ...base, title: `[${d.name}] Mandatory first-login change in the browser completes and the portal opens`, environment: 'local frontend + backend + test project', ...(P === 'ADM' ? { environment: 'local frontend + backend + test project; Admin email-OTP gate completed through the normal flow (mock mail sink, Group 02 harness)' } : {}) });
    add(`TC-17-${P}-UI-01`, { ...base, title: `[${d.name}] Two browser contexts with two identities share no authentication state`, environment: 'local frontend + backend + test project' });
    add(`TC-17-${P}-02`, { ...base, title: `[${d.name}] Backend session-activity semantics (check_session_activity) for concurrent sessions`, method: 'GET', endpoint: '/api/auth/me', environment: 'local backend + test project (real JWKS) + synthetic issuer for unknown-session cases' });
  }

  add('TC-09-ADM-08', { portal: 'Admin', role: 'admin', title: 'FIX-02: createUser() maps weak_password to 400, email_exists to 409, other Auth 400/422 to a generic 400, and rethrows non-Auth errors', kind: 'unit-source', environment: 'real Admin service code with mocked identity layer' });
  add('TC-09-ADM-09', { portal: 'Admin', role: 'admin', title: 'FIX-02: real Auth: weak password gives authCode weak_password; an email that exists only in Auth gives 409 (not mislabelled), via the real identity and users services', method: 'POST', endpoint: '/auth/v1/admin/users', environment: 'real Admin identity/users services + test project Auth + test DB' });
  add('TC-09-ADM-10', { portal: 'Admin', role: 'admin', title: 'FIX-01/02: Admin New user form shows the symbol requirement and the correct error for weak password vs existing email (live UI)', environment: 'local frontend + backend + test project; Admin email-OTP gate completed through the normal flow (mock mail sink, Group 02 harness)' });
  add('TC-09-ADM-11', { portal: 'Admin', role: 'admin', title: '[Regression extra, Admin OTP path] POST /api/users through the real backend: weak password -> 400 symbol message, duplicate DB email -> 409, email only in Auth -> 409 "authentication service", no row created', method: 'POST', endpoint: '/api/users', environment: 'real Admin backend + test project; OTP gate completed (mock mail sink)' });
  add('TC-11-ADM-X1', { portal: 'Admin', role: 'admin', title: '[Regression extra, Admin OTP path] Administrative password reset endpoint: unauthenticated 401, OTP-unverified 403, invalid id / unknown user / bad redirect refused before any e-mail is requested', method: 'POST', endpoint: '/api/users/:id/password-reset', environment: 'real Admin backend + test project; OTP gate completed (mock mail sink)' });
  add('TC-11-ADM-X3', { portal: 'Admin', role: 'admin', title: '[Regression extra, FIX-07] Real Auth: a reset for an account whose address Auth rejects (reserved .test domain) now returns HTTP 400 with an application message, not 500', method: 'POST', endpoint: '/api/users/:id/password-reset', environment: 'real Admin backend + test project Auth; OTP gate completed (mock mail sink)' });
  add('TC-11-ADM-X4', { portal: 'Admin', role: 'admin', title: '[Regression extra, FIX-07] sendPasswordReset(): Auth 400/422 -> 400 application message; 429, 5xx, success and deactivated-account behaviour unchanged', kind: 'unit-source', environment: 'real Admin users.service with mocked identity layer' });
  add('TC-11-ADM-X2', { portal: 'Admin', role: 'admin', title: '[Regression extra, Admin OTP path] Administrative password reset e-mail is accepted by Auth for a synthetic recipient and the reset link completes', method: 'POST', endpoint: '/api/users/:id/password-reset', kind: 'blocked', blocked: { reason: 'Supabase Auth in the test project rejects the reserved synthetic domain ("Email address ... is invalid", HTTP 400 from resetPasswordForEmail), so a valid reset cannot be requested for any @campuscore.test fixture; the Admin endpoint now answers 400 (FIX-07; it was 500). A deliverable mailbox or Auth SMTP sink would be needed, and sending through Supabase mail to a real mailbox is not authorised.', requires: 'Approval for a dedicated test mailbox (or Supabase test-project custom SMTP pointing at a local sink) and a synthetic account that uses that address.' } });  add('TC-09-API-01', { title: 'Supabase Auth API: direct password update with a weak password by a signed-in user', method: 'PUT', endpoint: '/auth/v1/user', environment: 'test project Auth (config may differ from production)' });
  add('TC-10-API-01', { title: 'Supabase Auth: wrong password vs unknown account give indistinguishable responses', method: 'POST', endpoint: '/auth/v1/token', environment: 'test project Auth' });
  add('TC-11-API-01', { title: 'Supabase Auth API: signed-in session cannot change password without re-verifying the current one', method: 'PUT', endpoint: '/auth/v1/user', environment: 'test project Auth (config may differ from production)' });
  add('TC-12-ALL-03', { title: 'Genuine Supabase-issued token past expiry is rejected (real signing key)', kind: 'blocked', blocked: { reason: 'Cannot forge a token with Supabase\'s private signing key, and real tokens live 3600 s; a real expired token would need a 1 h wait or a shortened JWT expiry in the test project dashboard.', requires: 'Optional: set JWT expiry to the minimum in the test project (Auth settings) and re-run, or accept the synthetic-issuer evidence (TC-12-*-01/02).' } });
  add('TC-17-API-01', { title: 'Two sessions of one user have distinct session IDs; ending one does not end the other', method: 'POST', endpoint: '/auth/v1/token, /auth/v1/logout', environment: 'test project Auth' });
  add('TC-17-API-02', { title: 'Tokens of two different users resolve only to their own identity', method: 'GET', endpoint: '/auth/v1/user', environment: 'test project Auth' });
  add('TC-17-ALL-UI-02', { title: 'A session in one portal origin is not visible to another portal origin', environment: 'local frontends + test project' });
  return s;
}
