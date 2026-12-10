// Real elapsed-time evidence (NO fixture manipulation of timestamps). The two waits run concurrently, each with its own backend/session.
// Traffic is minimal: two sends, one verify and one early resend probe.
import { test, expect, afterAll } from 'vitest';
import { withOtp, sharedClose, sharedInit } from '../../shared/helpers/otp-fixture.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group02-scenarios.mjs';

const S = buildScenarios();
const T = (id) => `${id} ${S[id].title}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
afterAll(sharedClose);

const untilDb = async (pool, sessionId, expr) => { for (let i = 0; i < 400; i++) { if ((await pool.query(`select (${expr}) as ok from login_email_otp where session_id=$1`, [sessionId])).rows[0]?.ok) return; await sleep(1000); } throw new Error('timeout waiting for real time'); };

test.concurrent(T('TC-20-ADM-05'), () => withOtp('20-05', async (h) => {
  const { pool } = sharedInit();
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const t0 = Date.now();
  await untilDb(pool, sessionId, 'now() > expires_at + interval \'2 seconds\''); // genuine passage of the configured interval
  const waited = Math.round((Date.now() - t0) / 1000);
  const late = await h.verify(token, sent.code); // correct code
  const st = await h.status(token); const row = await h.row(sessionId);
  recordEvidence('TC-20-ADM-05', {
    evidence_class: 'real-time (no timestamp manipulation)', http_status: String(late.status), preconditions: 'code issued through the application; the test waited for the real expiry',
    response: { waitedSeconds: waited, verifyAfterExpiry: { status: late.status, message: late.body?.message ?? late.body?.error }, statusAfter: st.body, verified: !!row.verified_at, attempts: row.attempts },
    checks: ['after the genuine 5-minute lifetime the correct code is rejected (400) and nothing is verified'],
    observations: 'The positive control for the same endpoint is TC-20-ADM-01 (unexpired code accepted).',
  });
  expect(waited).toBeGreaterThanOrEqual(295);
  expect(late.status).toBe(400); expect(st.body).toEqual({ verified: false }); expect(row.verified_at).toBeNull();
}), 480000);

test.concurrent(T('TC-23-ADM-03'), () => withOtp('23-03', async (h) => {
  const { token, sessionId } = await h.signIn();
  const first = await h.sendAndCapture(token);
  const early = await h.send(token); // inside the gap
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, 61000)); // genuine 61 s
  const later = await h.sendAndCapture(token);
  const row = await h.row(sessionId);
  const oldDead = await h.verify(token, first.code);
  const newOk = await h.verify(token, later.code);
  recordEvidence('TC-23-ADM-03', {
    evidence_class: 'real-time (no timestamp manipulation)', http_status: `early:${early.status} later:${later.res.status}`, preconditions: 'first send, immediate resend, then a resend after a real 61 s wait',
    response: { earlyResend: early.status, waitedSeconds: Math.round((Date.now() - t0) / 1000), resendAfterWait: later.res.status, sends: row.sends, emailsDelivered: h.sink.count(h.email), oldCode: oldDead.status, newCode: newOk.status },
    checks: ['resend inside the 60 s gap -> 429', 'resend 61 s after the first send -> 200 and a second e-mail', 'the replaced code is rejected, the new one accepted'],
  });
  expect(early.status).toBe(429); expect(later.res.status).toBe(200); expect(row.sends).toBe(2);
  expect(oldDead.status).toBe(400); expect(newOk.status).toBe(200);
}), 240000);
