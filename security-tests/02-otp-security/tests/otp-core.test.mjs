// TC-19 (correct / incorrect OTP) and TC-21 (single use), Admin portal. REAL Admin backend + real test-project Auth/DB.
// Delivery is MOCK: the provider call is answered by a loopback sink; codes are held in memory only and never written to evidence.
import { test, expect, afterAll } from 'vitest';
import { withOtp, sharedClose, sharedInit } from '../../shared/helpers/otp-fixture.mjs';
import { wrongOf } from '../../shared/helpers/admin-otp.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group02-scenarios.mjs';

const S = buildScenarios();
const T = (id) => `${id} ${S[id].title}`;
const GATED_MSG = 'Email verification required.';
const BAD_MSG = 'Incorrect or expired verification code.';
afterAll(sharedClose);

test(T('TC-19-ADM-01'), () => withOtp('19-01', async (h) => {
  const { token, sessionId } = await h.signIn();
  const before = { status: (await h.status(token)).body, gated: (await h.gated(token)).status, gatedMsg: (await h.gated(token)).body?.message ?? (await h.gated(token)).body?.error };
  const sent = await h.sendAndCapture(token);
  const ok = await h.verify(token, sent.code);
  const after = { status: (await h.status(token)).body, gated: (await h.gated(token)).status };
  const row = await h.row(sessionId);
  recordEvidence('TC-19-ADM-01', {
    http_status: `send:${sent.res.status} verify:${ok.status}`, preconditions: 'fresh Admin session (password sign-in), no OTP row, mock mail sink',
    request: { sequence: 'GET status, GET gated route, POST send, POST verify(correct code from sink), GET status, GET gated route' },
    response: { before, send: { status: sent.res.status, emailsDelivered: sent.delivered }, verify: { status: ok.status, body: ok.body }, after, rowAfter: { attempts: row.attempts, sends: row.sends, verified: !!row.verified_at } },
    checks: ['before verification: status {verified:false} and the gated API is refused', 'send returned 200 and exactly one (mock) e-mail was delivered to the synthetic recipient', 'correct code -> 200 {verified:true}', 'after: status {verified:true} and the gated API answers 200'],
    source_refs: ['admin-portal/backend/src/modules/auth/emailOtp.service.js verifyOTP', 'public.verify_email_otp'], delivery: 'MOCK (loopback sink)',
  });
  expect(before.status).toEqual({ verified: false }); expect(before.gated).toBe(403);
  expect(sent.res.status).toBe(200); expect(sent.delivered).toBe(1); expect(sent.code).toMatch(/^\d{6}$/);
  expect(ok.status).toBe(200); expect(ok.body).toEqual({ verified: true });
  expect(after.status).toEqual({ verified: true }); expect(after.gated).toBe(200);
  expect(row.attempts).toBe(1);
}), 180000);

test(T('TC-19-ADM-02'), () => withOtp('19-02', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const bad = await h.verify(token, wrongOf(sent.code));
  const st = await h.status(token); const gated = await h.gated(token);
  const row = await h.row(sessionId);
  const good = await h.verify(token, sent.code); // control: the real code still works afterwards, so the rejection was about the wrong code
  recordEvidence('TC-19-ADM-02', {
    http_status: `wrong:${bad.status} control:${good.status}`, preconditions: 'fresh session, one code issued',
    request: { sequence: 'POST send, POST verify(wrong 6-digit code), GET status, GET gated route, DB row, POST verify(correct code) as control' },
    response: { wrong: { status: bad.status, message: bad.body?.message ?? bad.body?.error }, statusAfterWrong: st.body, gatedAfterWrong: gated.status, rowAfterWrong: { attempts: row.attempts, verified: !!row.verified_at }, controlCorrectCode: good.status },
    checks: ['wrong code -> 400 "Incorrect or expired verification code."', 'status stays {verified:false}; gated API still 403; verified_at stays NULL; attempts=1', 'control: the correct code is then accepted (fixture is not dead)'],
  });
  expect(bad.status).toBe(400); expect(JSON.stringify(bad.body)).toContain(BAD_MSG);
  expect(st.body).toEqual({ verified: false }); expect(gated.status).toBe(403);
  expect(row.verified_at).toBeNull(); expect(row.attempts).toBe(1);
  expect(good.status).toBe(200);
}), 180000);

