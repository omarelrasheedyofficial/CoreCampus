// TC-23 (attempt limit, resend interval, send limit, route limiter), Admin portal. Small bounded traffic: every test uses its own
// backend instance (the route limiter is per instance) and at most ~16 requests. Wrong codes are deliberately derived from the issued
// code (+1, +2, ...), never enumerated. Delivery is MOCK (loopback sink).
import { test, expect, afterAll } from 'vitest';
import { Pool } from 'pg';
import { withOtp, sharedClose, sharedInit } from '../../shared/helpers/otp-fixture.mjs';
import { wrongOf } from '../../shared/helpers/admin-otp.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group02-scenarios.mjs';

const S = buildScenarios();
const T = (id) => `${id} ${S[id].title}`;
const msgOf = (r) => r.body?.message ?? r.body?.error ?? (typeof r.text === 'string' ? r.text.slice(0, 120) : '');
const offset = (code, n) => String((Number(code) + n) % 1000000).padStart(6, '0');
afterAll(sharedClose);

test(T('TC-23-ADM-01'), () => withOtp('23-01', async (h) => {
  const { token, sessionId, authUserId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const wrong = [];
  for (let i = 1; i <= 5; i++) { const r = await h.verify(token, offset(sent.code, i)); wrong.push({ n: i, status: r.status, message: msgOf(r), attempts: (await h.row(sessionId)).attempts }); }
  const sixth = await h.verify(token, sent.code); // CORRECT code after the limit
  const resend = await h.send(token);
  const st = await h.status(token); const gated = await h.gated(token); const row = await h.row(sessionId); const lock = await h.lock(authUserId);
  recordEvidence('TC-23-ADM-01', {
    http_status: `wrong:${wrong.map((w) => w.status).join(',')} sixthCorrect:${sixth.status} resend:${resend.status}`, preconditions: 'one code issued; five deliberately wrong codes (issued code +1..+5), then the correct code (FIX-04 applied)',
    response: { wrong, sixthAttemptWithCorrectCode: { status: sixth.status, message: msgOf(sixth) }, resendWhileLocked: { status: resend.status, message: msgOf(resend) }, statusAfter: st.body, gatedAfter: gated.status, attempts: row.attempts, verified: !!row.verified_at, lockout: { failed: lock.failed_attempts, locked: lock.locked } },
    checks: ['incorrect codes 1..4 -> 400 "Incorrect or expired verification code."', 'the 5th incorrect code -> 429 with the cooldown message (the limit is reached)', 'the next attempt is refused even with the CORRECT code (429), and a resend is refused too (no new e-mail)', 'session stays unverified: status false, gated API 403, verified_at NULL; lockout row failed_attempts=5, locked'],
    observations: 'Counter scope: per USER (login_email_otp_lockout), across resends and sessions; 15-minute cooldown, then it restarts (see TC-23-ADM-05/09/10/11). Before FIX-04 the 6th attempt returned the generic 400 and a resend reset the counter.',
  });
  expect(wrong.map((w) => w.status)).toEqual([400, 400, 400, 400, 429]); expect(wrong[0].message).toBe('Incorrect or expired verification code.'); expect(wrong[4].message).toMatch(/Too many incorrect verification codes/);
  expect(sixth.status).toBe(429); expect(resend.status).toBe(429); expect(h.sink.count(h.email)).toBe(1);
  expect(st.body).toEqual({ verified: false }); expect(gated.status).toBe(403);
  expect(row.verified_at).toBeNull(); expect(lock.failed_attempts).toBe(5); expect(lock.locked).toBe(true);
}), 240000);

test(T('TC-23-ADM-08'), () => withOtp('23-08', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  for (let i = 1; i <= 4; i++) await h.verify(token, offset(sent.code, i));
  const fifth = await h.verify(token, sent.code);
  const row = await h.row(sessionId);
  recordEvidence('TC-23-ADM-08', {
    http_status: String(fifth.status), preconditions: 'four deliberately wrong codes, then the correct code as the 5th attempt',
    response: { fifthAttempt: fifth.status, attempts: row.attempts, verified: !!row.verified_at },
    checks: ['the 5th attempt is still evaluated and accepts the correct code (boundary: limit means 5 evaluated attempts)'],
  });
  expect(fifth.status).toBe(200); expect(row.attempts).toBe(5); expect(row.verified_at).not.toBeNull();
}), 240000);

