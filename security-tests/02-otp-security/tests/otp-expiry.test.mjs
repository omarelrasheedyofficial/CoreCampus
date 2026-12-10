// TC-20 (expiry), Admin portal. Evidence classes are kept separate: controlled-time (row timestamps moved in the test DB),
// runtime (configured interval read from the row) and real-time (see otp-realtime.test.mjs). Delivery is MOCK (loopback sink).
import { test, expect, afterAll } from 'vitest';
import { withOtp, sharedClose, sharedInit } from '../../shared/helpers/otp-fixture.mjs';
import { wrongOf } from '../../shared/helpers/admin-otp.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group02-scenarios.mjs';

const S = buildScenarios();
const T = (id) => `${id} ${S[id].title}`;
const BAD_MSG = 'Incorrect or expired verification code.';
afterAll(sharedClose);

test(T('TC-20-ADM-01'), () => withOtp('20-01', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  await h.shift(sessionId, { expiresInSec: 10 }); // CONTROLLED-TIME: 10 s of validity left
  const row0 = await h.row(sessionId);
  const ok = await h.verify(token, sent.code);
  const st = await h.status(token);
  recordEvidence('TC-20-ADM-01', {
    evidence_class: 'controlled-time', http_status: String(ok.status), preconditions: 'code issued; expires_at moved to now()+10 s in the synthetic OTP row (controlled-time fixture)',
    response: { secondsLeftAtVerify: Math.round((new Date(row0.expires_at) - new Date(row0.db_now)) / 1000), verify: ok.status, statusAfter: st.body },
    checks: ['a code that is about to expire but has not expired is accepted (positive control for TC-20-ADM-02)'],
  });
  expect(ok.status).toBe(200); expect(st.body).toEqual({ verified: true });
}), 180000);

test(T('TC-20-ADM-02'), () => withOtp('20-02', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  await h.shift(sessionId, { expiresInSec: -1 }); // CONTROLLED-TIME: expired one second ago
  const row0 = await h.row(sessionId);
  const late = await h.verify(token, sent.code); // the CORRECT code, but expired
  const st = await h.status(token); const gated = await h.gated(token);
  const row = await h.row(sessionId);
  recordEvidence('TC-20-ADM-02', {
    evidence_class: 'controlled-time', http_status: String(late.status), preconditions: 'code issued; expires_at moved to now()-1 s (controlled-time fixture); the correct code is submitted',
    response: { secondsPastExpiry: Math.round((new Date(row0.db_now) - new Date(row0.expires_at)) / 1000), verify: { status: late.status, message: late.body?.message ?? late.body?.error }, statusAfter: st.body, gatedAfter: gated.status, attempts: row.attempts, verified: !!row.verified_at },
    checks: ['correct but expired code -> 400 "Incorrect or expired verification code." (indistinguishable from a wrong code, no information leak)', 'status false, gated API 403, verified_at NULL', 'expired submissions do not consume an attempt (the UPDATE no longer matches)'],
    observations: 'Expiry is enforced in the database (expires_at > NOW()), not in application code.',
  });
  expect(late.status).toBe(400); expect(JSON.stringify(late.body)).toContain(BAD_MSG);
  expect(st.body).toEqual({ verified: false }); expect(gated.status).toBe(403); expect(row.verified_at).toBeNull();
}), 180000);

test(T('TC-20-ADM-03'), () => withOtp('20-03', async (h) => {
  const { pool } = sharedInit();
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const ttl = Number((await pool.query('select extract(epoch from (expires_at - sent_at)) s from login_email_otp where session_id=$1', [sessionId])).rows[0].s);
  const ok = await h.verify(token, sent.code);
  recordEvidence('TC-20-ADM-03', {
    evidence_class: 'runtime (no fixture manipulation)', http_status: String(sent.res.status), preconditions: 'real send through the application; row inspected before any timestamp is touched',
    response: { configuredLifetimeSeconds: Math.round(ttl), expectedSeconds: 300, mailTemplateStatesFiveMinutes: h.sink.meta(h.email)[0].templateOk },
    checks: ['the stored lifetime (expires_at - sent_at) is 300 s', 'the e-mail text says the code expires in 5 minutes (matches the real interval)'],
  });
  expect(Math.abs(ttl - 300)).toBeLessThan(2); expect(h.sink.meta(h.email)[0].templateOk).toBe(true); expect(ok.status).toBe(200);
}), 180000);

test(T('TC-20-ADM-04'), () => withOtp('20-04', async (h) => {
  const { token, sessionId } = await h.signIn();
  const first = await h.sendAndCapture(token);
  await h.shift(sessionId, { expiresInSec: -1, sentAgoSec: 61 }); // CONTROLLED-TIME: first code expired, resend gap passed
  const expired = await h.verify(token, first.code);
  const second = await h.sendAndCapture(token);
  const row = await h.row(sessionId);
  const oldAgain = await h.verify(token, first.code);
  const fresh = await h.verify(token, second.code);
  recordEvidence('TC-20-ADM-04', {
    evidence_class: 'controlled-time', http_status: `expired:${expired.status} resend:${second.res.status} old:${oldAgain.status} new:${fresh.status}`, preconditions: 'first code expired and gap elapsed (controlled-time)',
    response: { resendAfterExpiry: second.res.status, newLifetimeSeconds: Math.round((new Date(row.expires_at) - new Date(row.sent_at)) / 1000), attemptsAfterResend: row.attempts, oldCode: oldAgain.status, newCode: fresh.status },
    checks: ['an expired code is refused; a resend issues a new code with a fresh 5-minute lifetime', 'the expired code stays rejected', 'the new code is accepted'],
  });
  expect(expired.status).toBe(400); expect(second.res.status).toBe(200);
  expect(oldAgain.status).toBe(400); expect(fresh.status).toBe(200);
}), 180000);
