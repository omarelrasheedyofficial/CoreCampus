// Functional + security regression tests for the student attendance API. Synthetic, in-memory data only:
// no database, no network, nothing touches production.
import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { SignJWT } from 'jose';

const secret = new TextEncoder().encode('test-only-signing-secret-at-least-32-bytes');
const issuer = 'https://campuscore.example/auth/v1';

mock.module('../src/config/env.js', { namedExports: { env: {
  nodeEnv: 'test', isProduction: false, supabaseUrl: 'https://campuscore.example',
  supabaseJwtSecret: new TextDecoder().decode(secret), clientUrl: '',
} } });

const accounts = new Map([
  ['student-1', { user_id: 1, full_name: 'Student One', email: 's1@example.com', is_active: true, roles: ['student'], student_id: 11 }],
  ['student-2', { user_id: 2, full_name: 'Student Two', email: 's2@example.com', is_active: true, roles: ['student'], student_id: 12 }],
  ['student-new', { user_id: 3, full_name: 'No Courses', email: 's3@example.com', is_active: true, roles: ['student'], student_id: 13 }],
  ['no-profile', { user_id: 4, full_name: 'No Profile', email: 's4@example.com', is_active: true, roles: ['student'] }],
  ['lecturer', { user_id: 5, full_name: 'Lecturer', email: 'l@example.com', is_active: true, roles: ['lecturer'], staff_id: 100 }],
  ['admin', { user_id: 6, full_name: 'Admin', email: 'a@example.com', is_active: true, roles: ['admin'] }],
]);

mock.module('../src/config/db.js', { defaultExport: {}, namedExports: {
  async query(sql, params = []) {
    if (sql.includes('WHERE u.auth_user_id = $1')) {
      const account = accounts.get(params[0]);
      return { rows: account ? [{ ...account }] : [] };
    }
    if (/INSERT INTO audit_logs/.test(sql)) return { rows: [] };
    throw new Error(`Unexpected query in attendance tests: ${sql.slice(0, 80)}`);
  },
  async withTransaction() { throw new Error('Students never write attendance.'); },
  async testConnection() { return 'test'; },
} });
mock.module('../src/modules/auth/session.service.js', { namedExports: { async checkSessionActivity() {} } });

// ---- synthetic data, keyed by student id (the service must only ever ask for the signed-in student's id)
const calls = [];
const row = (course, extras) => ({
  enrollment_id: course, lab_section_id: null, course_id: course, course_code: `CS${course}`, title: `Course ${course}`,
  description: null, semester_name: 'Fall', start_date: '2026-09-01', end_date: '2027-01-31',
  lecture_section_name: 'L1', lab_section_name: null,
  lecture_present: 0, lecture_absent: 0, lab_present: 0, lab_absent: 0, ...extras,
});
const DATA = {
  11: {
    courses: [
      // lecture 9/10 (90%), lab 1/2 (50%) -> combined 10/12 = 83.3% (the average of the two would be 70%)
      row(1, { lab_section_id: 5, lab_section_name: 'B1', lecture_present: 9, lecture_absent: 1, lab_present: 1, lab_absent: 1 }),
      // lecture only, 2/4 = 50% -> below the 75% requirement
      row(2, { lecture_present: 2, lecture_absent: 2 }),
      // enrolled but nothing finalized yet -> N/A, not 0%, no warning
      row(3, {}),
    ],
    history: {
      1: [
        { session_id: 30, session_date: '2026-03-02', session_number: 2, status: 'present', session_type: 'lab' },
        { session_id: 20, session_date: '2026-03-01', session_number: 2, status: 'absent', session_type: 'lecture' },
      ],
      2: [{ session_id: 40, session_date: '2026-03-03', session_number: 1, status: 'present', session_type: 'lecture' }],
      3: [],
    },
  },
  12: { courses: [row(9, { lecture_present: 1, lecture_absent: 0 })], history: { 9: [{ session_id: 90, session_date: '2026-03-05', session_number: 1, status: 'present', session_type: 'lecture' }] } },
  13: { courses: [], history: {} },
};

