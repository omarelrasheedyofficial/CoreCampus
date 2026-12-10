// Single source of truth for Group 02 (Email OTP security) scenarios; scenarios-02.json is generated from it.
// kind (evidence class, kept separate in reports):
//   runtime            real backend + real test-project Auth/DB; mail provider stubbed at the fetch boundary (mock delivery)
//   controlled-time    runtime flow, but sent_at/expires_at of the synthetic OTP row are shifted in the test DB to avoid waiting
//   real-time          real elapsed time, no fixture manipulation
//   source-inspection  reads application source only
//   blocked            cannot be executed; reason and next action recorded
export const OTP_PORTALS = {
  ADM: { name: 'Admin', role: 'admin', applicable: true },
  STU: { name: 'Student', role: 'student', applicable: false },
  LEC: { name: 'Lecturer', role: 'lecturer', applicable: false },
  LAB: { name: 'Lab Teacher', role: 'lab_teacher', applicable: false },
};

export const OTP_LIMITS = { expiryMinutes: 5, maxAttempts: 5, maxSends: 5, resendGapSeconds: 60, routeLimit: 15 };

export const NA_REASON = 'The portal has no email-OTP step (no email-OTP routes, middleware or login_email_otp usage in its backend/frontend source); OTP is an Admin-portal control only and must not be added to this portal under this group.';

export const BLOCK_REAL_DELIVERY = {
  reason: 'Real end-to-end e-mail delivery (provider API -> inbox) cannot be verified inside the isolated harness: provider hosts (api.resend.com / mailjet / brevo / gmail SMTP) are hardcoded in email.service.js and the egress guard forbids them. The tests use a loopback sink that stubs the provider at the fetch boundary (MOCK delivery).',
  requires: 'Approval for either (a) a dedicated test mailbox/provider account with a synthetic recipient, or (b) a small application change making the provider endpoint configurable. Not done: no application change and no real e-mail without approval.',
};

export const CATEGORY_TITLES = {
  'TC-19': 'Correct OTP accepted; incorrect OTP rejected without granting verification',
  'TC-20': 'Expired OTP rejected; unexpired OTP accepted',
  'TC-21': 'Previously used OTP rejected (single use)',
  'TC-23': 'OTP attempt limit, resend interval and send limit',
};

