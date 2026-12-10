// Removes ONLY synthetic Group 07 data: audit rows written since the run start (login-failed reports, unauthenticated-access events), the synthetic Admin's OTP rows
// and lockout row created by the OTP limiter test, then verifies the seeded fixtures and a sign-in. Never touches production.
import { testContext } from '../shared/helpers/supa.mjs';
import { assertSafeTarget } from '../shared/config/guard.mjs';

export async function cleanup(startIso) {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  const pool = ctx.pool();
  try {
    const adminEmail = ctx.account('ADMIN').email;
    const otp = await pool.query("delete from login_email_otp where auth_user_id in (select auth_user_id from users where lower(email)=lower($1)) returning 1", [adminEmail]).catch(() => ({ rowCount: 0 }));
    const lock = await pool.query("delete from login_email_otp_lockout where auth_user_id in (select auth_user_id from users where lower(email)=lower($1)) returning 1", [adminEmail]).catch(() => ({ rowCount: 0 }));
    const byType = (await pool.query('select event_type, count(*)::int n from audit_logs where created_at >= $1 group by 1 order by 1', [startIso])).rows;
    const del = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    const seeded = (await pool.query("select (select count(*)::int from users where email like '%@campuscore.test') seededUsers, (select count(*)::int from courses where course_code in ('CS301','CS305','CS310','MATH201','CS201')) seededCourses, (select count(*)::int from enrollments) enrollments")).rows[0];
    const s = await ctx.signIn(adminEmail, ctx.account('ADMIN').password); if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    return { otpRowsDeleted: otp.rowCount, lockoutRowsDeleted: lock.rowCount, auditRowsDeleted: del.rowCount, auditRowsByType: byType, seededFixturesAfterCleanup: seeded, adminSignInStatus: s.status };
  } finally { await pool.end(); }
}
