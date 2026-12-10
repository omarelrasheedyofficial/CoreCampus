// Reusable email-OTP test helper (Group 02). Written against the Admin portal API but parameterised by routes/portal,
// so a future portal that adopts the same OTP design can reuse it. Never writes a code to disk: codes come from the in-memory sink.
import request from 'supertest';

export const ADMIN_OTP_ROUTES = { base: '/api/auth/email-otp', gated: '/api/users' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const wrongOf = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0'); // a different six-digit code

export function otpHarness({ ctx, pool, sink, backend, account, routes = ADMIN_OTP_ROUTES }) {
  const created = { sessions: new Set(), tokens: [], users: new Set() };
  const authed = (m, p, token) => request(backend.url)[m](p).set('Authorization', `Bearer ${token}`);
  const h = {
    sink, backend, email: account.email,
    async signIn() {
      for (let i = 0; i < 3; i++) {
        const r = await ctx.signIn(account.email, account.password);
        if (r.status === 429) { await sleep(65000); continue; }
        if (r.status !== 200) throw new Error(`synthetic account sign-in failed (${r.status})`);
        const claims = ctx.decode(r.body.access_token);
        created.sessions.add(claims.session_id); created.users.add(claims.sub); created.tokens.push(r.body.access_token);
        return { token: r.body.access_token, sessionId: claims.session_id, authUserId: claims.sub };
      }
      throw new Error('sign-in rate limited');
    },
    status: (t) => authed('get', `${routes.base}/status`, t),
    send: (t) => authed('post', `${routes.base}/send`, t).send({}),
    verify: (t, code) => authed('post', `${routes.base}/verify`, t).send(code === undefined ? {} : { code }),
    gated: (t) => authed('get', routes.gated, t),
    /** send and return the delivered code from the sink (memory only); asserts exactly one new message */
    async sendAndCapture(t) {
      const before = sink.count(account.email);
      const res = await h.send(t);
      const delivered = sink.count(account.email) - before;
      return { res, delivered, code: delivered === 1 ? sink.peekCode(account.email) : null };
    },
    async row(sessionId) {
      const { rows } = await pool.query('select attempts, sends, verified_at, sent_at, expires_at, length(code_hash) as hash_len, now() as db_now from login_email_otp where session_id = $1', [sessionId]);
      return rows[0] ?? null;
    },
    /** CONTROLLED-TIME fixture: moves the synthetic row's timestamps. Only for rows this run created. */
    async shift(sessionId, { sentAgoSec, expiresInSec }) {
      if (!created.sessions.has(sessionId)) throw new Error('refusing to modify a row this run did not create');
      if (sentAgoSec !== undefined) await pool.query("update login_email_otp set sent_at = now() - make_interval(secs => $2) where session_id = $1", [sessionId, sentAgoSec]);
      if (expiresInSec !== undefined) await pool.query("update login_email_otp set expires_at = now() + make_interval(secs => $2) where session_id = $1", [sessionId, expiresInSec]);
    },
    /** FIX-04 per-user lockout row (counter, window, cooldown) */
    async lock(authUserId) {
      const { rows } = await pool.query('select failed_attempts, window_started_at, locked_until, coalesce(locked_until > now(), false) as locked, now() as db_now from login_email_otp_lockout where auth_user_id = $1', [authUserId]);
      return rows[0] ?? null;
    },
    /** CONTROLLED-TIME fixture for the lockout row (only for users this run signed in) */
    async shiftLock(authUserId, { lockedUntilInSec, windowStartedAgoSec, failed }) {
      if (!created.users.has(authUserId)) throw new Error('refusing to modify a lockout row this run did not create');
      if (lockedUntilInSec !== undefined) await pool.query("update login_email_otp_lockout set locked_until = now() + make_interval(secs => $2) where auth_user_id = $1", [authUserId, lockedUntilInSec]);
      if (windowStartedAgoSec !== undefined) await pool.query("update login_email_otp_lockout set window_started_at = now() - make_interval(secs => $2) where auth_user_id = $1", [authUserId, windowStartedAgoSec]);
      if (failed !== undefined) await pool.query("update login_email_otp_lockout set failed_attempts = $2 where auth_user_id = $1", [authUserId, failed]);
    },
    async finish() {
      for (const u of created.users) await pool.query('delete from login_email_otp_lockout where auth_user_id = $1', [u]).catch(() => {});
      for (const id of created.sessions) await pool.query('delete from login_email_otp where session_id = $1', [id]).catch(() => {});
      for (const t of created.tokens) await ctx.signOut(t).catch(() => {});
    },
    createdSessions: () => [...created.sessions],
  };
  return h;
}