export function buildScenarios() {
  const s = {};
  const add = (id, o) => { s[id] = { portal: 'Admin', role: 'admin', method: 'N/A', endpoint: 'N/A', environment: 'local backend + test project + loopback mail sink (mock delivery)', kind: 'runtime', ...o, category: id.match(/^(TC-\d+|PF)/)[1] }; };

  add('PF-01', { portal: 'N/A', role: 'N/A', title: 'Preflight: Group 01 gate: allowlisted test project, DB/Auth identity match, synthetic Admin account signs in', kind: 'preflight' });
  add('PF-02', { portal: 'N/A', role: 'N/A', title: 'Preflight: OTP schema present (login_email_otp columns, RLS, issue/verify functions, EXECUTE only for service_role)', kind: 'preflight' });
  add('PF-03', { portal: 'N/A', role: 'N/A', title: 'Preflight: OTP function definitions and configured limits match the production-equivalent snapshot', kind: 'preflight' });
  add('PF-04', { portal: 'N/A', role: 'N/A', title: 'Preflight: egress guard active and no OTP mail provider is reachable except the loopback sink', kind: 'preflight' });
  add('PF-05', { portal: 'N/A', role: 'N/A', title: 'Preflight: mail-sink round trip (backend -> sink) with a synthetic recipient; template and limits observed', kind: 'preflight' });
  add('PF-06', { portal: 'N/A', role: 'N/A', title: 'Preflight: configuration under test recorded (code hashes, FIX-01/02/03 present, Auth settings, OTP constants)', kind: 'preflight' });

  add('PF-08', { portal: 'N/A', role: 'N/A', title: 'Source inspection: Student, Lecturer and Lab Teacher portals contain no email-OTP implementation (Admin does)', kind: 'source-inspection', environment: 'source inspection (no server started)' });

  // TC-19
  add('TC-19-ADM-01', { title: '[Admin] Positive control: a correct OTP is accepted, status becomes verified and the gated API opens', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-19-ADM-02', { title: '[Admin] An incorrect OTP is rejected (400), grants no verification and the gated API stays closed', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-19-ADM-03', { title: '[Admin] Malformed codes (non-digit, wrong length, non-string, missing) are rejected as input errors and do not consume attempts', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-19-ADM-04', { title: '[Admin] Verification before any code is issued fails; send/verify/status without authentication return 401', method: 'POST', endpoint: '/api/auth/email-otp/*' });
  add('TC-19-ADM-05', { title: '[Admin] An OTP is bound to the session: a code issued for session A is rejected for session B of the same user', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-19-ADM-06', { title: '[Admin] Only an HMAC of the code is stored; anon/authenticated clients cannot read the OTP table or execute the OTP functions', method: 'N/A', endpoint: 'login_email_otp / issue_email_otp / verify_email_otp' });
  add('TC-19-ADM-UI-01', { title: '[Admin] Browser: wrong code shows the error and keeps the verification screen; correct code opens the portal', environment: 'local frontend + backend + test project + loopback mail sink (mock delivery)' });

  // TC-20
  add('TC-20-ADM-01', { title: '[Admin] Controlled-time: an unexpired OTP (seconds before expiry) is accepted', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-20-ADM-02', { title: '[Admin] Controlled-time: an expired OTP with the CORRECT code is rejected (400) and grants no verification', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-20-ADM-03', { title: '[Admin] Runtime: the issued OTP expires exactly 5 minutes after sending (row expires_at - sent_at)', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-20-ADM-04', { title: '[Admin] Controlled-time: after expiry a resend issues a fresh valid code; the expired code stays rejected', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-20-ADM-05', { title: '[Admin] Real-time: a correct OTP is rejected after the genuine 5-minute interval elapses (no fixture manipulation)', kind: 'real-time', method: 'POST', endpoint: '/api/auth/email-otp/verify' });

  // TC-21
  add('TC-21-ADM-01', { title: '[Admin] First verification succeeds and replaying the same code is rejected (single use)', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-21-ADM-02', { title: '[Admin] After success: replay changes no state (verified_at stable, no attempt consumed) and a new code cannot be issued for the verified session', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-21-ADM-03', { title: '[Admin] A superseded code (replaced by a resend) is rejected; only the newest code works', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-21-ADM-04', { title: '[Admin] A used code from a verified session is rejected in a new session of the same user (state does not transfer)', method: 'POST', endpoint: '/api/auth/email-otp/verify' });

  // TC-23
  add('TC-23-ADM-01', { title: '[Admin] Attempt limit (FIX-04): the 5th incorrect code locks verification with 429 and a cooldown message; the next attempt is refused even with the CORRECT code; no verification is granted', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-23-ADM-02', { title: '[Admin] Resend interval (controlled-time): an immediate resend is refused (429) and sends no e-mail; after the gap it succeeds', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-23-ADM-03', { title: '[Admin] Resend interval (real-time): a resend 61 s after the first send is accepted', kind: 'real-time', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-23-ADM-04', { title: '[Admin] Send limit (controlled-time): 5 sends are accepted, the 6th is refused (429) and no 6th e-mail is sent; no verification granted', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-23-ADM-05', { title: '[Admin] FIX-04: a resend does NOT reset the failed-attempt counter (3 failures, resend, 2 more failures lock the user: 5 in total, not 25)', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-23-ADM-06', { title: '[Admin] Route rate limiter (15 requests / 15 min / user, shared by send and verify) is distinct from the OTP attempt limit', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-23-ADM-07', { title: '[Admin] Failed mail delivery: request errors (500) with NO internal detail in production AND development mode (FIX-06); the send stays counted (accepted design, FIX-05); nothing verified', method: 'POST', endpoint: '/api/auth/email-otp/send' });
  add('TC-23-ADM-08', { title: '[Admin] Boundary: the 5th attempt is still evaluated (4 wrong codes then the correct code is accepted)', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-23-ADM-09', { title: '[Admin] FIX-04: restarting the challenge (new sign-in / new session) does not escape the lockout: send and verify are refused with the cooldown message and no e-mail is sent', method: 'POST', endpoint: '/api/auth/email-otp/*' });
  add('TC-23-ADM-10', { title: '[Admin] FIX-04 recovery (controlled-time): once the cooldown has elapsed the counter restarts; a still-valid correct code verifies and later failures count from zero', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-23-ADM-11', { title: '[Admin] FIX-04 window (controlled-time): failures older than the 15-minute window are forgiven; 4 recent failures do not lock, the 5th does', kind: 'controlled-time', method: 'POST', endpoint: '/api/auth/email-otp/verify' });
  add('TC-23-ADM-12', { title: '[Admin] FIX-04 concurrency (DB function level, 8 parallel wrong codes on the isolated test DB): exactly 5 failures are counted, the user is locked, and the correct code is refused afterwards', method: 'RPC', endpoint: 'public.verify_email_otp' });
  add('TC-23-ADM-13', { title: '[Admin] Concurrency (DB function level, 6 parallel sends for one session): exactly one send is accepted inside the 60 s gap, the send counter is not exceeded', method: 'RPC', endpoint: 'public.issue_email_otp' });
  add('TC-23-ALL-01', { portal: 'All portals', role: 'N/A', title: '[Regression extra] FIX-06: the 500 handler of all four portals returns only the generic message in production AND development mode and logs sanitised technical information', kind: 'unit-source', environment: 'real error.middleware.js of each portal (audit stubbed)' });
  add('TC-23-ADM-UI-01', { title: '[Admin] Browser: an immediate resend shows the refusal message and the verification screen stays', environment: 'local frontend + backend + test project + loopback mail sink (mock delivery)' });

  // Not applicable portals (one record per category and portal) + undeliverable real-delivery check
  for (const cat of Object.keys(CATEGORY_TITLES)) {
    for (const [P, d] of Object.entries(OTP_PORTALS)) {
      if (d.applicable) continue;
      add(`${cat}-${P}-NA`, { portal: d.name, role: d.role, title: `[${d.name}] ${CATEGORY_TITLES[cat]} (NOT APPLICABLE: portal has no email OTP)`, kind: 'source-inspection', environment: 'source inspection of the portal (no server started)', not_applicable: NA_REASON });
    }
  }
  add('PF-07', { portal: 'N/A', role: 'N/A', title: 'Limitation: real end-to-end e-mail delivery (provider -> inbox) is not verified; only mock delivery through a loopback sink', kind: 'blocked', blocked: BLOCK_REAL_DELIVERY });
  return s;
}
