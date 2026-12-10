// Functional + security regression tests for the staff attendance API (lecturer and lab teacher portals share
// this file; the portal under test is decided by ../src/config/teaching.js).
// Everything here is synthetic and in memory: no database, no network, nothing touches production.
import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import express from 'express';
import { SignJWT } from 'jose';
import * as fake from './support/fakeAttendanceRepository.js';

const secret = new TextEncoder().encode('test-only-signing-secret-at-least-32-bytes');
const issuer = 'https://campuscore.example/auth/v1';

mock.module('../src/config/env.js', { namedExports: { env: {
  nodeEnv: 'test', isProduction: false, supabaseUrl: 'https://campuscore.example',
  supabaseJwtSecret: new TextDecoder().decode(secret), clientUrl: '',
} } });

// Which portal are we? Read the portal's own teaching config (as text, so nothing is imported before the mocks exist).
const teachingSource = readFileSync(new URL('../src/config/teaching.js', import.meta.url), 'utf8');
const KIND = /kind:\s*'(lecture|lab)'/.exec(teachingSource)?.[1];
assert.ok(KIND, 'could not determine the portal kind from src/config/teaching.js');
const ROLE = KIND === 'lab' ? 'lab_teacher' : 'lecturer';
const SECTION_COL = KIND === 'lab' ? 'lab_section_id' : 'lecture_section_id';
const STAFF_COL = KIND === 'lab' ? 'lab_teacher_staff_id' : 'lecturer_staff_id';

const accounts = new Map([
  ['staff-a', { user_id: 1, full_name: 'Staff A', email: 'a@example.com', is_active: true, roles: [ROLE], staff_id: fake.STAFF_A }],
  ['staff-b', { user_id: 2, full_name: 'Staff B', email: 'b@example.com', is_active: true, roles: [ROLE], staff_id: fake.STAFF_B }],
  ['student', { user_id: 3, full_name: 'A Student', email: 's@example.com', is_active: true, roles: ['student'], student_id: 1 }],
  ['other-staff', { user_id: 4, full_name: 'Other Role', email: 'o@example.com', is_active: true, roles: [ROLE === 'lab_teacher' ? 'lecturer' : 'lab_teacher'], staff_id: 300 }],
  ['inactive', { user_id: 5, full_name: 'Inactive', email: 'i@example.com', is_active: false, roles: [ROLE], staff_id: fake.STAFF_A }],
]);
const staffOf = { [fake.SECTION_A]: fake.STAFF_A, [fake.SECTION_B]: fake.STAFF_B };

mock.module('../src/config/db.js', { defaultExport: {}, namedExports: {
  async query(sql, params = []) {
    if (sql.includes('WHERE u.auth_user_id = $1')) {
      const account = accounts.get(params[0]);
      return { rows: account ? [{ ...account }] : [] };
    }
    if (/WHERE (ls\.lecture_section_id|lab\.lab_section_id) = \$1/.test(sql)) {
      const sectionId = params[0];
      if (!staffOf[sectionId]) return { rows: [] };
      return { rows: [{
        [SECTION_COL]: sectionId, section_name: `Section ${sectionId}`, [STAFF_COL]: staffOf[sectionId],
        course_id: 1, course_code: 'CS101', title: 'Intro', description: null, is_archived: false,
        semester_id: 1, semester_name: 'Fall', start_date: '2026-09-01', end_date: '2027-01-31',
      }] };
    }
    if (/INSERT INTO audit_logs/.test(sql)) return { rows: [] };
    throw new Error(`Unexpected query in attendance tests: ${sql.slice(0, 80)}`);
  },
  async withTransaction() { throw new Error('The attendance service must go through its repository.'); },
  async testConnection() { return 'test'; },
} });
mock.module('../src/modules/auth/session.service.js', { namedExports: { async checkSessionActivity() {} } });

