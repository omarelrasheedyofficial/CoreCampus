// TC-28 (Student portal): mass assignment through the submission upload (extra form fields) and the profile update.
import { test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, makeFixture, dropFixture, recordEvidence, flushEnvRetries, TINY_PDF, q, slim } from '../lib/g03.mjs';

const S = buildScenarios();
const D = (n) => `TC-28-STU-${n} ${S[`TC-28-STU-${n}`].title}`;
let env; let fx; let portal; let A; let tok; let aid; let other;
beforeAll(async () => {
  env = ctxInit(); fx = await makeFixture(env.pool);
  aid = (await q(env.pool, "insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,'G03 student mass','lecture', now() + interval '7 days') returning assignment_id", [fx.c1.courseId, fx.c1.ls, fx.staff.lec]))[0].assignment_id;
  other = (await q(env.pool, "insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,'G03 other','lecture', now() + interval '7 days') returning assignment_id", [fx.c2.courseId, fx.c2.ls, fx.staff.lec2]))[0].assignment_id;
  portal = await startPortal('STU', { cfg: env.cfg, label: 'tc28-stu' }); A = api(portal.be);
  tok = (await login(env.ctx, portal, env.ctx.account('STUDENT'))).token;
}, 240000);
afterAll(async () => { flushEnvRetries('tc28-student'); await portal?.stop(); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

test(D('01'), async () => {
  const up = (fields) => { let r = A('put', `/api/assignments/${aid}/submission`, tok); for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v)); return r.attach('file', TINY_PDF, { filename: 'inert.pdf', contentType: 'application/pdf' }); };
  const five = { grade: 100, feedback: 'self graded', gradedBy: fx.staff.lec, studentId: fx.stu2.student_id, assignmentId: other };
  const r5 = await up(five);
  const rows = await q(env.pool, 'select submission_id, assignment_id, student_id, grade, feedback, graded_by_staff_id, graded_at, submitted_at from submissions where assignment_id in ($1,$2) order by 1', [aid, other]);
  const six = await up({ ...five, gradedAt: '2000-01-01' }); // above multer's 5-field cap
  const afterSix = await q(env.pool, 'select count(*)::int n from submissions where assignment_id in ($1,$2)', [aid, other]);
  recordEvidence('TC-28-STU-01', {
    evidence_class: 'live API + DB (multipart)', http_status: `${r5.status} (5 extra fields) / ${six.status} (6 fields)`, request: { endpoint: 'PUT /api/assignments/:id/submission', unexpectedFormFields: Object.keys(five) },
    response: { fiveFields: slim(r5), rows: rows.map((r) => ({ assignment_is_path_one: r.assignment_id === aid, student_is_caller: r.student_id === fx.stu1.student_id, grade: r.grade, feedback: r.feedback, graded_by: r.graded_by_staff_id, graded_at: r.graded_at })), sixFields: slim(six) },
    checks: ['request accepted and the extra form fields ignored', 'exactly one submission row exists, for the path assignment and the calling student', 'grade, feedback, grader and graded_at remain NULL (the student cannot self-grade)', 'nothing was written for the other assignment or student', 'more than 5 form fields is rejected by the multipart limit with 400'],
  });
  expect(r5.status).toBe(200); expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ assignment_id: aid, student_id: fx.stu1.student_id, grade: null, feedback: null, graded_by_staff_id: null, graded_at: null });
  expect(six.status).toBe(400); expect(afterSix[0].n).toBe(1);
}, 180000);

test(D('02'), async () => {
  const snap = async () => ({
    user: (await q(env.pool, 'select user_id, auth_user_id, full_name, email, is_active from users u where u.user_id=$1', [fx.stu1.user_id]))[0],
    roles: (await q(env.pool, 'select r.role_name from user_roles ur join roles r on r.role_id=ur.role_id where ur.user_id=$1 order by 1', [fx.stu1.user_id])).map((r) => r.role_name),
    student: (await q(env.pool, 'select student_id, university_id, major, academic_year, phone_number from students where user_id=$1', [fx.stu1.user_id]))[0],
  });
  const before = await snap();
  const extras = { fullName: 'G03 Intruder', email: 'g03-intruder@campuscore.test', roles: ['admin', 'lecturer'], universityId: '99999999', major: 'G03', academicYear: 7, studentId: 2000000000, userId: 2000000000, isActive: false, is_active: false, authUserId: '00000000-0000-0000-0000-000000000000' };
  const r = await A('patch', '/api/profile', tok).send({ phoneNumber: '+201000000005', ...extras });
  expect(r.status).toBe(200);
  const after = await snap();
  await A('patch', '/api/profile', tok).send({ phoneNumber: before.student.phone_number });
  const changed = ['user', 'roles', 'student'].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  const me = await A('get', '/api/profile', tok);
  recordEvidence('TC-28-STU-02', {
    evidence_class: 'live API + DB', http_status: '200', request: { endpoint: 'PATCH /api/profile', unexpectedProperties: Object.keys(extras) }, response: { changedGroups: changed, afterStudent: after.student, profileRoles: me.body?.profile?.roles ?? me.body?.roles },
    checks: ['only students.phone_number changed', 'name, e-mail, active flag, roles, university id, major, academic year and ids unchanged', 'original phone restored'],
  });
  expect(changed).toEqual(['student']);
  expect({ ...after.student, phone_number: before.student.phone_number }).toEqual(before.student); expect(after.student.phone_number).toBe('+201000000005');
}, 120000);