mock.module('../src/modules/attendance/attendance.repository.js', { namedExports: {
  async findCourseStats(studentId, today, courseId = null) {
    calls.push({ fn: 'findCourseStats', studentId, courseId });
    const courses = DATA[studentId]?.courses ?? [];
    return courseId === null ? courses : courses.filter((c) => c.course_id === courseId);
  },
  async findCourseHistory(studentId, courseId) {
    calls.push({ fn: 'findCourseHistory', studentId, courseId });
    return DATA[studentId]?.history[courseId] ?? [];
  },
} });

const { default: attendanceRoutes } = await import('../src/modules/attendance/attendance.routes.js');
const { errorHandler, notFound } = await import('../src/middleware/error.middleware.js');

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
beforeEach(() => { calls.length = 0; });

async function tokenFor(sub, claims = {}, signingSecret = secret) {
  return new SignJWT({
    sub, session_id: `session-${sub}`, iss: issuer, aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 300, ...claims,
  }).setProtectedHeader({ alg: 'HS256' }).sign(signingSecret);
}

async function call(path, who, { method = 'GET', body, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (who) headers.Authorization = `Bearer ${await tokenFor(who)}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}/api/attendance${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// ================================================================== authentication / authorization

test('attendance endpoints require a valid session', async () => {
  for (const path of ['/my', '/my/summary', '/my/courses/1']) {
    assert.equal((await call(path, null)).status, 401, path);
  }
  const forged = await tokenFor('student-1', {}, new TextEncoder().encode('another-secret-at-least-32-bytes-long'));
  assert.equal((await fetch(`${baseUrl}/api/attendance/my`, { headers: { Authorization: `Bearer ${forged}` } })).status, 401);
  assert.equal(calls.length, 0);
});

test('only students can use the student attendance API', async () => {
  for (const who of ['lecturer', 'admin']) {
    for (const path of ['/my', '/my/summary', '/my/courses/1']) {
      assert.equal((await call(path, who)).status, 403, `${who} ${path}`);
    }
  }
  assert.equal((await call('/my', 'no-profile')).status, 403, 'a student account without a student profile');
  assert.equal(calls.length, 0, 'no data was queried for refused callers');
});

test('students cannot create, change or delete attendance: there is no write endpoint at all', async () => {
  const writes = [
    ['POST', '/sessions'], ['PUT', '/sessions/1/records'], ['POST', '/sessions/1/finalize'], ['POST', '/sessions/1/corrections'],
    ['POST', '/sessions/1/cancel'], ['DELETE', '/sessions/1'], ['POST', '/my'], ['PUT', '/my'], ['PATCH', '/my'], ['DELETE', '/my'],
    ['POST', '/my/courses/1'], ['PUT', '/my/courses/1'], ['DELETE', '/my/courses/1'], ['POST', '/my/summary'],
  ];
  for (const [method, path] of writes) {
    const result = await call(path, 'student-1', { method, body: { status: 'present', studentId: 11 } });
    assert.equal(result.status, 404, `${method} ${path} must not exist`);
  }
  assert.equal(calls.length, 0);
});

test('a student can only ever read their own attendance (identity comes from the token, never the request)', async () => {
  const sneaky = await call('/my?studentId=12&student_id=12', 'student-1', { headers: { 'X-Student-Id': '12' } });
  assert.equal(sneaky.status, 200);
  assert.deepEqual(sneaky.body.courses.map((c) => c.course.courseId), [1, 2, 3]);
  assert.deepEqual(calls.map((c) => c.studentId), [11]);

  calls.length = 0;
  const other = await call('/my', 'student-2');
  assert.deepEqual(other.body.courses.map((c) => c.course.courseId), [9]);
  assert.deepEqual(calls.map((c) => c.studentId), [12]);
});

test("another student's course is indistinguishable from a course that does not exist", async () => {
  assert.equal((await call('/my/courses/9', 'student-1')).status, 404);
  assert.equal((await call('/my/courses/999', 'student-1')).status, 404);
  assert.equal((await call('/my/courses/1', 'student-2')).status, 404);
  assert.equal((await call('/my/courses/abc', 'student-1')).status, 400);
  assert.equal((await call('/my/courses/0', 'student-1')).status, 400);
  assert.equal((await call('/my/courses/1', 'student-1')).status, 200);
});

// ================================================================== content and calculations

test('each course shows lecture, lab and combined attendance, calculated on the server', async () => {
  const { status, body } = await call('/my', 'student-1');
  assert.equal(status, 200);
  assert.equal(body.minPercent, 75);

  const [both, lectureOnly, nothingYet] = body.courses;
  assert.deepEqual(both.lecture, { eligibleSessions: 10, attendedSessions: 9, absentSessions: 1, attendancePercent: 90, absencePercent: 10, belowMinimum: false });
  assert.deepEqual(both.lab, { eligibleSessions: 2, attendedSessions: 1, absentSessions: 1, attendancePercent: 50, absencePercent: 50, belowMinimum: true });
  assert.equal(both.hasLab, true);
  assert.equal(both.labSectionName, 'B1');
  assert.deepEqual(
    [both.combined.eligibleSessions, both.combined.attendedSessions, both.combined.absentSessions, both.combined.attendancePercent, both.combined.belowMinimum],
    [12, 10, 2, 83.3, false],
    'combined = total attended / total eligible, not the average of 90% and 50%',
  );

  assert.equal(lectureOnly.hasLab, false);
  assert.equal(lectureOnly.lab.attendancePercent, null, 'no lab -> N/A');
  assert.equal(lectureOnly.combined.attendancePercent, 50);
  assert.equal(lectureOnly.combined.belowMinimum, true, 'below the requirement -> warning flag');

  assert.equal(nothingYet.combined.eligibleSessions, 0);
  assert.equal(nothingYet.combined.attendancePercent, null, 'N/A, not 0%');
  assert.equal(nothingYet.combined.absencePercent, null);
  assert.equal(nothingYet.combined.belowMinimum, false, 'nothing to measure, nothing to warn about');
});

test('the overall summary adds up sessions across courses', async () => {
  const { status, body } = await call('/my/summary', 'student-1');
  assert.equal(status, 200);
  assert.equal(body.courseCount, 3);
  assert.equal(body.coursesBelowMinimum, 1);
  assert.deepEqual([body.lecture.attendedSessions, body.lecture.eligibleSessions], [11, 14]);
  assert.deepEqual([body.lab.attendedSessions, body.lab.eligibleSessions], [1, 2]);
  assert.deepEqual([body.combined.attendedSessions, body.combined.eligibleSessions, body.combined.attendancePercent], [12, 16, 75]);
  assert.equal(body.combined.belowMinimum, false, 'exactly the minimum meets the requirement');

  const empty = (await call('/my/summary', 'student-new')).body;
  assert.equal(empty.courseCount, 0);
  assert.equal(empty.combined.attendancePercent, null);
  assert.equal(empty.coursesBelowMinimum, 0);
});

test('a student with no enrolled courses gets an empty list, not an error', async () => {
  const { status, body } = await call('/my', 'student-new');
  assert.equal(status, 200);
  assert.deepEqual(body.courses, []);
});

test('course detail returns the history with dates, type and status', async () => {
  const { status, body } = await call('/my/courses/1', 'student-1');
  assert.equal(status, 200);
  assert.deepEqual(body.history, [
    { sessionId: 30, sessionDate: '2026-03-02', sessionNumber: 2, type: 'lab', status: 'present' },
    { sessionId: 20, sessionDate: '2026-03-01', sessionNumber: 2, type: 'lecture', status: 'absent' },
  ]);
  assert.equal(body.course.code, 'CS1');
  assert.equal(body.combined.attendancePercent, 83.3);
  assert.deepEqual(calls.filter((c) => c.fn === 'findCourseHistory').map((c) => [c.studentId, c.courseId]), [[11, 1]]);
});

test('responses contain no personal data of other people', async () => {
  const text = JSON.stringify([(await call('/my', 'student-1')).body, (await call('/my/courses/1', 'student-1')).body, (await call('/my/summary', 'student-1')).body]);
  for (const forbidden of ['Student Two', 's2@example.com', 'email', 'universityId', 'studentId', 'markedBy']) {
    assert.equal(text.includes(forbidden), false, `must not expose "${forbidden}"`);
  }
});
