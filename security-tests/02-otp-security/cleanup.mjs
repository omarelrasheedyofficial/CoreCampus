// Removes ONLY synthetic fixtures created by a Group 02 run: audit rows since the run start and OTP rows touched by this run
// (the table was empty at the start; rows belong to the synthetic Admin account). Verifies the account password afterwards.
import { testContext } from '../shared/helpers/supa.mjs';
import { assertSafeTarget } from '../shared/config/guard.mjs';

export async function cleanup(startIso) {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  const pool = ctx.pool();
  try {
    const adminEmail = ctx.account('ADMIN').email;
    const otp = await pool.query("delete from login_email_otp where auth_user_id in (select auth_user_id from users where lower(email)=lower($1)) returning 1", [adminEmail]);
    const lock = await pool.query("delete from login_email_otp_lockout where auth_user_id in (select auth_user_id from users where lower(email)=lower($1)) returning 1", [adminEmail]).catch(() => ({ rowCount: 0 }));
    const byType = (await pool.query('select event_type, count(*)::int n from audit_logs where created_at >= $1 group by 1 order by 1', [startIso])).rows;
    const del = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    const left = Number((await pool.query('select count(*) n from login_email_otp')).rows[0].n);
    const s = await ctx.signIn(adminEmail, ctx.account('ADMIN').password);
    if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    return { otpRowsDeleted: otp.rowCount, lockoutRowsDeleted: lock.rowCount, otpRowsRemaining: left, auditRowsDeleted: del.rowCount, auditRowsByType: byType, adminPasswordStillValid: s.status === 200 };
  } finally { await pool.end(); }
}