test(T('TC-23-ADM-02'), () => withOtp('23-02', async (h) => {
  const { token, sessionId } = await h.signIn();
  const first = await h.sendAndCapture(token);
  const immediate = await h.send(token);
  const mailsAfterImmediate = h.sink.count(h.email); const r1 = await h.row(sessionId);
  await h.shift(sessionId, { sentAgoSec: 59 }); // CONTROLLED-TIME: just inside the gap
  const at59 = await h.send(token);
  await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME: just past the gap
  const at61 = await h.sendAndCapture(token);
  const row = await h.row(sessionId); const st = await h.status(token);
  recordEvidence('TC-23-ADM-02', {
    evidence_class: 'controlled-time', http_status: `immediate:${immediate.status} 59s:${at59.status} 61s:${at61.res.status}`, preconditions: 'first send; sent_at then moved to 59 s and 61 s in the past (controlled-time); real 61 s wait: see TC-23-ADM-03',
    response: { immediate: { status: immediate.status, message: msgOf(immediate) }, emailsAfterImmediate: mailsAfterImmediate, sendsAfterImmediate: r1.sends, at59s: at59.status, at61s: at61.res.status, emailsTotal: h.sink.count(h.email), sendsTotal: row.sends, statusAfter: st.body },
    checks: ['a resend inside the 60 s gap (immediately and at 59 s) -> 429 "Code already sent, session verified or limit reached." and NO e-mail is sent', 'a resend at 61 s -> 200 and a second e-mail', 'refused sends grant no verification'],
  });
  expect(first.res.status).toBe(200); expect(immediate.status).toBe(429); expect(mailsAfterImmediate).toBe(1); expect(r1.sends).toBe(1);
  expect(at59.status).toBe(429); expect(at61.res.status).toBe(200); expect(row.sends).toBe(2); expect(h.sink.count(h.email)).toBe(2);
  expect(st.body).toEqual({ verified: false });
}), 240000);

test(T('TC-23-ADM-04'), () => withOtp('23-04', async (h) => {
  const { token, sessionId } = await h.signIn();
  const results = []; let last;
  for (let n = 1; n <= 5; n++) {
    if (n > 1) await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME: pass the resend gap only; the send counter is real
    last = await h.sendAndCapture(token); results.push({ send: n, status: last.res.status, delivered: last.delivered });
  }
  await h.shift(sessionId, { sentAgoSec: 61 });
  const sixth = await h.send(token);
  const row = await h.row(sessionId); const st = await h.status(token); const gated = await h.gated(token);
  const fifthStillValid = await h.verify(token, last.code);
  recordEvidence('TC-23-ADM-04', {
    evidence_class: 'controlled-time (resend gap only; the send counter is the real one)', http_status: `sends:${results.map((r) => r.status).join(',')} sixth:${sixth.status}`, preconditions: 'five sends, each after moving sent_at 61 s back; then a sixth attempt (gap satisfied, so only the send limit can refuse)',
    response: { results, sixth: { status: sixth.status, message: msgOf(sixth) }, emailsDelivered: h.sink.count(h.email), sendsInRow: row.sends, statusAfterSixth: st.body, gatedAfterSixth: gated.status, newestCodeStillVerifies: fifthStillValid.status },
    checks: ['sends 1..5 -> 200 with one e-mail each', '6th send -> 429 although the gap has elapsed, no 6th e-mail', 'the refused send grants no verification (status false, gated 403)'],
    observations: 'Counter scope: per OTP row (session). A new sign-in creates a new session with its own 5 sends (bounded only by Supabase sign-in limits and the per-user route limiter).',
  });
  expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]); expect(results.every((r) => r.delivered === 1)).toBe(true);
  expect(sixth.status).toBe(429); expect(h.sink.count(h.email)).toBe(5); expect(row.sends).toBe(5);
  expect(st.body).toEqual({ verified: false }); expect(gated.status).toBe(403);
}), 300000);

