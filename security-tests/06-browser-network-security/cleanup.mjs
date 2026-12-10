// Removes ONLY synthetic Group 06 data: G06- semesters (positive control of the Admin CSRF test), restores the phone numbers changed by the positive controls
// (original values are saved by the tests in .runtime/g06-phone-backup.json), deletes audit rows written since the run start and verifies the seeded fixtures.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { assertSafeTarget } from '../shared/config/guard.mjs';

export const PHONE_BACKUP = path.join(WORKSPACE, '.runtime/g06-phone-backup.json');
export async function cleanup(startIso) {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  const pool = ctx.pool();
  try {
    let restored = 0;
    if (fs.existsSync(PHONE_BACKUP)) {
      const b = JSON.parse(fs.readFileSync(PHONE_BACKUP, 'utf8'));
      for (const [email, phone] of Object.entries(b)) { const u = (await pool.query('select user_id from users where lower(email)=lower($1)', [email])).rows[0]; if (u) { await pool.query('update students set phone_number=$2 where user_id=$1', [u.user_id, phone]); await pool.query('update staff set phone_number=$2 where user_id=$1', [u.user_id, phone]); restored++; } }
      fs.rmSync(PHONE_BACKUP, { force: true });
    }
    const sem = await pool.query("delete from semesters where name like 'G06-%'");
    const aud = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    const left = (await pool.query("select (select count(*)::int from semesters where name like 'G06-%') sem")).rows[0];
    const seeded = (await pool.query("select (select count(*)::int from users where email like '%@campuscore.test') seededUsers, (select count(*)::int from courses where course_code in ('CS301','CS305','CS310','MATH201','CS201')) seededCourses, (select count(*)::int from enrollments) enrollments, (select count(*)::int from semesters) semesters")).rows[0];
    const signIns = {}; const a = ctx.account('LECTURER'); const s = await ctx.signIn(a.email, a.password); signIns.LECTURER = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    return { phoneNumbersRestored: restored, g06SemestersRemoved: sem.rowCount, auditRowsDeleted: aud.rowCount, leftoversAfterCleanup: left, seededFixturesAfterCleanup: seeded, lecturerSignIn: signIns };
  } finally { await pool.end(); }
}