test(T('TC-19-ADM-03'), () => withOtp('19-03', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const cases = [['letters', 'abcdef'], ['5 digits', '12345'], ['7 digits', '1234567'], ['with space', '123 456'], ['number type', 123456], ['null', null], ['missing', undefined]];
  const out = [];
  for (const [name, v] of cases) { const r = await h.verify(token, v); out.push({ case: name, status: r.status, message: r.body?.message ?? r.body?.error }); }
  const row = await h.row(sessionId);
  recordEvidence('TC-19-ADM-03', {
    http_status: out.map((o) => o.status).join(','), preconditions: 'fresh session, one code issued',
    request: { cases: cases.map(([n]) => n) }, response: { results: out, attemptsAfter: row.attempts, verified: !!row.verified_at },
    checks: ['every malformed input -> 400 "Enter a six-digit code."', 'none of them consumed an attempt (attempts=0) or verified the session'],
    observations: 'Input validation happens before the database call, so malformed codes do not count towards the 5-attempt limit (they do count towards the route rate limiter; see TC-23-ADM-06).',
  });
  expect(sent.res.status).toBe(200);
  for (const o of out) { expect(o.status, o.case).toBe(400); expect(o.message, o.case).toBe('Enter a six-digit code.'); }
  expect(row.attempts).toBe(0); expect(row.verified_at).toBeNull();
}), 180000);

test(T('TC-19-ADM-04'), () => withOtp('19-04', async (h) => {
  const { token, sessionId } = await h.signIn();
  const none = await h.verify(token, '123456'); // no code issued for this session yet
  const rowNone = await h.row(sessionId);
  const { default: request } = await import('supertest');
  const noAuth = [await request(h.backend.url).get('/api/auth/email-otp/status'), await request(h.backend.url).post('/api/auth/email-otp/send').send({}), await request(h.backend.url).post('/api/auth/email-otp/verify').send({ code: '123456' })];
  const badToken = await request(h.backend.url).post('/api/auth/email-otp/send').set('Authorization', 'Bearer not.a.jwt').send({});
  recordEvidence('TC-19-ADM-04', {
    http_status: `noCodeIssued:${none.status} unauth:${noAuth.map((r) => r.status).join('/')} badToken:${badToken.status}`, preconditions: 'authenticated session with no OTP row; unauthenticated requests',
    response: { verifyWithoutIssuedCode: { status: none.status, message: none.body?.message ?? none.body?.error, rowCreated: !!rowNone }, unauthenticated: noAuth.map((r) => r.status), invalidToken: badToken.status, mailsDelivered: h.sink.total() },
    checks: ['verify with no issued code -> 400 and no row/verification is created', 'status, send and verify without credentials -> 401', 'malformed bearer -> 401, no e-mail sent'],
  });
  expect(none.status).toBe(400); expect(rowNone).toBeNull();
  expect(noAuth.map((r) => r.status)).toEqual([401, 401, 401]); expect(badToken.status).toBe(401);
  expect(h.sink.total()).toBe(0);
}), 180000);

test(T('TC-19-ADM-05'), () => withOtp('19-05', async (h) => {
  const A = await h.signIn(); const B = await h.signIn();
  const sentA = await h.sendAndCapture(A.token);
  const sentB = await h.sendAndCapture(B.token);
  const crossB = await h.verify(B.token, sentA.code); // A's code on B's session
  const stB = await h.status(B.token);
  const rowB = await h.row(B.sessionId);
  const okB = await h.verify(B.token, sentB.code);
  const crossA = await h.verify(A.token, sentB.code);
  recordEvidence('TC-19-ADM-05', {
    http_status: `A-code-on-B:${crossB.status} B-own:${okB.status} B-code-on-A:${crossA.status}`, preconditions: 'two independent sessions of the same synthetic Admin, a code issued for each',
    response: { codeOfAOnSessionB: crossB.status, statusB: stB.body, attemptsB: rowB.attempts, ownCodeOnB: okB.status, codeOfBOnSessionA: crossA.status },
    checks: ['a valid code issued for session A is rejected on session B and does not verify B', 'session B verifies only with its own code', 'B\'s code does not verify A either'],
    source_refs: ['hash = HMAC-SHA256(OTP_SECRET, authUserId:sessionId:code)'],
  });
  expect(sentA.code).not.toBe(sentB.code);
  expect(crossB.status).toBe(400); expect(stB.body).toEqual({ verified: false });
  expect(okB.status).toBe(200); expect(crossA.status).toBe(400);
}), 240000);

