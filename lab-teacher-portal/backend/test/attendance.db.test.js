// Database integration tests for the staff attendance module: the REAL repository SQL, the real migration
// (database/migrations/add_attendance.sql) and the real constraints/triggers, against a throw-away database.
//
// SKIPPED unless ATTENDANCE_TEST_DATABASE_URL is set (see support/testDatabase.js for the safety rails and a
// docker one-liner). It never reads or uses the application's DATABASE_URL and refuses to run against it.
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { TEST_DATABASE_URL, createTestDatabase, seedSynthetic } from './support/testDatabase.js';

if (!TEST_DATABASE_URL) {
  test('attendance database integration tests', { skip: 'set ATTENDANCE_TEST_DATABASE_URL to an empty throw-away PostgreSQL database to run them' }, () => {});
} else {
  const teachingSource = readFileSync(new URL('../src/config/teaching.js', import.meta.url), 'utf8');
  const KIND = /kind:\s*'(lecture|lab)'/.exec(teachingSource)?.[1];
  const SECTION_COL = KIND === 'lab' ? 'lab_section_id' : 'lecture_section_id';
  const OTHER_COL = KIND === 'lab' ? 'lecture_section_id' : 'lab_section_id';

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

  const mine = KIND === 'lab'
    ? { userId: ids.labUser, staffId: ids.labStaff, sectionId: ids.labA, otherSectionId: ids.labB, roster: [0, 1] }
    : { userId: ids.lecturerUser, staffId: ids.lecturerStaff, sectionId: ids.lectureA, otherSectionId: ids.lectureB, roster: [0, 1, 2] };
  const user = { userId: mine.userId, staffId: mine.staffId };
  const rosterIds = mine.roster.map((i) => ids.students[i].studentId);
  const q = (text, params) => pool.query(text, params);
  const rejectsWithCode = (promise, code) => assert.rejects(promise, (err) => err.code === code, `expected SQLSTATE ${code}`);
  const rejectsWithStatus = (promise, status) => assert.rejects(promise, (err) => err.statusCode === status, `expected HTTP ${status}`);

  after(() => db.teardown());

  async function newFinalized(date, number, statuses) {
    const { sessionId } = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: date, sessionNumber: number });
    await service.saveRecords(user, sessionId, { records: rosterIds.map((studentId, i) => ({ studentId, status: statuses[i] })) });
    await service.finalizeSession(user, sessionId);
    return sessionId;
  }

  test('migration: RLS on, no policies, no API-role privileges, expected constraints exist', async () => {
    const rls = await q(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('attendance_sessions', 'attendance_records') ORDER BY 1`);
    assert.deepEqual(rls.rows.map((r) => r.relrowsecurity), [true, true]);
    assert.equal((await q(`SELECT 1 FROM pg_policies WHERE tablename IN ('attendance_sessions', 'attendance_records')`)).rowCount, 0);
    const grants = await q(
      `SELECT grantee FROM information_schema.role_table_grants
        WHERE table_name IN ('attendance_sessions', 'attendance_records') AND grantee IN ('anon', 'authenticated', 'PUBLIC')`,
    );
    assert.equal(grants.rowCount, 0);
    const constraints = (await q(`SELECT conname FROM pg_constraint WHERE conrelid IN ('attendance_sessions'::regclass, 'attendance_records'::regclass)`)).rows.map((r) => r.conname);
    for (const name of ['attendance_records_pkey', 'attendance_sessions_one_section_check', 'attendance_sessions_status_check', 'attendance_records_status_check']) {
      assert.ok(constraints.includes(name), `missing constraint ${name}`);
    }
  });

  test('migration is idempotent (a second run changes nothing and does not fail)', async () => {
    await q(readFileSync(new URL('../../database/migrations/add_attendance.sql', import.meta.url), 'utf8'));
  });

  test('constraints: exactly one section, valid status, no duplicate records, no records for non-enrolled students', async () => {
    await rejectsWithCode(q(`INSERT INTO attendance_sessions (lecture_section_id, lab_section_id, session_date, session_number, created_by) VALUES ($1, $2, '2026-02-01', 90, $3)`, [ids.lectureA, ids.labA, mine.staffId]), '23514');
    await rejectsWithCode(q(`INSERT INTO attendance_sessions (session_date, session_number, created_by) VALUES ('2026-02-01', 90, $1)`, [mine.staffId]), '23514');
    await rejectsWithCode(q(`INSERT INTO attendance_sessions (${SECTION_COL}, session_date, session_number, created_by, status) VALUES ($1, '2026-02-01', 90, $2, 'bogus')`, [mine.sectionId, mine.staffId]), '23514');
    await rejectsWithCode(q(`INSERT INTO attendance_sessions (${SECTION_COL}, session_date, session_number, created_by) VALUES ($1, '2026-02-01', 0, $2)`, [mine.sectionId, mine.staffId]), '23514');
    await rejectsWithCode(q(`INSERT INTO attendance_sessions (${SECTION_COL}, session_date, session_number, created_by, status) VALUES ($1, '2026-02-01', 91, $2, 'finalized')`, [mine.sectionId, mine.staffId]), '23514'); // finalized without finalized_at

    const { sessionId } = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-02-01', sessionNumber: 50 });
    await rejectsWithCode(q(`INSERT INTO attendance_records (session_id, student_id) VALUES ($1, $2)`, [sessionId, rosterIds[0]]), '23505'); // duplicate
    await rejectsWithCode(q(`INSERT INTO attendance_records (session_id, student_id) VALUES ($1, $2)`, [sessionId, ids.students[4].studentId]), '23514'); // not enrolled
    await rejectsWithCode(q(`INSERT INTO attendance_records (session_id, student_id) VALUES ($1, $2)`, [sessionId, ids.students[3].studentId]), '23514'); // dropped
    await rejectsWithCode(q(`UPDATE attendance_records SET status = 'present' WHERE session_id = $1 AND student_id = $2`, [sessionId, rosterIds[0]]), '23514'); // present without marked_by
    await rejectsWithCode(q(`UPDATE attendance_sessions SET ${SECTION_COL} = $1 WHERE session_id = $2`, [mine.otherSectionId, sessionId]), '23514'); // cannot move
    await rejectsWithCode(q(`UPDATE attendance_sessions SET created_by = $1 WHERE session_id = $2`, [ids.otherStaff, sessionId]), '23514');
    // foreign keys protect academic records
    await rejectsWithCode(q(`DELETE FROM students WHERE student_id = $1`, [rosterIds[0]]), '23503');
    await q(`UPDATE attendance_sessions SET status = 'cancelled' WHERE session_id = $1`, [sessionId]);
  });

  test('duplicate session numbers are blocked by the database too; cancelled numbers are free again', async () => {
    const first = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-02-02', sessionNumber: 60 });
    await rejectsWithStatus(service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-02-09', sessionNumber: 60 }), 409);
    await rejectsWithCode(q(`INSERT INTO attendance_sessions (${SECTION_COL}, session_date, session_number, created_by) VALUES ($1, '2026-02-09', 60, $2)`, [mine.sectionId, mine.staffId]), '23505');
    await service.cancelSession(user, first.sessionId, {});
    const again = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-02-09', sessionNumber: 60 });
    assert.ok(again.sessionId > first.sessionId);
    await service.cancelSession(user, again.sessionId, {});
  });

  test('lifecycle: roster snapshot, draft save, finalize rules, correction with audit, rollback of a bad correction', async () => {
    const created = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-03-02', sessionNumber: 1 });
    assert.equal(created.rosterSize, rosterIds.length, 'dropped / not enrolled students are not on the roster');
    const records = await q(`SELECT student_id, status FROM attendance_records WHERE session_id = $1 ORDER BY student_id`, [created.sessionId]);
    assert.deepEqual(records.rows.map((r) => r.student_id), [...rosterIds].sort((a, b) => a - b));
    assert.ok(records.rows.every((r) => r.status === 'unmarked'));

    await service.saveRecords(user, created.sessionId, { records: [{ studentId: rosterIds[0], status: 'present' }] });
    await rejectsWithStatus(service.finalizeSession(user, created.sessionId), 409); // others unmarked
    await rejectsWithStatus(service.saveRecords(user, created.sessionId, { records: [{ studentId: ids.students[4].studentId, status: 'present' }] }), 400);

    await service.saveRecords(user, created.sessionId, { records: rosterIds.map((studentId, i) => ({ studentId, status: i === 0 ? 'present' : 'absent' })) });
    const done = await service.finalizeSession(user, created.sessionId);
    assert.equal(done.session.status, 'finalized');

    const before = (await q(`SELECT student_id, status FROM attendance_records WHERE session_id = $1 ORDER BY student_id`, [created.sessionId])).rows;
    // one valid + one invalid student: the whole correction must roll back, including its audit row
    await rejectsWithStatus(service.correctSession(user, created.sessionId, {
      reason: 'half of this is wrong', changes: [{ studentId: rosterIds[1], status: 'present' }, { studentId: ids.students[4].studentId, status: 'present' }],
    }), 400);
    assert.deepEqual((await q(`SELECT student_id, status FROM attendance_records WHERE session_id = $1 ORDER BY student_id`, [created.sessionId])).rows, before);

    const fixed = await service.correctSession(user, created.sessionId, { reason: 'Medical note received', changes: [{ studentId: rosterIds[1], status: 'present' }] });
    assert.equal(fixed.records.find((r) => r.studentId === rosterIds[1]).status, 'present');
    assert.equal(fixed.corrections.length, 1);
    const audit = await q(`SELECT user_id, details FROM audit_logs WHERE event_type = 'attendance_corrected' AND entity_id = $1`, [String(created.sessionId)]);
    assert.equal(audit.rowCount, 1);
    assert.equal(audit.rows[0].user_id, user.userId);
    assert.equal(audit.rows[0].details.reason, 'Medical note received');
    assert.deepEqual(audit.rows[0].details.changes, [{ studentId: rosterIds[1], from: 'absent', to: 'present' }]);
    const events = (await q(`SELECT event_type FROM audit_logs WHERE entity_id = $1 ORDER BY log_id`, [String(created.sessionId)])).rows.map((r) => r.event_type);
    assert.deepEqual(events, ['attendance_session_created', 'attendance_session_finalized', 'attendance_corrected']);
  });

  test('two simultaneous finalize requests: exactly one wins (row lock)', async () => {
    const { sessionId } = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-03-09', sessionNumber: 2 });
    await service.saveRecords(user, sessionId, { records: rosterIds.map((studentId) => ({ studentId, status: 'present' })) });
    const results = await Promise.allSettled([service.finalizeSession(user, sessionId), service.finalizeSession(user, sessionId)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find((r) => r.status === 'rejected').reason.statusCode, 409);
    assert.equal((await q(`SELECT count(*)::int AS n FROM audit_logs WHERE event_type = 'attendance_session_finalized' AND entity_id = $1`, [String(sessionId)])).rows[0].n, 1);
  });

  test('statistics SQL: only finalized, non-future sessions count; N/A without data; combined counts', async () => {
    // fresh section view: sessions 1 and 2 above are finalized (past). Add every other kind of session.
    const draft = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: '2026-03-16', sessionNumber: 3 });
    await service.saveRecords(user, draft.sessionId, { records: rosterIds.map((studentId) => ({ studentId, status: 'absent' })) });
    const cancelled = await newFinalized('2026-03-23', 4, rosterIds.map(() => 'absent'));
    await service.cancelSession(user, cancelled, {});
    const future = await service.createSession(user, { sectionId: mine.sectionId, sessionDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), sessionNumber: 5 });
    await q(`UPDATE attendance_records SET status = 'absent', marked_by = $2, marked_at = now() WHERE session_id = $1`, [future.sessionId, mine.staffId]);
    await q(`UPDATE attendance_sessions SET status = 'finalized', finalized_at = now() WHERE session_id = $1`, [future.sessionId]); // a future-dated finalized session (bad data)

    const summary = await service.getSectionSummary(user, mine.sectionId);
    assert.equal(summary.countedSessions, 2, 'draft, cancelled and future sessions are excluded');
    const stat = (i) => summary.students.find((s) => s.studentId === ids.students[i].studentId);
    const triple = (row) => [row.eligibleSessions, row.attendedSessions, row.attendancePercent];
    // counted sessions: the lifecycle session (student 0 present, student 1 absent -> corrected to present,
    // student 2 absent) and the "simultaneous finalize" session (everyone present)
    assert.deepEqual(triple(stat(0)), [2, 2, 100]);
    assert.deepEqual(triple(stat(1)), [2, 2, 100]);
    if (KIND === 'lecture') assert.deepEqual(triple(stat(2)), [2, 1, 50]);
  });

  test('roster integrity: a student enrolled later is not eligible for earlier sessions and is not counted absent', async () => {
    const late = ids.students[4];
    await ids.enroll(late, ids.lectureA, KIND === 'lab' ? mine.sectionId : null);
    const summary = await service.getSectionSummary(user, mine.sectionId);
    const row = summary.students.find((s) => s.studentId === late.studentId);
    assert.ok(row, 'the new student is listed');
    assert.deepEqual([row.eligibleSessions, row.absentSessions, row.attendancePercent, row.belowMinimum], [0, 0, null, false]);
    const sessions = await q(`SELECT session_id FROM attendance_sessions WHERE ${SECTION_COL} = $1 AND status = 'finalized'`, [mine.sectionId]);
    for (const { session_id: sessionId } of sessions.rows) {
      assert.equal((await q(`SELECT 1 FROM attendance_records WHERE session_id = $1 AND student_id = $2`, [sessionId, late.studentId])).rowCount, 0);
    }
  });

  test('authorization in SQL: other staff and sessions of the other kind are "not found"', async () => {
    const intruder = { userId: ids.otherUser, staffId: ids.otherStaff };
    const own = (await q(`SELECT session_id FROM attendance_sessions WHERE ${SECTION_COL} = $1 LIMIT 1`, [mine.sectionId])).rows[0].session_id;
    await rejectsWithStatus(service.getSession(intruder, own), 404);
    await rejectsWithStatus(service.finalizeSession(intruder, own), 404);
    await rejectsWithStatus(service.getSectionSummary(intruder, mine.sectionId), 403);

    // a session of the OTHER kind (lab session in the lecturer portal, lecture session in the lab portal)
    const otherSection = KIND === 'lab' ? ids.lectureA : ids.labA;
    const foreign = await q(
      `INSERT INTO attendance_sessions (${OTHER_COL}, session_date, session_number, created_by) VALUES ($1, '2026-04-01', 1, $2) RETURNING session_id`,
      [otherSection, KIND === 'lab' ? ids.lecturerStaff : ids.labStaff],
    );
    await rejectsWithStatus(service.getSession(user, foreign.rows[0].session_id), 404);
    await rejectsWithStatus(service.saveRecords(user, foreign.rows[0].session_id, { records: [{ studentId: rosterIds[0], status: 'present' }] }), 404);
    const listed = await service.listSessions(user, mine.sectionId);
    assert.ok(listed.every((s) => s.sectionId === mine.sectionId), 'lecture and lab attendance never mix');
  });

}