test(T('TC-23-ADM-05'), () => withOtp('23-05', async (h) => {
  const { token, sessionId, authUserId } = await h.signIn();
  const first = await h.sendAndCapture(token);
  const early = []; for (let i = 1; i <= 3; i++) early.push((await h.verify(token, offset(first.code, i))).status);
  await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME: pass the resend gap only
  const second = await h.sendAndCapture(token);
  const afterResend = await h.lock(authUserId); const rowAfterResend = await h.row(sessionId);
  const late4 = await h.verify(token, offset(second.code, 1));
  const late5 = await h.verify(token, offset(second.code, 2)); // 5th incorrect code IN TOTAL
  const goodNow = await h.verify(token, second.code);
  const lock = await h.lock(authUserId); const st = await h.status(token);
  recordEvidence('TC-23-ADM-05', {
    evidence_class: 'controlled-time (resend gap only)', http_status: `early:${early.join(',')} resend:${second.res.status} 4th:${late4.status} 5th:${late5.status} correct:${goodNow.status}`, preconditions: '3 incorrect codes, a resend after the gap, then 2 more incorrect codes (FIX-04 applied)',
    response: { failuresBeforeResend: early, resend: second.res.status, failedCounterAfterResend: afterResend.failed_attempts, rowLevelAttemptsAfterResend: rowAfterResend.attempts, fourthFailure: late4.status, fifthFailureInTotal: { status: late5.status, message: msgOf(late5) }, newCorrectCodeAfterLock: goodNow.status, statusAfter: st.body, lockout: { failed: lock.failed_attempts, locked: lock.locked } },
    checks: ['the resend succeeds and the user-level failed counter stays at 3 (the row-level attempts column is reset to 0 but is no longer the authority)', 'failures 4 and 5 in total: the 5th locks the user (429)', 'the NEW correct code is refused while locked; nothing verified'],
    severity_note: 'FIX-04 closes the earlier finding: a session could make 5 sends x 5 attempts = 25 guesses; now at most 5 incorrect codes per user per 15-minute window (was TC-23-ADM-05 "observation", baseline PASS).',
  });
  expect(early).toEqual([400, 400, 400]); expect(second.res.status).toBe(200);
  expect(afterResend.failed_attempts).toBe(3); expect(rowAfterResend.attempts).toBe(0);
  expect(late4.status).toBe(400); expect(late5.status).toBe(429); expect(goodNow.status).toBe(429);
  expect(lock.failed_attempts).toBe(5); expect(st.body).toEqual({ verified: false });
}), 300000);

test(T('TC-23-ADM-06'), () => withOtp('23-06', async (h) => {
  const { token, sessionId } = await h.signIn();
  const results = [];
  for (let i = 1; i <= 16; i++) { const r = await h.verify(token, 'abc'); results.push({ n: i, status: r.status, body: msgOf(r) }); } // malformed => never reaches the database
  const sendAfter = await h.send(token); const statusAfter = await h.status(token); const row = await h.row(sessionId);
  const distinct = [...new Set(results.map((r) => `${r.status} ${r.body}`))];
  recordEvidence('TC-23-ADM-06', {
    http_status: `1-15:${results.slice(0, 15).every((r) => r.status === 400) ? 400 : 'mixed'} 16:${results[15].status} send:${sendAfter.status}`, preconditions: '16 malformed verify requests (no database access) from one synthetic user on one backend instance',
    response: { distinctResponses: distinct, sixteenth: results[15], sendAfterLimit: { status: sendAfter.status, message: msgOf(sendAfter) }, emailsDelivered: h.sink.count(h.email), statusEndpointStillOpen: statusAfter.status, otpRowCreated: !!row },
    checks: ['requests 1..15 are handled by the OTP code (400 "Enter a six-digit code.")', 'the 16th is refused by express-rate-limit (429) with a DIFFERENT response from the OTP limit message', 'the limiter is shared by send and verify: send is refused and no e-mail is sent', 'GET /status is not limited'],
    severity_note: 'Observation from source: the limiter store is in-memory per backend instance (express-rate-limit default), so counters are not shared between instances or restarts; the database-side OTP limits (TC-23-ADM-01/04) are the durable controls.',
  });
  expect(results.slice(0, 15).every((r) => r.status === 400 && r.body === 'Enter a six-digit code.')).toBe(true);
  expect(results[15].status).toBe(429); expect(results[15].body).not.toBe('Code already sent, session verified or limit reached.');
  expect(sendAfter.status).toBe(429); expect(h.sink.count(h.email)).toBe(0); expect(statusAfter.status).toBe(200); expect(row).toBeNull();
}), 240000);