test(T('TC-19-ADM-06'), () => withOtp('19-06', async (h) => {
  const { cfg, pool } = sharedInit();
  const { token, sessionId, authUserId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const row = (await pool.query('select code_hash from login_email_otp where session_id=$1', [sessionId])).rows[0];
  const anon = { apikey: cfg.env.TEST_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
  const asUser = { ...anon, Authorization: `Bearer ${token}` };
  const sel = await fetch(`${cfg.apiUrl}/rest/v1/login_email_otp?select=*`, { headers: asUser });
  const selAnon = await fetch(`${cfg.apiUrl}/rest/v1/login_email_otp?select=*`, { headers: anon });
  const rpcBody = JSON.stringify({ p_session: sessionId, p_user: authUserId, p_hash: 'x' });
  const rpcIssue = await fetch(`${cfg.apiUrl}/rest/v1/rpc/issue_email_otp`, { method: 'POST', headers: asUser, body: rpcBody });
  const rpcVerify = await fetch(`${cfg.apiUrl}/rest/v1/rpc/verify_email_otp`, { method: 'POST', headers: asUser, body: rpcBody });
  const stored = row.code_hash;
  recordEvidence('TC-19-ADM-06', {
    http_status: `select:${sel.status}/${selAnon.status} rpc:${rpcIssue.status}/${rpcVerify.status}`, preconditions: 'one OTP row for the synthetic Admin session',
    response: { storedValueIsHexSha256: /^[0-9a-f]{64}$/.test(stored), storedValueContainsCode: stored.includes(sent.code), authenticatedSelectStatus: sel.status, anonSelectStatus: selAnon.status, authenticatedRpcIssue: rpcIssue.status, authenticatedRpcVerify: rpcVerify.status },
    checks: ['code_hash is a 64-hex HMAC, not the code', 'PostgREST with anon / authenticated JWT cannot read login_email_otp (401/403) and cannot call issue_email_otp / verify_email_otp (401/403/404)'],
    observations: 'An end user cannot self-verify by calling the database functions directly.',
  });
  expect(stored).toMatch(/^[0-9a-f]{64}$/); expect(stored).not.toContain(sent.code);
  for (const r of [sel, selAnon, rpcIssue, rpcVerify]) expect([401, 403, 404]).toContain(r.status);
  const rows = await sel.json().catch(() => null);
  expect(Array.isArray(rows) && rows.length > 0).toBe(false);
}), 180000);

// ---------------- TC-21 single use ----------------
test(T('TC-21-ADM-01'), () => withOtp('21-01', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  const first = await h.verify(token, sent.code);
  const replay = await h.verify(token, sent.code);
  const st = await h.status(token);
  const row = await h.row(sessionId);
  recordEvidence('TC-21-ADM-01', {
    http_status: `first:${first.status} replay:${replay.status}`, preconditions: 'fresh session, one code issued',
    response: { first: first.body, replay: { status: replay.status, message: replay.body?.message ?? replay.body?.error }, statusAfter: st.body, attempts: row.attempts },
    checks: ['first verification -> 200 {verified:true}', 'the same code replayed -> 400 "Incorrect or expired verification code."', 'session stays verified (the replay does not undo verification)'],
    observations: 'Single use is enforced in verify_email_otp by "WHERE verified_at IS NULL": after success the row is no longer updatable.',
  });
  expect(first.status).toBe(200); expect(replay.status).toBe(400); expect(JSON.stringify(replay.body)).toContain(BAD_MSG);
  expect(st.body).toEqual({ verified: true });
}), 180000);

test(T('TC-21-ADM-02'), () => withOtp('21-02', async (h) => {
  const { token, sessionId } = await h.signIn();
  const sent = await h.sendAndCapture(token);
  await h.verify(token, sent.code);
  const r1 = await h.row(sessionId);
  await h.shift(sessionId, { sentAgoSec: 120 }); // CONTROLLED-TIME: remove the resend gap so only the "already verified" rule can refuse
  const replay = await h.verify(token, sent.code);
  const wrong = await h.verify(token, wrongOf(sent.code));
  const mails = h.sink.count(h.email);
  const resend = await h.send(token);
  const r2 = await h.row(sessionId);
  recordEvidence('TC-21-ADM-02', {
    http_status: `replay:${replay.status} wrongAfter:${wrong.status} resendAfterVerified:${resend.status}`, preconditions: 'verified session; sent_at moved 120 s into the past (controlled-time) so the 60 s gap cannot be the reason for refusal',
    response: { verifiedAtUnchanged: String(r1.verified_at) === String(r2.verified_at), attemptsBefore: r1.attempts, attemptsAfter: r2.attempts, sendsBefore: r1.sends, sendsAfter: r2.sends, resendStatus: resend.status, resendMessage: resend.body?.message ?? resend.body?.error, extraEmails: h.sink.count(h.email) - mails },
    checks: ['replay and wrong code after success change nothing (verified_at, attempts)', 'a new code cannot be issued for an already verified session (429) and no e-mail is sent'],
  });
  expect(String(r1.verified_at)).toBe(String(r2.verified_at)); expect(r2.attempts).toBe(r1.attempts);
  expect(resend.status).toBe(429); expect(r2.sends).toBe(r1.sends); expect(h.sink.count(h.email)).toBe(mails);
}), 180000);

test(T('TC-21-ADM-03'), () => withOtp('21-03', async (h) => {
  const { token, sessionId } = await h.signIn();
  const first = await h.sendAndCapture(token);
  await h.shift(sessionId, { sentAgoSec: 61 }); // CONTROLLED-TIME: pass the 60 s resend gap
  const second = await h.sendAndCapture(token);
  const oldTry = await h.verify(token, first.code);
  const stMid = await h.status(token);
  const newTry = await h.verify(token, second.code);
  const row = await h.row(sessionId);
  recordEvidence('TC-21-ADM-03', {
    http_status: `old:${oldTry.status} new:${newTry.status}`, preconditions: 'two codes issued for one session (resend after the gap, controlled-time)',
    response: { resendStatus: second.res.status, codesDiffer: first.code !== second.code, oldCode: oldTry.status, statusAfterOld: stMid.body, newCode: newTry.status, sends: row.sends },
    checks: ['the resend replaces the stored hash: the superseded code -> 400 and does not verify', 'the newest code -> 200'],
  });
  expect(second.res.status).toBe(200);
  if (first.code === second.code) throw new Error('fixture: both codes identical (1 in 10^6); rerun');
  expect(oldTry.status).toBe(400); expect(stMid.body).toEqual({ verified: false }); expect(newTry.status).toBe(200);
}), 180000);

test(T('TC-21-ADM-04'), () => withOtp('21-04', async (h) => {
  const A = await h.signIn();
  const sentA = await h.sendAndCapture(A.token);
  const okA = await h.verify(A.token, sentA.code);
  const B = await h.signIn(); // new session of the same user
  const stB = await h.status(B.token);
  const gatedB = await h.gated(B.token);
  const sentB = await h.sendAndCapture(B.token);
  const reuse = await h.verify(B.token, sentA.code);
  const stB2 = await h.status(B.token);
  recordEvidence('TC-21-ADM-04', {
    http_status: `A:${okA.status} Bstatus:${stB.status}/${gatedB.status} reuse:${reuse.status}`, preconditions: 'session A verified with its code; a second session B of the same synthetic Admin',
    response: { sessionBInitiallyVerified: stB.body, gatedOnB: gatedB.status, usedCodeOnB: reuse.status, statusBAfter: stB2.body, newCodeIssuedForB: sentB.res.status },
    checks: ['verification of session A does not carry over to session B (status false, gated API 403)', 'A\'s used code is rejected on B and B stays unverified'],
  });
  expect(okA.status).toBe(200); expect(stB.body).toEqual({ verified: false }); expect(gatedB.status).toBe(403);
  expect(reuse.status).toBe(400); expect(stB2.body).toEqual({ verified: false });
}), 240000);
