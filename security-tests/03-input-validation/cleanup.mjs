// Removes ONLY synthetic Group 03 data: G03-prefixed semesters/courses (and everything under them), g03-* users (+ Auth accounts),
// storage objects of removed submissions/materials, audit rows since the run start, OTP/lockout rows of the synthetic Admin accounts.
// Verifies the seeded fixtures (counts, accounts, phone numbers) are intact afterwards.
import { testContext } from '../shared/helpers/supa.mjs';
import { assertSafeTarget } from '../shared/config/guard.mjs';
import { dropSyntheticUsers, removeObjects } from './lib/g03.mjs';

export async function cleanup(startIso) {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  const pool = ctx.pool();
  try {
    const sems = (await pool.query("select semester_id from semesters where name like 'G03-%' or name like '<img%'")).rows.map((r) => r.semester_id);
    const cids = sems.length ? (await pool.query('select course_id from courses where semester_id = any($1)', [sems])).rows.map((r) => r.course_id) : [];
    let storageObjects = 0;
    if (cids.length) {
      const objs = [
        ...(await pool.query('select storage_key k from submissions where assignment_id in (select assignment_id from assignments where course_id = any($1))', [cids])).rows.map((r) => ['student-submissions', r.k]),
        ...(await pool.query('select storage_key k from course_materials where course_id = any($1)', [cids])).rows.map((r) => ['course-materials', r.k]),
      ];
      storageObjects = objs.length;
      await pool.query('delete from submissions where assignment_id in (select assignment_id from assignments where course_id = any($1))', [cids]);
      for (const t of ['announcements', 'course_materials', 'assignments', 'enrollments', 'lecture_sections', 'lab_sections']) await pool.query(`delete from ${t} where course_id = any($1)`, [cids]);
      await pool.query('delete from courses where course_id = any($1)', [cids]);
      await removeObjects(ctx.cfg, objs);
    }
    if (sems.length) await pool.query('delete from semesters where semester_id = any($1)', [sems]);
    const users = await dropSyntheticUsers(pool, ctx.cfg);
    // also remove any g03 storage keys left behind by DB-only fixture rows (none expected: those rows have no object)
    const emails = ['admin@campuscore.test', 'l.nabil@campuscore.test'];
    const otp = await pool.query('delete from login_email_otp where auth_user_id in (select auth_user_id from users where lower(email) = any($1)) returning 1', [emails]);
    const lock = await pool.query('delete from login_email_otp_lockout where auth_user_id in (select auth_user_id from users where lower(email) = any($1)) returning 1', [emails]).catch(() => ({ rowCount: 0 }));
    const byType = (await pool.query('select event_type, count(*)::int n from audit_logs where created_at >= $1 group by 1 order by 1', [startIso])).rows;
    const aud = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    const left = (await pool.query("select (select count(*)::int from semesters where name like 'G03-%' or name like '<img%') sem, (select count(*)::int from courses where course_code like 'G03-%') crs, (select count(*)::int from users where email like 'g03-%') usr, (select count(*)::int from auth.users where email like 'g03-%') authusr, (select count(*)::int from submissions where storage_key like 'g03/%') sub")).rows[0];
    const seeded = (await pool.query("select (select count(*)::int from users where email like '%@campuscore.test' and email not like 'g03-%') seededUsers, (select count(*)::int from courses where course_code in ('CS301','CS305','CS310','MATH201','CS201')) seededCourses, (select count(*)::int from enrollments) enrollments, (select count(*)::int from staff where phone_number is not null) staffWithPhone, (select count(*)::int from students where phone_number is not null) studentsWithPhone")).rows[0];
    const signIns = {};
    for (const r of ['ADMIN']) { const a = ctx.account(r); const s = await ctx.signIn(a.email, a.password); signIns[r] = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token); }
    return { g03SemestersRemoved: sems.length, g03CoursesRemoved: cids.length, g03UsersRemoved: users, storageObjectsRequested: storageObjects, otpRowsDeleted: otp.rowCount, lockoutRowsDeleted: lock.rowCount, auditRowsDeleted: aud.rowCount, auditRowsByType: byType, leftoversAfterCleanup: left, seededFixturesAfterCleanup: seeded, adminSignIn: signIns };
  } finally { await pool.end(); }
}