test(T('TC-23-ADM-07'), async () => {
  // Same scenario in two modes. The error handler adds err.message as "detail" unless NODE_ENV=production (error.middleware.js).
  const run = (label, nodeEnv) => withOtp(label, async (h) => {
    const { token, sessionId } = await h.signIn();
    h.sink.failNext(1); // provider failure (mock)
    const failed = await h.send(token);
    const r1 = await h.row(sessionId); const st = await h.status(token);
    const retryNow = await h.send(token);
    await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME
    const retryLater = await h.sendAndCapture(token);
    const ok = await h.verify(token, retryLater.code);
    return { failed, r1, st, retryNow, retryLater, ok, emails: h.sink.count(h.email), bodyText: JSON.stringify(failed.body ?? failed.text) };
  }, { nodeEnv });
  const LEAK = /sink forced failure|resend email failed|api key|bearer/i;
  const prod = await run('23-07p', 'production');
  const dev = await run('23-07d', 'development');
  recordEvidence('TC-23-ADM-07', {
    evidence_class: 'runtime (provider failure simulated by the mail sink), run in production and development mode', http_status: `prod:${prod.failed.status} dev:${dev.failed.status} retryNow:${prod.retryNow.status} retryLater:${prod.retryLater.res.status}`, preconditions: 'the mock provider answers 500 once',
    response: {
      productionMode: { failedSend: { status: prod.failed.status, message: msgOf(prod.failed), leaksProviderDetail: LEAK.test(prod.bodyText) }, sendsCountedDespiteFailure: prod.r1.sends, statusAfter: prod.st.body, retryImmediately: prod.retryNow.status, retryAfterGap: prod.retryLater.res.status, verifiedWithLaterCode: prod.ok.status },
      developmentMode: { failedSend: { status: dev.failed.status, bodyKeys: Object.keys(dev.failed.body ?? {}), leaksProviderDetail: LEAK.test(dev.bodyText) } },
    },
    checks: ['provider failure -> HTTP 500; nothing verified; the failed send was still counted (sends=1) so an immediate retry is refused (429) for 60 s; after the gap a retry delivers a new code that verifies', 'NODE_ENV=production: the 500 body has no provider detail', 'NODE_ENV=development: the 500 body has no "detail" either (FIX-06; before the fix development mode returned the provider error text)'],
    severity_note: 'ACCEPTED DESIGN (FIX-05): the send is counted and the 60 s gap starts although no e-mail was delivered. This limits repeated requests and e-mail-service abuse; the availability cost is that a transient mail outage uses one of 5 sends and 60 s for the user. FIX-06 verified: no internal detail in either NODE_ENV.',
  });
  expect(prod.failed.status).toBe(500); expect(prod.bodyText).not.toMatch(LEAK);
  expect(prod.r1.sends).toBe(1); expect(prod.st.body).toEqual({ verified: false });
  expect(prod.retryNow.status).toBe(429); expect(prod.retryLater.res.status).toBe(200); expect(prod.ok.status).toBe(200);
  expect(dev.failed.status).toBe(500); expect(dev.bodyText).not.toMatch(LEAK); expect(Object.keys(dev.failed.body ?? {}).sort()).toEqual(['message', 'success']);
}, 300000);

