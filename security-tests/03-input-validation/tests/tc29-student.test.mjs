// TC-29 (Student portal): submission rules (deadline, graded, enrollment status) and visibility relationships.
import { test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, makeFixture, dropFixture, recordEvidence, flushEnvRetries, TINY_PDF, q, slim } from '../lib/g03.mjs';

const S = buildScenarios();
const D = (n) => `TC-29-STU-${n} ${S[`TC-29-STU-${n}`].title}`;
let env; let fx; let portal; let A; let t1; let t2; let t3; let aOpen; let aC2;
const mkA = async (course, ls, by, title, due) => (await q(env.pool, `insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,'lecture', ${due}) returning assignment_id`, [course, ls, by, title]))[0].assignment_id;
const upload = (token, aid) => A('put', `/api/assignments/${aid}/submission`, token).attach('file', TINY_PDF, { filename: 'inert.pdf', contentType: 'application/pdf' });
const subRows = (aid) => q(env.pool, 'select submission_id, student_id, storage_key, grade from submissions where assignment_id=$1 order by 1', [aid]);

beforeAll(async () => {
  env = ctxInit(); fx = await makeFixture(env.pool);
  await env.pool.query("insert into enrollments (student_id, course_id, lecture_section_id, lab_section_id, status) values ($1,$2,$3,$4,'completed')", [fx.stu3.student_id, fx.c1.courseId, fx.c1.ls, fx.c1.bs]);
  aOpen = await mkA(fx.c1.courseId, fx.c1.ls, fx.staff.lec, 'G03 open', "now() + interval '7 days'");
  aC2 = await mkA(fx.c2.courseId, fx.c2.ls, fx.staff.lec2, 'G03 other course', "now() + interval '7 days'");
  portal = await startPortal('STU', { cfg: env.cfg, label: 'tc29-stu' }); A = api(portal.be);
  t1 = (await login(env.ctx, portal, env.ctx.account('STUDENT'))).token;
  t2 = (await login(env.ctx, portal, { email: 'student2@campuscore.test', password: env.ctx.sharedPassword })).token;
  t3 = (await login(env.ctx, portal, { email: 'student3@campuscore.test', password: env.ctx.sharedPassword })).token;
}, 300000);
afterAll(async () => { flushEnvRetries('tc29-student'); await portal?.stop(); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

test(D('01'), async () => {
  const log = {};
  const first = await upload(t1, aOpen); const r1 = await subRows(aOpen);
  const again = await upload(t1, aOpen); const r2 = await subRows(aOpen);
  log.beforeDeadline = { first: first.status, rows: r1.length, replace: again.status, rowsAfterReplace: r2.length, keyReplaced: r1[0]?.storage_key !== r2[0]?.storage_key };
  // after the deadline (controlled-time: the synthetic assignment's due_at is moved into the past)
  await env.pool.query("update assignments set due_at = now() - interval '1 hour' where assignment_id=$1", [aOpen]);
  const late = await upload(t1, aOpen); const r3 = await subRows(aOpen);
  log.afterDeadline = { status: late.status, message: late.body?.message, rowUnchanged: JSON.stringify(r2) === JSON.stringify(r3) };
  // graded submission cannot be replaced
  await env.pool.query("update assignments set due_at = now() + interval '7 days' where assignment_id=$1", [aOpen]);
  await env.pool.query("update submissions set grade=88, graded_by_staff_id=$2, graded_at=now() where assignment_id=$1", [aOpen, fx.staff.lec]);
  const r4 = await subRows(aOpen); const graded = await upload(t1, aOpen); const r5 = await subRows(aOpen);
  log.graded = { status: graded.status, message: graded.body?.message, rowUnchanged: JSON.stringify(r4) === JSON.stringify(r5) };
  // completed enrollment (readable, not active) -> 403; dropped enrollment -> assignment not visible -> 404
  const aCompleted = await mkA(fx.c1.courseId, fx.c1.ls, fx.staff.lec, 'G03 completed', "now() + interval '7 days'");
  const comp = await upload(t3, aCompleted); const compRows = await subRows(aCompleted);
  const drop = await upload(t2, aCompleted); const dropRows = await subRows(aCompleted);
  log.completedEnrollment = { status: comp.status, message: comp.body?.message, rows: compRows.length };
  log.droppedEnrollment = { status: drop.status, message: drop.body?.message, rows: dropRows.length };
  const other = await upload(t1, aC2); const otherRows = await subRows(aC2);
  log.unenrolledCourse = { status: other.status, rows: otherRows.length };
  const noAssignment = await upload(t1, 2000000000);
  log.unknownAssignment = noAssignment.status;
  recordEvidence('TC-29-STU-01', {
    evidence_class: 'live API + DB (controlled-time for the deadline and graded fixtures)', http_status: 'see response', request: { endpoint: 'PUT /api/assignments/:id/submission' }, response: log,
    checks: ['before the deadline the first upload creates one row and a second upload replaces the file (still one row)', 'after the deadline: 400 and the row is unchanged', 'graded submission: 409 and the row (grade, file) is unchanged', 'completed (read-only) enrollment: 403 and no row', 'dropped enrollment: the assignment is not visible (404) and no row (the 403 branch for dropped is unreachable behind READABLE_STATUSES; recorded as an observation)', 'unenrolled course / unknown assignment: 404 and no row'],
    observations: 'submitAssignment() refuses non-active enrollments with 403, but findVisible() only returns active/completed enrollments, so a dropped student receives 404, not 403. Both deny the action.',
  });
  expect(first.status).toBe(200); expect(r1).toHaveLength(1); expect(again.status).toBe(200); expect(r2).toHaveLength(1); expect(log.beforeDeadline.keyReplaced).toBe(true);
  expect(late.status).toBe(400); expect(log.afterDeadline.rowUnchanged).toBe(true);
  expect(graded.status).toBe(409); expect(log.graded.rowUnchanged).toBe(true);
  expect(comp.status).toBe(403); expect(compRows).toHaveLength(0); expect(drop.status).toBe(404); expect(dropRows).toHaveLength(0);
  expect(other.status).toBe(404); expect(otherRows).toHaveLength(0); expect(noAssignment.status).toBe(404);
}, 240000);

test(D('02'), async () => {
  const mine = await A('get', '/api/assignments', t1);
  const ids = (mine.body.assignments ?? []).map((a) => a.assignmentId);
  const c1 = await A('get', `/api/courses/${fx.c1.courseId}`, t1);
  const c2 = await A('get', `/api/courses/${fx.c2.courseId}`, t1);
  const m2 = await A('get', `/api/courses/${fx.c2.courseId}/materials`, t1);
  const dropped = await A('get', `/api/courses/${fx.c1.courseId}`, t2);
  const droppedList = await A('get', '/api/assignments', t2);
  const completed = await A('get', `/api/courses/${fx.c1.courseId}`, t3);
  const otherDownload = await A('get', `/api/assignments/${aOpen}/submission/download`, t3); // student3 never submitted: must not receive student1's file
  const enrolled = await A('get', '/api/enrollments/me', t1);
  recordEvidence('TC-29-STU-02', {
    evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: ['GET /api/assignments', 'GET /api/courses/:id', 'GET /api/courses/:id/materials', 'GET /api/assignments/:id/submission/download'] },
    response: { ownListHasFixture: ids.includes(aOpen), ownListHasOtherCourse: ids.includes(aC2), ownCourse: c1.status, otherCourse: c2.status, otherCourseMaterials: m2.status, droppedStudentCourse: dropped.status, droppedStudentAssignments: (droppedList.body.assignments ?? []).length, completedStudentCourse: completed.status, otherStudentDownload: slim(otherDownload), myEnrollments: (enrolled.body.enrollments ?? []).filter((e) => e.course?.courseId === fx.c1.courseId || e.courseId === fx.c1.courseId).length },
    checks: ['a student sees the assignments of their own course and none of an unenrolled course', 'the unenrolled course and its materials return 404', 'a dropped student sees no course data (404 / empty list)', 'a completed enrollment is read-only visible', 'one student cannot download another student\'s submission (404, no file)'],
  });
  expect(ids).toContain(aOpen); expect(ids).not.toContain(aC2); expect(c1.status).toBe(200); expect(c2.status).toBe(404); expect(m2.status).toBe(404);
  expect(dropped.status).toBe(404); expect((droppedList.body.assignments ?? []).filter((a) => a.assignmentId === aOpen)).toHaveLength(0); expect(completed.status).toBe(200); expect(otherDownload.status).toBe(404);
}, 180000);
