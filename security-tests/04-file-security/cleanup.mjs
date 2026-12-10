// Removes ONLY synthetic Group 04 data: G04-prefixed semesters/courses (children first), their storage objects (DB-tracked AND objects that
// exist only in Storage, e.g. leftovers of rejected uploads), g04-probe/ objects, audit rows written since the run start.
// Verifies afterwards that nothing G04 is left and the seeded fixtures (counts, accounts) are intact.
import { testContext } from '../shared/helpers/supa.mjs';
import { assertSafeTarget } from '../shared/config/guard.mjs';
import { dropFixture, storageTree, removeKeys } from './lib/g04.mjs';

export async function cleanup(startIso) {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  const pool = ctx.pool();
  try {
    const sems = (await pool.query("select name from semesters where name like 'G04-%'")).rows.map((r) => r.name);
    for (const name of sems) await dropFixture(pool, { tag: name.replace(/^G04-/, '') }, ctx.cfg);
    let probeRemoved = 0;
    for (const bucket of ['course-materials', 'student-submissions']) { const keys = (await storageTree(ctx.cfg, bucket, 'g04-probe')).map((o) => o.key); probeRemoved += keys.length; await removeKeys(ctx.cfg, bucket, keys); }
    const byType = (await pool.query('select event_type, count(*)::int n from audit_logs where created_at >= $1 group by 1 order by 1', [startIso])).rows;
    const aud = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    const left = (await pool.query("select (select count(*)::int from semesters where name like 'G04-%') sem, (select count(*)::int from courses where course_code like 'G04-%') crs, (select count(*)::int from assignments where title like 'G04%') asg, (select count(*)::int from course_materials where title like 'G04%') mat")).rows[0];
    const strayObjects = (await Promise.all(['course-materials', 'student-submissions'].map((b) => storageTree(ctx.cfg, b, 'g04-probe')))).flat().length;
    const seeded = (await pool.query("select (select count(*)::int from users where email like '%@campuscore.test') seededUsers, (select count(*)::int from courses where course_code in ('CS301','CS305','CS310','MATH201','CS201')) seededCourses, (select count(*)::int from enrollments) enrollments, (select count(*)::int from staff where phone_number is not null) staffWithPhone, (select count(*)::int from students where phone_number is not null) studentsWithPhone")).rows[0];
    const signIns = {};
    for (const r of ['LECTURER']) { const a = ctx.account(r); const s = await ctx.signIn(a.email, a.password); signIns[r] = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token); }
    return { g04SemestersRemoved: sems.length, probeObjectsRemoved: probeRemoved, auditRowsDeleted: aud.rowCount, auditRowsByType: byType, leftoversAfterCleanup: left, strayProbeObjects: strayObjects, seededFixturesAfterCleanup: seeded, lecturerSignIn: signIns };
  } finally { await pool.end(); }
}