test(T('TC-23-ADM-09'), () => withOtp('23-09', async (h) => {
  const A = await h.signIn();
  const sentA = await h.sendAndCapture(A.token);
  for (let i = 1; i <= 5; i++) await h.verify(A.token, offset(sentA.code, i)); // lock the user
  const B = await h.signIn(); // restart the challenge: brand-new session of the same user
  const mails = h.sink.count(h.email);
  const sendB = await h.send(B.token);
  const verifyB = await h.verify(B.token, '123456');
  const stB = await h.status(B.token); const gatedB = await h.gated(B.token); const lock = await h.lock(B.authUserId);
  recordEvidence('TC-23-ADM-09', {
    http_status: `sendB:${sendB.status} verifyB:${verifyB.status}`, preconditions: 'user locked after 5 incorrect codes in session A; a new sign-in creates session B',
    response: { sendInNewSession: { status: sendB.status, message: msgOf(sendB) }, verifyInNewSession: { status: verifyB.status, message: msgOf(verifyB) }, emailsSentToB: h.sink.count(h.email) - mails, statusB: stB.body, gatedB: gatedB.status, lockout: { failed: lock.failed_attempts, locked: lock.locked } },
    checks: ['a new session cannot request a new code while the user is locked (429, no e-mail)', 'verification in the new session is refused (429) and grants nothing', 'the lock belongs to the user, not the session'],
  });
  expect(sendB.status).toBe(429); expect(msgOf(sendB)).toMatch(/Too many incorrect verification codes/); expect(h.sink.count(h.email) - mails).toBe(0);
  expect(verifyB.status).toBe(429); expect(stB.body).toEqual({ verified: false }); expect(gatedB.status).toBe(403); expect(lock.locked).toBe(true);
}), 300000);