const repositoryExports = [
  'findSectionsByStaff', 'findCurrentRoster', 'findNextSessionNumber', 'findSessionsBySection', 'findSessionById',
  'findSessionRecords', 'findCorrections', 'findStudentStats', 'countCountedSessions', 'findStudentInSection',
  'findStudentHistory', 'inTransaction',
];
mock.module('../src/modules/attendance/attendance.repository.js', {
  namedExports: Object.fromEntries(repositoryExports.map((name) => [name, fake[name]])),
});

const { default: attendanceRoutes } = await import('../src/modules/attendance/attendance.routes.js');
const { errorHandler, notFound } = await import('../src/middleware/error.middleware.js');
const { todayIso } = await import('../src/config/attendance.js');

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use('/api/attendance', attendanceRoutes);
app.use('/api', notFound);
app.use(errorHandler);

let server;
let baseUrl;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => fake.resetState(KIND));

async function tokenFor(sub, claims = {}, signingSecret = secret) {
  return new SignJWT({
    sub, session_id: `session-${sub}`, iss: issuer, aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 300, ...claims,
  }).setProtectedHeader({ alg: 'HS256' }).sign(signingSecret);
}

async function call(path, who, { method = 'GET', body } = {}) {
  const headers = {};
  if (who) headers.Authorization = `Bearer ${await tokenFor(who)}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}/api/attendance${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const PAST = '2026-01-05';
const create = (body, who = 'staff-a') => call('/sessions', who, { method: 'POST', body: { sectionId: fake.SECTION_A, ...body } });
const mark = (id, records, who = 'staff-a') => call(`/sessions/${id}/records`, who, { method: 'PUT', body: { records } });
const markAll = (id, status) => mark(id, [1, 2, 3].map((studentId) => ({ studentId, status })));
const finalize = (id, who = 'staff-a') => call(`/sessions/${id}/finalize`, who, { method: 'POST' });

async function finalizedSession(date, number, statuses) {
  const made = await create({ sessionDate: date, sessionNumber: number });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.session.sessionId;
  const saved = await mark(id, Object.entries(statuses).map(([studentId, status]) => ({ studentId: Number(studentId), status })));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const done = await finalize(id);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return id;
}

// ================================================================== authentication / authorization

test('every attendance endpoint requires a valid session token', async () => {
  const endpoints = [
    ['GET', '/sections'], ['GET', `/sections/${fake.SECTION_A}/students`], ['GET', `/sections/${fake.SECTION_A}/summary`],
    ['POST', '/sessions'], ['GET', `/sessions?sectionId=${fake.SECTION_A}`], ['GET', '/sessions/1'],
    ['PUT', '/sessions/1/records'], ['POST', '/sessions/1/finalize'], ['POST', '/sessions/1/corrections'], ['POST', '/sessions/1/cancel'],
  ];
  for (const [method, path] of endpoints) {
    assert.equal((await call(path, null, { method })).status, 401, `${method} ${path} without a token`);
  }
  const bad = await tokenFor('staff-a', {}, new TextEncoder().encode('another-secret-at-least-32-bytes-long'));
  const response = await fetch(`${baseUrl}/api/attendance/sections`, { headers: { Authorization: `Bearer ${bad}` } });
  assert.equal(response.status, 401);
  const expired = await tokenFor('staff-a', { exp: 1 });
  assert.equal((await fetch(`${baseUrl}/api/attendance/sections`, { headers: { Authorization: `Bearer ${expired}` } })).status, 401);
});

test('students, other staff roles and deactivated accounts are refused', async () => {
  for (const who of ['student', 'other-staff', 'inactive']) {
    assert.equal((await call('/sections', who)).status, 403, `${who} listing sections`);
    assert.equal((await call('/sessions', who, { method: 'POST', body: { sectionId: fake.SECTION_A, sessionDate: PAST } })).status, 403, `${who} creating`);
  }
  assert.equal(fake.state.sessions.size, 0);
});

test('a staff member only sees and manages their own sections', async () => {
  const mine = await call('/sections', 'staff-a');
  assert.deepEqual(mine.body.sections.map((s) => s.sectionId), [fake.SECTION_A]);
  assert.equal(mine.body.sections[0].kind, KIND);

  assert.equal((await call(`/sections/${fake.SECTION_B}/students`, 'staff-a')).status, 403);
  assert.equal((await call(`/sections/${fake.SECTION_B}/summary`, 'staff-a')).status, 403);
  assert.equal((await call(`/sessions?sectionId=${fake.SECTION_B}`, 'staff-a')).status, 403);
  assert.equal((await create({ sectionId: fake.SECTION_B, sessionDate: PAST })).status, 403);
  assert.equal((await call('/sections/999/students', 'staff-a')).status, 404);
  assert.equal(fake.state.sessions.size, 0);
});

test('another staff member cannot read or change a session (404, no existence leak)', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  assert.equal((await call(`/sessions/${id}`, 'staff-b')).status, 404);
  assert.equal((await mark(id, [{ studentId: 1, status: 'present' }], 'staff-b')).status, 404);
  assert.equal((await finalize(id, 'staff-b')).status, 404);
  assert.equal((await call(`/sessions/${id}/corrections`, 'staff-b', { method: 'POST', body: { reason: 'sneaky change', changes: [{ studentId: 1, status: 'present' }] } })).status, 404);
  assert.equal((await call(`/sessions/${id}/cancel`, 'staff-b', { method: 'POST' })).status, 404);
  assert.equal(fake.state.sessions.get(id).status, 'draft');
  assert.equal((await call('/sessions/99999', 'staff-a')).status, 404);
});

// ================================================================== roster and session creation

test('the roster lists currently enrolled students without e-mail addresses or other personal data', async () => {
  const { status, body } = await call(`/sections/${fake.SECTION_A}/students`, 'staff-a');
  assert.equal(status, 200);
  assert.deepEqual(body.students.map((s) => s.fullName), ['Amal Hassan', 'Bassem Saad', 'Carla Nabil']); // dropped student 4 excluded
  assert.deepEqual(Object.keys(body.students[0]).sort(), ['fullName', 'studentId', 'universityId']);
  assert.equal(body.nextSessionNumber, 1);
});

test('creating a session snapshots the roster, starts as a draft and writes an audit record', async () => {
  const { status, body } = await create({ sessionDate: PAST, sessionNumber: 1 });
  assert.equal(status, 201);
  assert.equal(body.session.status, 'draft');
  assert.equal(body.session.rosterSize, 3);
  assert.equal(body.session.unmarkedCount, 3);
  assert.equal(body.session.countsTowardStatistics, false);

  const detail = await call(`/sessions/${body.session.sessionId}`, 'staff-a');
  assert.deepEqual(detail.body.records.map((r) => [r.studentId, r.status]), [[1, 'unmarked'], [2, 'unmarked'], [3, 'unmarked']]);
  assert.equal(fake.state.audit.at(-1).event_type, 'attendance_session_created');
  assert.equal(fake.state.audit.at(-1).details.rosterSize, 3);
});

test('the session number defaults to the next free number', async () => {
  const first = await create({ sessionDate: PAST });
  const second = await create({ sessionDate: '2026-01-12' });
  assert.equal(first.body.session.sessionNumber, 1);
  assert.equal(second.body.session.sessionNumber, 2);
});

test('duplicate session numbers in one section are refused, but a cancelled number can be reused', async () => {
  const first = await create({ sessionDate: PAST, sessionNumber: 1 });
  assert.equal(first.status, 201);
  assert.equal((await create({ sessionDate: '2026-01-12', sessionNumber: 1 })).status, 409);
  assert.equal(fake.state.sessions.size, 1);

  assert.equal((await call(`/sessions/${first.body.session.sessionId}/cancel`, 'staff-a', { method: 'POST', body: {} })).status, 200);
  assert.equal((await create({ sessionDate: '2026-01-12', sessionNumber: 1 })).status, 201);
});

test('session creation validates its input', async () => {
  const bad = [
    {}, { sessionDate: 'not-a-date' }, { sessionDate: '2026-02-30' }, { sessionDate: '1999-12-31' },
    { sessionDate: '2999-01-01' }, { sessionDate: PAST, sessionNumber: 0 }, { sessionDate: PAST, sessionNumber: 201 },
    { sessionDate: PAST, sessionNumber: 1.5 }, { sessionDate: PAST, sessionNumber: 'x' }, { sessionDate: 20260105 },
  ];
  for (const body of bad) {
    assert.equal((await create(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await create({ sectionId: 'abc', sessionDate: PAST })).status, 400);
  assert.equal((await call('/sessions', 'staff-a', { method: 'POST', body: 'not json' })).status, 400);
  assert.equal(fake.state.sessions.size, 0);
});

test('a section without enrolled students cannot get a session, and nothing is left behind', async () => {
  fake.state.enrollments = [];
  const result = await create({ sessionDate: PAST, sessionNumber: 1 });
  assert.equal(result.status, 409);
  assert.equal(fake.state.sessions.size, 0);
  assert.equal(fake.state.records.size, 0);
  assert.equal(fake.state.audit.length, 0);
});

// ================================================================== marking and drafts

test('students can be marked present or absent and the draft is saved (and stays editable)', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  const saved = await mark(id, [{ studentId: 1, status: 'present' }, { studentId: 2, status: 'absent' }]);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.session.status, 'draft');
  assert.equal(saved.body.session.presentCount, 1);
  assert.equal(saved.body.session.absentCount, 1);
  assert.equal(saved.body.session.unmarkedCount, 1);
  assert.equal(saved.body.session.presentPercent, 33.3);
  assert.equal(saved.body.session.absentPercent, 33.3);

  // "mark everyone present" is just a full list of present
  const all = await markAll(id, 'present');
  assert.equal(all.body.session.presentCount, 3);
  assert.equal(all.body.session.presentPercent, 100);
  // and a draft may be changed again, including back to unmarked
  const undo = await mark(id, [{ studentId: 3, status: 'unmarked' }]);
  assert.equal(undo.body.session.unmarkedCount, 1);
});

test('marking rejects bad input and students that are not on the session roster', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  const before = JSON.stringify([...fake.state.records.values()]);
  const bad = [
    undefined, [], 'x', [{ studentId: 1, status: 'late' }], [{ studentId: 1 }], [{ status: 'present' }],
    [{ studentId: 'one', status: 'present' }], [{ studentId: 1, status: 'present' }, { studentId: 1, status: 'absent' }],
    [{ studentId: 5, status: 'present' }],           // enrolled later / not on the snapshot
    [{ studentId: 4, status: 'present' }],           // dropped before the session was created
    [{ studentId: 1, status: 'present' }, { studentId: 99, status: 'present' }], // one good + one bad: all or nothing
    new Array(1001).fill({ studentId: 1, status: 'present' }),
  ];
  for (const records of bad) {
    assert.equal((await mark(id, records)).status, 400, JSON.stringify(records)?.slice(0, 80));
  }
  assert.equal(JSON.stringify([...fake.state.records.values()]), before, 'a rejected request must change nothing');
});

// ================================================================== finalization

test('a session cannot be finalized while students are unmarked', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  await mark(id, [{ studentId: 1, status: 'present' }]);
  const result = await finalize(id);
  assert.equal(result.status, 409);
  assert.match(result.body.message, /2 students are still unmarked/);
  assert.equal(fake.state.sessions.get(id).status, 'draft');
  assert.equal(fake.state.audit.filter((a) => a.event_type === 'attendance_session_finalized').length, 0);
});

test('finalizing locks the draft, audits it, and a second finalize is refused', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  await markAll(id, 'present');
  const done = await finalize(id);
  assert.equal(done.status, 200);
  assert.equal(done.body.session.status, 'finalized');
  assert.equal(done.body.session.countsTowardStatistics, true);
  assert.ok(done.body.session.finalizedAt);
  assert.deepEqual(fake.state.audit.at(-1).details.present, 3);

  assert.equal((await finalize(id)).status, 409);
  assert.equal((await markAll(id, 'absent')).status, 409, 'a finalized session is no longer a draft');
});

test('a session dated in the future cannot be finalized and never counts', async () => {
  const future = fake.today(3);
  const id = (await create({ sessionDate: future, sessionNumber: 1 })).body.session.sessionId;
  await markAll(id, 'present');
  const result = await finalize(id);
  assert.equal(result.status, 409);
  assert.match(result.body.message, /future/);
  assert.equal(fake.state.sessions.get(id).status, 'draft');
});

// ================================================================== corrections

test('corrections need a finalized session, a reason, and a real change', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  const correct = (body) => call(`/sessions/${id}/corrections`, 'staff-a', { method: 'POST', body });

  assert.equal((await correct({ reason: 'was late to enter', changes: [{ studentId: 1, status: 'present' }] })).status, 409, 'draft cannot be corrected');
  await markAll(id, 'present');
  await finalize(id);

  assert.equal((await correct({ changes: [{ studentId: 1, status: 'absent' }] })).status, 400, 'reason is mandatory');
  assert.equal((await correct({ reason: 'abc', changes: [{ studentId: 1, status: 'absent' }] })).status, 400, 'reason too short');
  assert.equal((await correct({ reason: 'x'.repeat(501), changes: [{ studentId: 1, status: 'absent' }] })).status, 400);
  assert.equal((await correct({ reason: 'valid reason', changes: [{ studentId: 1, status: 'unmarked' }] })).status, 400, 'a finalized record cannot become unmarked');
  assert.equal((await correct({ reason: 'valid reason', changes: [] })).status, 400);
  assert.equal((await correct({ reason: 'valid reason', changes: [{ studentId: 1, status: 'present' }] })).status, 400, 'no-op');
  assert.equal((await correct({ reason: 'valid reason', changes: [{ studentId: 5, status: 'absent' }] })).status, 400, 'not on roster');
  assert.equal(fake.state.audit.filter((a) => a.event_type === 'attendance_corrected').length, 0);
});

test('a correction changes the record, updates the statistics and leaves an audit trail', async () => {
  const id = await finalizedSession(PAST, 1, { 1: 'present', 2: 'present', 3: 'absent' });
  await finalizedSession('2026-01-12', 2, { 1: 'present', 2: 'absent', 3: 'absent' });

  const before = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.equal(before.students.find((s) => s.studentId === 3).attendancePercent, 0);

  const fixed = await call(`/sessions/${id}/corrections`, 'staff-a', {
    method: 'POST', body: { reason: 'Student showed a signed note', changes: [{ studentId: 3, status: 'present' }] },
  });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.records.find((r) => r.studentId === 3).status, 'present');
  assert.equal(fixed.body.session.status, 'finalized');
  assert.equal(fixed.body.corrections.length, 1);
  assert.deepEqual(fixed.body.corrections[0].changes, [{ studentId: 3, fullName: 'Carla Nabil', from: 'absent', to: 'present' }]);
  assert.equal(fixed.body.corrections[0].reason, 'Student showed a signed note');

  const audit = fake.state.audit.at(-1);
  assert.equal(audit.event_type, 'attendance_corrected');
  assert.equal(audit.user_id, 1);
  assert.equal(audit.details.reason, 'Student showed a signed note');

  const after = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.equal(after.students.find((s) => s.studentId === 3).attendancePercent, 50);
  assert.equal(after.students.find((s) => s.studentId === 3).attendedSessions, 1);
});

// ================================================================== cancellation

test('cancelling removes a session from the statistics and freezes it', async () => {
  const keep = await finalizedSession(PAST, 1, { 1: 'present', 2: 'present', 3: 'present' });
  const drop = await finalizedSession('2026-01-12', 2, { 1: 'absent', 2: 'absent', 3: 'absent' });
  const before = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.equal(before.countedSessions, 2);
  assert.equal(before.overall.attendancePercent, 50);

  const cancelled = await call(`/sessions/${drop}/cancel`, 'staff-a', { method: 'POST', body: { reason: 'Class did not take place' } });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.session.status, 'cancelled');
  assert.equal(fake.state.audit.at(-1).event_type, 'attendance_session_cancelled');
  assert.equal(fake.state.audit.at(-1).details.previousStatus, 'finalized');

  const after = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.equal(after.countedSessions, 1);
  assert.equal(after.overall.attendancePercent, 100);

  assert.equal((await call(`/sessions/${drop}/cancel`, 'staff-a', { method: 'POST' })).status, 409);
  assert.equal((await markAll(drop, 'present')).status, 409);
  assert.equal((await finalize(drop)).status, 409);
  assert.equal((await call(`/sessions/${drop}/corrections`, 'staff-a', { method: 'POST', body: { reason: 'too late now', changes: [{ studentId: 1, status: 'present' }] } })).status, 409);
  assert.ok(keep);
});

test('a draft can be cancelled too', async () => {
  const id = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  const result = await call(`/sessions/${id}/cancel`, 'staff-a', { method: 'POST' });
  assert.equal(result.status, 200);
  assert.equal(fake.state.audit.at(-1).details.previousStatus, 'draft');
});

// ================================================================== statistics

test('percentages count only finalized, non-future sessions; drafts, cancelled and future ones are ignored', async () => {
  await finalizedSession('2026-01-05', 1, { 1: 'present', 2: 'present', 3: 'absent' });
  await finalizedSession('2026-01-12', 2, { 1: 'present', 2: 'absent', 3: 'absent' });
  await finalizedSession('2026-01-19', 3, { 1: 'present', 2: 'present', 3: 'absent' });

  const draft = (await create({ sessionDate: '2026-01-26', sessionNumber: 4 })).body.session.sessionId;
  await markAll(draft, 'absent');
  const cancelled = await finalizedSession('2026-02-02', 5, { 1: 'absent', 2: 'absent', 3: 'absent' });
  await call(`/sessions/${cancelled}/cancel`, 'staff-a', { method: 'POST' });
  // a finalized session dated in the future (only possible through direct data edits) must not count either
  fake.seedSession({ date: fake.today(5), number: 6, status: 'finalized', marks: { 1: 'absent', 2: 'absent', 3: 'absent' } });

  const summary = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.equal(summary.countedSessions, 3);
  assert.equal(summary.minPercent, 75);
  const byId = Object.fromEntries(summary.students.map((s) => [s.studentId, s]));
  assert.deepEqual(
    [byId[1].eligibleSessions, byId[1].attendedSessions, byId[1].absentSessions, byId[1].attendancePercent, byId[1].absencePercent],
    [3, 3, 0, 100, 0],
  );
  assert.deepEqual([byId[2].attendedSessions, byId[2].absentSessions, byId[2].attendancePercent, byId[2].absencePercent], [2, 1, 66.7, 33.3]);
  assert.deepEqual([byId[3].attendedSessions, byId[3].absentSessions, byId[3].attendancePercent], [0, 3, 0]);

  assert.equal(byId[1].belowMinimum, false);
  assert.equal(byId[2].belowMinimum, true);
  assert.equal(byId[3].belowMinimum, true);
  assert.equal(summary.belowMinimumCount, 2);
  assert.equal(summary.overall.attendancePercent, 55.6); // 5 present of 9 records
});

test('a section with no finalized sessions reports N/A (null), not 0%, and nobody is flagged', async () => {
  const draft = (await create({ sessionDate: PAST, sessionNumber: 1 })).body.session.sessionId;
  await markAll(draft, 'present');
  const summary = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.equal(summary.countedSessions, 0);
  assert.equal(summary.overall.attendancePercent, null);
  for (const student of summary.students) {
    assert.equal(student.attendancePercent, null);
    assert.equal(student.absencePercent, null);
    assert.equal(student.belowMinimum, false);
  }
  assert.equal(summary.belowMinimumCount, 0);
});

test('roster integrity: a student who joins later is not eligible for earlier sessions and is never counted absent', async () => {
  const id = await finalizedSession(PAST, 1, { 1: 'present', 2: 'present', 3: 'present' });
  fake.state.enrollments.push({ student_id: 5, section_id: fake.SECTION_A, status: 'active' }); // enrols after the session

  const detail = await call(`/sessions/${id}`, 'staff-a');
  assert.deepEqual(detail.body.records.map((r) => r.studentId).sort(), [1, 2, 3], 'the snapshot must not grow');

  const summary = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  const late = summary.students.find((s) => s.studentId === 5);
  assert.equal(late.eligibleSessions, 0);
  assert.equal(late.absentSessions, 0);
  assert.equal(late.attendancePercent, null);
  assert.equal(late.belowMinimum, false);

  // they can neither be marked in the old session ...
  assert.equal((await call(`/sessions/${id}/corrections`, 'staff-a', { method: 'POST', body: { reason: 'should not work', changes: [{ studentId: 5, status: 'absent' }] } })).status, 400);
  // ... but a NEW session includes them
  const next = await create({ sessionDate: '2026-01-12', sessionNumber: 2 });
  assert.equal(next.body.session.rosterSize, 4);
});

test('a student who drops after a session keeps their record on that session but leaves the current statistics', async () => {
  const id = await finalizedSession(PAST, 1, { 1: 'present', 2: 'absent', 3: 'present' });
  fake.state.enrollments.find((e) => e.student_id === 2 && e.section_id === fake.SECTION_A).status = 'dropped';
  const detail = await call(`/sessions/${id}`, 'staff-a');
  assert.equal(detail.body.records.find((r) => r.studentId === 2).stillEnrolled, false);
  const summary = (await call(`/sections/${fake.SECTION_A}/summary`, 'staff-a')).body;
  assert.deepEqual(summary.students.map((s) => s.studentId), [1, 3]);
});

test('per-student detail lists that student only, with their own statistics', async () => {
  await finalizedSession(PAST, 1, { 1: 'present', 2: 'absent', 3: 'present' });
  await finalizedSession('2026-01-12', 2, { 1: 'absent', 2: 'absent', 3: 'present' });
  const draft = (await create({ sessionDate: '2026-01-19', sessionNumber: 3 })).body.session.sessionId;
  await markAll(draft, 'present');

  const detail = await call(`/sections/${fake.SECTION_A}/students/1`, 'staff-a');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.student.fullName, 'Amal Hassan');
  assert.equal(detail.body.attendancePercent, 50);
  assert.equal(detail.body.belowMinimum, true);
  assert.equal(detail.body.sessions.length, 3);
  assert.deepEqual(detail.body.sessions.map((s) => s.countsTowardStatistics), [false, true, true]);

  assert.equal((await call(`/sections/${fake.SECTION_A}/students/5`, 'staff-a')).status, 404, 'not in this section');
  assert.equal((await call(`/sections/${fake.SECTION_B}/students/1`, 'staff-a')).status, 403, 'section is not theirs');
  assert.equal((await call(`/sections/${fake.SECTION_A}/students/abc`, 'staff-a')).status, 400);
});

test('the session list reports present and absent percentages per session', async () => {
  const id = await finalizedSession(PAST, 1, { 1: 'present', 2: 'present', 3: 'absent' });
  const { body } = await call(`/sessions?sectionId=${fake.SECTION_A}`, 'staff-a');
  const session = body.sessions.find((s) => s.sessionId === id);
  assert.equal(session.presentPercent, 66.7);
  assert.equal(session.absentPercent, 33.3);
  assert.equal((await call('/sessions', 'staff-a')).status, 400, 'sectionId is required');
});

test('unknown routes and malformed ids are handled cleanly', async () => {
  assert.equal((await call('/sessions/abc', 'staff-a')).status, 400);
  assert.equal((await call('/sessions/0', 'staff-a')).status, 400);
  assert.equal((await call('/sessions/99999999999', 'staff-a')).status, 400);
  assert.equal((await call('/sessions/1', 'staff-a', { method: 'DELETE' })).status, 404, 'attendance sessions cannot be deleted through the API');
});

test('"today" follows the configured time zone', () => {
  assert.equal(todayIso(new Date('2026-03-10T23:30:00Z'), 'UTC'), '2026-03-10');
  assert.equal(todayIso(new Date('2026-03-10T23:30:00Z'), 'Africa/Cairo'), '2026-03-11');
});
