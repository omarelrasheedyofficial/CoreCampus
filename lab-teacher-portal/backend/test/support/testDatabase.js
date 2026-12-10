// Helper for attendance.db.test.js. It builds the CampusCore schema + the attendance migration inside an EMPTY,
// THROW-AWAY plain PostgreSQL database that YOU name in ATTENDANCE_TEST_DATABASE_URL, e.g. a local container:
//
//   docker run --rm -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:16
//   ATTENDANCE_TEST_DATABASE_URL=postgresql://postgres:test@localhost:55432/postgres npm test
//
// Safety rails (the test refuses to start, and touches nothing, if any of them fails):
//   * the variable must be set explicitly - there is no default;
//   * it must NOT point at the database this backend is configured with (DATABASE_URL / backend .env);
//   * the database must be empty (no public.users and no attendance tables yet).
// Do not point it at a Supabase project: the base schema adds a foreign key to auth.users when that exists.
import { existsSync, readFileSync } from 'node:fs';
import pg from 'pg';

const databaseDir = new URL('../../../database/migrations/', import.meta.url);

export const TEST_DATABASE_URL = process.env.ATTENDANCE_TEST_DATABASE_URL ?? '';

function endpointOf(url) {
  const u = new URL(url);
  return `${u.hostname}:${u.port || '5432'}/${u.pathname.replace(/^\//, '')}`.toLowerCase();
}

function configuredEndpoints() {
  const found = new Set();
  if (process.env.DATABASE_URL) found.add(endpointOf(process.env.DATABASE_URL));
  for (const file of ['../../.env', '../../../.env']) {
    const path = new URL(file, import.meta.url);
    if (!existsSync(path)) continue;
    const match = /^DATABASE_URL\s*=\s*(.+)$/m.exec(readFileSync(path, 'utf8'));
    if (match) {
      try { found.add(endpointOf(match[1].trim().replace(/^["']|["']$/g, ''))); } catch { /* not a URL */ }
    }
  }
  return found;
}

export async function createTestDatabase() {
  if (configuredEndpoints().has(endpointOf(TEST_DATABASE_URL))) {
    throw new Error('ATTENDANCE_TEST_DATABASE_URL points at the database this backend is configured with. Refusing to run.');
  }

  pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 6 });

  const { rows } = await pool.query(
    `SELECT to_regclass('public.users') AS users, to_regclass('public.attendance_sessions') AS attendance`,
  );
  if (rows[0].users || rows[0].attendance) {
    await pool.end();
    throw new Error('The test database is not empty (public.users or attendance tables exist). Refusing to run.');
  }

  for (const file of ['001_initial_schema.sql', 'add_attendance.sql']) {
    await pool.query(readFileSync(new URL(file, databaseDir), 'utf8'));
  }

  async function withTransaction(work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async function teardown() {
    // Everything below was created by this test in a database that was empty when it started.
    await pool.query(`
      DROP TABLE IF EXISTS attendance_records, attendance_sessions, submissions, announcements, assignments,
        course_materials, enrollments, lab_sections, lecture_sections, courses, semesters, students, staff,
        user_roles, roles, audit_logs, users CASCADE;
      DROP FUNCTION IF EXISTS attendance_records_before_insert(), attendance_records_before_update(),
        attendance_sessions_before_update();
    `);
    await pool.end();
  }

  return { pool, withTransaction, teardown };
}

/** Synthetic people and sections. Returns the generated ids. */
export async function seedSynthetic(pool) {
  const insertUser = async (name, email) =>
    (await pool.query(
      `INSERT INTO users (auth_user_id, full_name, email) VALUES (gen_random_uuid(), $1, $2) RETURNING user_id`,
      [name, email],
    )).rows[0].user_id;
  const insertStaff = async (userId, number) =>
    (await pool.query(`INSERT INTO staff (user_id, employee_number) VALUES ($1, $2) RETURNING staff_id`, [userId, number])).rows[0].staff_id;
  const insertStudent = async (name, email, universityId) => {
    const userId = await insertUser(name, email);
    return {
      userId,
      studentId: (await pool.query(`INSERT INTO students (user_id, university_id) VALUES ($1, $2) RETURNING student_id`, [userId, universityId])).rows[0].student_id,
    };
  };

  const lecturerUser = await insertUser('Test Lecturer', 'lecturer@test.invalid');
  const labUser = await insertUser('Test Lab Teacher', 'lab@test.invalid');
  const otherUser = await insertUser('Other Lecturer', 'other@test.invalid');
  const lecturerStaff = await insertStaff(lecturerUser, 'E-1');
  const labStaff = await insertStaff(labUser, 'E-2');
  const otherStaff = await insertStaff(otherUser, 'E-3');

  const students = [];
  for (const [i, name] of ['Amal', 'Bassem', 'Carla', 'Dina', 'Emad'].entries()) {
    students.push(await insertStudent(`${name} Test`, `${name.toLowerCase()}@test.invalid`, `T-000${i + 1}`));
  }

  const semesterId = (await pool.query(
    `INSERT INTO semesters (name, start_date, end_date) VALUES ('Test Term', '2026-01-01', '2026-12-31') RETURNING semester_id`,
  )).rows[0].semester_id;
  const courseId = (await pool.query(
    `INSERT INTO courses (semester_id, course_code, title) VALUES ($1, 'T101', 'Test Course') RETURNING course_id`, [semesterId],
  )).rows[0].course_id;
  const lectureSection = async (staffId, name) => (await pool.query(
    `INSERT INTO lecture_sections (course_id, lecturer_staff_id, section_name) VALUES ($1, $2, $3) RETURNING lecture_section_id`, [courseId, staffId, name],
  )).rows[0].lecture_section_id;
  const labSection = async (staffId, name) => (await pool.query(
    `INSERT INTO lab_sections (course_id, lab_teacher_staff_id, section_name) VALUES ($1, $2, $3) RETURNING lab_section_id`, [courseId, staffId, name],
  )).rows[0].lab_section_id;

  const lectureA = await lectureSection(lecturerStaff, 'L1');
  const lectureB = await lectureSection(otherStaff, 'L2');
  const labA = await labSection(labStaff, 'B1');
  const labB = await labSection(otherStaff, 'B2');

  const enroll = (student, lecture, lab, status = 'active') => pool.query(
    `INSERT INTO enrollments (student_id, course_id, lecture_section_id, lab_section_id, status) VALUES ($1, $2, $3, $4, $5)`,
    [student.studentId, courseId, lecture, lab, status],
  );
  // students 0-2 are in lecture L1; 0-1 are in lab B1; student 3 dropped; student 4 is not enrolled yet
  await enroll(students[0], lectureA, labA);
  await enroll(students[1], lectureA, labA);
  await enroll(students[2], lectureA, null);
  await enroll(students[3], lectureA, labA, 'dropped');

  return { lecturerUser, labUser, otherUser, lecturerStaff, labStaff, otherStaff, students, semesterId, courseId, lectureA, lectureB, labA, labB, enroll };
}