test(T('TC-23-ADM-10'), () => withOtp('23-10', async (h) => {
  const { token, sessionId, authUserId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  for (let i = 1; i <= 5; i++) await h.verify(token, offset(sent.code, i)); // lock
  const whileLocked = await h.verify(token, sent.code);
  await h.shiftLock(authUserId, { lockedUntilInSec: -1 }); // CONTROLLED-TIME: the 15-minute cooldown has elapsed
  const oldCodeAfterCooldown = await h.verify(token, sent.code); // not locked any more, but this code was already evaluated 5 times (row-level cap): a new code is needed
  await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME: resend gap
  const fresh = await h.sendAndCapture(token);
  const afterCooldown = await h.verify(token, fresh.code);
  const lock = await h.lock(authUserId); const st = await h.status(token);
  recordEvidence('TC-23-ADM-10', {
    evidence_class: 'controlled-time (cooldown elapsed by moving locked_until; the real 15-minute wait was not run)', http_status: `locked:${whileLocked.status} afterCooldown:${afterCooldown.status}`, preconditions: 'user locked; locked_until moved into the past in the synthetic lockout row',
    response: { correctCodeWhileLocked: whileLocked.status, exhaustedCodeAfterCooldown: oldCodeAfterCooldown.status, resendAfterCooldown: fresh.res.status, newCodeAfterCooldown: afterCooldown.status, lockoutAfter: { failed: lock.failed_attempts, locked: lock.locked }, statusAfter: st.body },
    checks: ['while locked even the correct code is refused (429)', 'after the cooldown the user is no longer locked: the exhausted code gets the plain 400 (not the lock message), a resend delivers a new code and it verifies (200); the failed counter restarts at 0'],
    observations: 'Recovery paths: wait for the cooldown, or a new code after it. There is no self-service unlock, so an attacker who knows the password could lock the victim out of the OTP step for 15 minutes (availability trade-off, documented).',
  });
  expect(whileLocked.status).toBe(429); expect(oldCodeAfterCooldown.status).toBe(400); expect(fresh.res.status).toBe(200); expect(afterCooldown.status).toBe(200); expect(lock.failed_attempts).toBe(0); expect(st.body).toEqual({ verified: true });
}), 300000);

test(T('TC-23-ADM-11'), () => withOtp('23-11', async (h) => {
  const { token, sessionId, authUserId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  for (let i = 1; i <= 4; i++) await h.verify(token, offset(sent.code, i)); // 4 recent failures
  const before = await h.lock(authUserId);
  await h.shiftLock(authUserId, { windowStartedAgoSec: 16 * 60 }); // CONTROLLED-TIME: those failures are now 16 minutes old
  const fifth = await h.verify(token, offset(sent.code, 5)); // forgiven window: counts as the FIRST failure
  const afterWindow = await h.lock(authUserId);
  await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME: resend gap (the first code is row-exhausted after 5 evaluations)
  const sent2 = await h.sendAndCapture(token);
  const fresh = []; for (let i = 1; i <= 4; i++) fresh.push((await h.verify(token, offset(sent2.code, i))).status); // failures 2..5 of the new window
  const lock = await h.lock(authUserId);
  recordEvidence('TC-23-ADM-11', {
    evidence_class: 'controlled-time (window_started_at moved)', http_status: `fifth:${fifth.status} next:${fresh.join(',')}`, preconditions: '4 failures, then the window start moved 16 minutes back',
    response: { failuresBefore: before.failed_attempts, fifthAfterWindowExpiry: fifth.status, counterAfterIt: afterWindow.failed_attempts, laterFailures: fresh, lockedAtEnd: lock.locked },
    checks: ['4 failures do not lock', 'a failure after the window expired restarts the count at 1 (no lock)', 'the new window locks on its own 5th failure'],
  });
  expect(before.failed_attempts).toBe(4); expect(before.locked).toBe(false);
  expect(fifth.status).toBe(400); expect(afterWindow.failed_attempts).toBe(1);
  expect(fresh).toEqual([400, 400, 400, 429]); expect(lock.locked).toBe(true);
}), 300000);

test(T('TC-23-ADM-12'), () => withOtp('23-12', async (h) => {
  const { pool, cfg } = sharedInit();
  const { token, sessionId, authUserId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const hash = (await pool.query('select code_hash from login_email_otp where session_id=$1', [sessionId])).rows[0].code_hash;
  const wrongHash = 'f'.repeat(64); // a hash that never matches
  const par = new Pool({ connectionString: cfg.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 8 });
  try {
    const results = await Promise.all(Array.from({ length: 8 }, () => par.query('select public.verify_email_otp($1,$2,$3) as ok', [sessionId, authUserId, wrongHash])));
    const lock = await h.lock(authUserId); const row = await h.row(sessionId);
    const good = await par.query('select public.verify_email_otp($1,$2,$3) as ok', [sessionId, authUserId, hash]);
    const after = await h.row(sessionId);
    recordEvidence('TC-23-ADM-12', {
      http_status: 'n/a (database function calls)', preconditions: '8 simultaneous incorrect verifications through 8 separate connections on the isolated test DB (bounded; no HTTP load); then the correct hash',
      response: { allReturnedFalse: results.every((r) => r.rows[0].ok === false), failedCounted: lock.failed_attempts, rowAttemptsEvaluated: row.attempts, locked: lock.locked, correctHashAfterLock: good.rows[0].ok, verifiedAfter: !!after.verified_at },
      checks: ['exactly 5 of the 8 parallel failures were counted (row lock serialises them); the other 3 were refused unevaluated', 'user is locked; the correct code is refused afterwards; nothing verified'],
    });
    expect(results.every((r) => r.rows[0].ok === false)).toBe(true);
    expect(lock.failed_attempts).toBe(5); expect(row.attempts).toBe(5); expect(lock.locked).toBe(true);
    expect(good.rows[0].ok).toBe(false); expect(after.verified_at).toBeNull();
    expect(sent.code).toMatch(/^\d{6}$/);
  } finally { await par.end(); }
}), 240000);

test(T('TC-23-ADM-13'), () => withOtp('23-13', async (h) => {
  const { pool, cfg } = sharedInit();
  const { sessionId, authUserId } = await h.signIn();
  const par = new Pool({ connectionString: cfg.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 6 });
  try {
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => par.query('select public.issue_email_otp($1,$2,$3) as ok', [sessionId, authUserId, `${i}`.repeat(64).slice(0, 64)])));
    const accepted = results.filter((r) => r.rows[0].ok === true).length;
    const row = await h.row(sessionId);
    recordEvidence('TC-23-ADM-13', {
      http_status: 'n/a (database function calls)', preconditions: '6 simultaneous issue_email_otp calls for one fresh session on the isolated test DB (no e-mail is sent: DB function only)',
      response: { accepted, sendsInRow: row.sends },
      checks: ['exactly one of six parallel issues is accepted (insert wins, others hit the 60 s gap)', 'the send counter is 1, never above the limits'],
    });
    expect(accepted).toBe(1); expect(row.sends).toBe(1);
  } finally { await par.end(); }
}), 240000);
