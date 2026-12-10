// Removes ONLY synthetic Group 05 data: G05-prefixed courses/semesters (children first), OTP rows created for the synthetic OTP fixture user since the
// run start, and audit rows written since the run start. Verifies afterwards that nothing G05 is left, that the role-scoped negative checks changed
// nothing (migration table, application grants) and that the seeded fixtures are intact.
import { init } from './lib/g05.mjs';

export async function cleanup(startIso) {
  const { ctx, pool } = init();
  try {
    const sems = (await pool.query("select semester_id, name from semesters where name like 'G05-%'")).rows;
    const crs = await pool.query("delete from courses where course_code like 'G05-%'");
    const sm = await pool.query("delete from semesters where name like 'G05-%'");
    const otpUser = (await pool.query("select auth_user_id from users where email = 'student6@campuscore.test'")).rows[0]?.auth_user_id;
    let otpRows = 0; let lockRows = 0;
    if (otpUser) {
      otpRows = (await pool.query('delete from login_email_otp where auth_user_id=$1 and sent_at >= $2', [otpUser, startIso])).rowCount;
      lockRows = (await pool.query('delete from login_email_otp_lockout where auth_user_id=$1 and failed_attempts=0 and locked_until is null', [otpUser])).rowCount;
    }
    const aud = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    const left = (await pool.query("select (select count(*)::int from semesters where name like 'G05-%') sem, (select count(*)::int from courses where course_code like 'G05-%') crs, (select count(*)::int from login_email_otp where auth_user_id=$1) otp", [otpUser])).rows[0];
    const seeded = (await pool.query("select (select count(*)::int from users where email like '%@campuscore.test') seededUsers, (select count(*)::int from courses where course_code in ('CS301','CS305','CS310','MATH201','CS201')) seededCourses, (select count(*)::int from enrollments) enrollments, (select count(*)::int from schema_migrations) schemaMigrations")).rows[0];
    const grants = (await pool.query("select count(*)::int n from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') and table_name <> 'schema_migrations'")).rows[0].n;
    const signIns = {}; const a = ctx.account('LECTURER'); const s = await ctx.signIn(a.email, a.password); signIns.LECTURER = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    return { g05SemestersFound: sems.length, coursesRemoved: crs.rowCount, semestersRemoved: sm.rowCount, otpRowsRemoved: otpRows, otpLockoutRowsRemoved: lockRows, auditRowsDeleted: aud.rowCount, leftoversAfterCleanup: left, seededFixturesAfterCleanup: seeded, anonAuthenticatedGrantsOnApplicationTables: grants, lecturerSignIn: signIns };
  } finally { await pool.end(); }
}
