// Database integration tests for the student attendance queries: the REAL SQL against a throw-away database
// that already has the real schema + database/migrations/add_attendance.sql applied by the helper.
//
// SKIPPED unless ATTENDANCE_TEST_DATABASE_URL is set (see support/testDatabase.js for the safety rails and a
// docker one-liner). It never uses the application's DATABASE_URL and refuses to run against it.
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { TEST_DATABASE_URL, createTestDatabase, seedSynthetic } from './support/testDatabase.js';

if (!TEST_DATABASE_URL) {
  test('student attendance database integration tests', { skip: 'set ATTENDANCE_TEST_DATABASE_URL to an empty throw-away PostgreSQL database to run them' }, () => {});
} else {
  const db = await createTestDatabase();
  const { pool } = db;
  const ids = await seedSynthetic(pool);

  mock.module('../src/config/env.js', { namedExports: { env: { nodeEnv: 'test', isProduction: false, supabaseUrl: 'https://x.example', supabaseJwtSecret: 'x'.repeat(32), clientUrl: '' } } });
  mock.module('../src/config/db.js', { defaultExport: pool, namedExports: {
    query: (text, params) => pool.query(text, params),
    withTransaction: db.withTransaction,
    async testConnection() { return 'test'; },
  } });

  const service = await import('../src/modules/attendance/attendance.service.js');
  after(() => db.teardown());

  const [amal, bassem, carla, , emad] = ids.students; // index 3 (Dina) is dropped; Emad enrols later
  const asStudent = (s) => ({ studentId: s.studentId });
  const future = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  /** Inserts a session + records straight into the tables. marks = { studentId: 'present' | 'absent' | 'unmarked' }. */
  async function seedSession(kind, date, number, status, marks) {
    const sectionCol = kind === 'lecture' ? 'lecture_section_id' : 'lab_section_id';
    const sectionId = kind === 'lecture' ? ids.lectureA : ids.labA;
    const staffId = kind === 'lecture' ? ids.lecturerStaff : ids.labStaff;
    const { rows } = await pool.query(
      `INSERT INTO attendance_sessions (${sectionCol}, session_date, session_number, created_by, status, finalized_at)
       VALUES ($1, $2::date, $3, $4, $5::text, CASE WHEN $5::text = 'draft' THEN NULL ELSE now() END) RETURNING session_id`,
      [sectionId, date, number, staffId, status],
    );
    for (const [studentId, mark] of Object.entries(marks)) {
      await pool.query(
        `INSERT INTO attendance_records (session_id, student_id, status, marked_by, marked_at)
         VALUES ($1, $2, $3::text, CASE WHEN $3::text = 'unmarked' THEN NULL ELSE $4::int END, CASE WHEN $3::text = 'unmarked' THEN NULL ELSE now() END)`,
        [rows[0].session_id, Number(studentId), mark, staffId],
      );
    }
  }

  test('lecture, lab and combined percentages count only finalized, non-future sessions', async () => {
    const a = amal.studentId;
    const b = bassem.studentId;
    const c = carla.studentId;
    // lecture: Amal P, A, P (2/3); Bassem P, P, P; Carla A, A, A
    await seedSession('lecture', '2026-02-02', 1, 'finalized', { [a]: 'present', [b]: 'present', [c]: 'absent' });
    await seedSession('lecture', '2026-02-09', 2, 'finalized', { [a]: 'absent', [b]: 'present', [c]: 'absent' });
    await seedSession('lecture', '2026-02-16', 3, 'finalized', { [a]: 'present', [b]: 'present', [c]: 'absent' });
    // lab (Amal and Bassem only): Amal P, A (1/2); Bassem P, P
    await seedSession('lab', '2026-02-03', 1, 'finalized', { [a]: 'present', [b]: 'present' });
    await seedSession('lab', '2026-02-10', 2, 'finalized', { [a]: 'absent', [b]: 'present' });
    // never counted: draft, cancelled, future-dated finalized
    await seedSession('lecture', '2026-02-23', 4, 'draft', { [a]: 'absent', [b]: 'absent', [c]: 'absent' });
    await seedSession('lecture', '2026-03-02', 5, 'cancelled', { [a]: 'absent', [b]: 'absent', [c]: 'absent' });
    await seedSession('lecture', future, 6, 'finalized', { [a]: 'absent', [b]: 'absent', [c]: 'absent' });

    const mine = (await service.getMyAttendance(asStudent(amal))).courses[0];
    assert.deepEqual([mine.lecture.eligibleSessions, mine.lecture.attendedSessions, mine.lecture.attendancePercent], [3, 2, 66.7]);
    assert.deepEqual([mine.lab.eligibleSessions, mine.lab.attendedSessions, mine.lab.attendancePercent], [2, 1, 50]);
    assert.deepEqual([mine.combined.eligibleSessions, mine.combined.attendedSessions, mine.combined.attendancePercent], [5, 3, 60]);
    assert.equal(mine.combined.belowMinimum, true);
    assert.equal(mine.hasLab, true);

    const lectureOnly = (await service.getMyAttendance(asStudent(carla))).courses[0];
    assert.equal(lectureOnly.hasLab, false);
    assert.equal(lectureOnly.lab.attendancePercent, null, 'no lab sessions: N/A');
    assert.deepEqual([lectureOnly.combined.attendedSessions, lectureOnly.combined.eligibleSessions, lectureOnly.combined.attendancePercent], [0, 3, 0]);

    const full = (await service.getMyAttendance(asStudent(bassem))).courses[0];
    assert.equal(full.combined.attendancePercent, 100);
    assert.equal(full.combined.belowMinimum, false);
  });

  test('history lists only counted sessions of the caller, newest first', async () => {
    const detail = await service.getMyCourseAttendance(asStudent(amal), ids.courseId);
    assert.deepEqual(
      detail.history.map((h) => [h.sessionDate, h.type, h.status]),
      [['2026-02-16', 'lecture', 'present'], ['2026-02-10', 'lab', 'absent'], ['2026-02-09', 'lecture', 'absent'], ['2026-02-03', 'lab', 'present'], ['2026-02-02', 'lecture', 'present']],
    );
  });

  test('summary adds up across the courses of the signed-in student', async () => {
    const summary = await service.getMySummary(asStudent(amal));
    assert.deepEqual([summary.courseCount, summary.combined.attendedSessions, summary.combined.eligibleSessions, summary.coursesBelowMinimum], [1, 3, 5, 1]);
  });

  test('a student who was not enrolled when sessions were held has no eligible sessions (N/A, not absent)', async () => {
    await ids.enroll(emad, ids.lectureA, null); // enrols after every session above was created
    const course = (await service.getMyAttendance(asStudent(emad))).courses[0];
    assert.equal(course.combined.eligibleSessions, 0);
    assert.equal(course.combined.absentSessions, 0);
    assert.equal(course.combined.attendancePercent, null);
    assert.equal(course.combined.belowMinimum, false);
    assert.deepEqual((await service.getMyCourseAttendance(asStudent(emad), ids.courseId)).history, []);
  });

  test('isolation: no enrollment -> no data; dropped students see nothing', async () => {
    const dina = ids.students[3];
    assert.deepEqual((await service.getMyAttendance(asStudent(dina))).courses, []);
    await assert.rejects(service.getMyCourseAttendance(asStudent(dina), ids.courseId), (err) => err.statusCode === 404);
    await assert.rejects(service.getMyCourseAttendance(asStudent(amal), 987654), (err) => err.statusCode === 404);
  });

  test('moving to another lecture section keeps earlier attendance (matched through the course)', async () => {
    await pool.query(`UPDATE enrollments SET lecture_section_id = $1 WHERE student_id = $2`, [ids.lectureB, carla.studentId]);
    const course = (await service.getMyAttendance(asStudent(carla))).courses[0];
    assert.deepEqual([course.lecture.eligibleSessions, course.lecture.absentSessions], [3, 3]);
  });
}
