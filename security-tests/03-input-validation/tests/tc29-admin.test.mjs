// TC-29 (Admin portal): semester/course/section/enrollment/user business rules, valid boundaries AND invalid cases, unchanged state on rejection.
import { test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, makeFixture, dropFixture, dropSyntheticUsers, recordEvidence, flushEnvRetries, rid, str, q, slim } from '../lib/g03.mjs';

const S = buildScenarios();
const D = (n) => `TC-29-ADM-${n} ${S[`TC-29-ADM-${n}`].title}`;
const PW = 'G03!Probe-Pass-42xQ';
let env; let fx; let portal; let A; let tok; let tag; let me;
const exists = async (sql, p) => Number((await q(env.pool, `select count(*)::int n from (${sql}) x`, p))[0].n);

beforeAll(async () => {
  env = ctxInit(); tag = rid(); fx = await makeFixture(env.pool, tag);
  portal = await startPortal('ADM', { cfg: env.cfg, label: 'tc29-adm' }); A = api(portal.be);
  const lg = await login(env.ctx, portal, env.ctx.account('ADMIN'), { admin: true }); tok = lg.token;
  me = (await q(env.pool, 'select user_id, is_active from users where auth_user_id=$1', [lg.authUserId]))[0];
}, 240000);
afterAll(async () => {
  flushEnvRetries('tc29-admin'); await portal?.stop();
  await env.pool.query("delete from enrollments where course_id in (select course_id from courses where course_code like 'G03-%')").catch(() => {});
  await env.pool.query("delete from lecture_sections where course_id in (select course_id from courses where course_code like 'G03-%')").catch(() => {});
  await env.pool.query("delete from lab_sections where course_id in (select course_id from courses where course_code like 'G03-%')").catch(() => {});
  await env.pool.query("delete from courses where course_code like 'G03-%'").catch(() => {});
  await env.pool.query("delete from semesters where name like 'G03-%'").catch(() => {});
  await dropSyntheticUsers(env.pool, env.cfg); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end();
}, 180000);

test(D('01'), async () => {
  const n = `G03-${tag}`; const res = {};
  const oneDay = await A('post', '/api/semesters', tok).send({ name: `${n}-A`, startDate: '2030-03-01', endDate: '2030-03-02' });
  const same = await A('post', '/api/semesters', tok).send({ name: `${n}-B`, startDate: '2030-03-01', endDate: '2030-03-01' });
  const reversed = await A('post', '/api/semesters', tok).send({ name: `${n}-C`, startDate: '2030-03-02', endDate: '2030-03-01' });
  const leap = await A('post', '/api/semesters', tok).send({ name: `${n}-D`, startDate: '2028-02-29', endDate: '2028-03-01' });
  const notLeap = await A('post', '/api/semesters', tok).send({ name: `${n}-E`, startDate: '2027-02-29', endDate: '2027-03-01' });
  const name60 = await A('post', '/api/semesters', tok).send({ name: `${n}-`.padEnd(60, 'N'), startDate: '2031-01-01', endDate: '2031-06-01' });
  const dup = await A('post', '/api/semesters', tok).send({ name: `${n}-A`, startDate: '2030-04-01', endDate: '2030-05-01' });
  const nRows = await exists("select 1 from semesters where name like $1", [`${n}-%`]);
  res.accepted = { oneDayBoundary: oneDay.status, leapDay: leap.status, name60: name60.status }; res.rejected = { sameDay: same.status, reversed: reversed.status, noLeapDay: notLeap.status, duplicateName: { status: dup.status, message: dup.body?.message } };
  const delWithCourses = await A('delete', `/api/semesters/${fx.semesterId}`, tok);
  res.deleteWithCourses = { status: delWithCourses.status, message: delWithCourses.body?.message, stillThere: await exists('select 1 from semesters where semester_id=$1', [fx.semesterId]) };
  const delEmpty = await A('delete', `/api/semesters/${oneDay.body.semester?.semesterId}`, tok);
  res.deleteEmpty = { status: delEmpty.status, gone: (await exists('select 1 from semesters where semester_id=$1', [oneDay.body.semester?.semesterId])) === 0 };
  recordEvidence('TC-29-ADM-01', { evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: ['POST /api/semesters', 'DELETE /api/semesters/:id'], rule: 'end date strictly after start date; name <= 60; unique name; no delete while courses exist' }, response: res, checks: ['one-day semester, leap-day date and 60-character name accepted', 'same-day, reversed and non-existent-date semesters rejected (400)', 'duplicate name -> 409 with the friendly message', 'only the 3 valid semesters exist (rows counted)', 'delete refused with 409 while courses exist and the semester stays', 'an empty semester can be deleted'] });
  expect([oneDay.status, leap.status, name60.status]).toEqual([201, 201, 201]); expect([same.status, reversed.status, notLeap.status, dup.status]).toEqual([400, 400, 400, 409]); expect(nRows).toBe(3);
  expect(delWithCourses.status).toBe(409); expect(res.deleteWithCourses.stillThere).toBe(1); expect(delEmpty.status).toBe(200); expect(res.deleteEmpty.gone).toBe(true);
}, 180000);

test(D('02'), async () => {
  const sem = fx.semesterId; const res = {};
  const post = (b) => A('post', '/api/courses', tok).send({ semesterId: sem, title: 'G03 rule course', ...b });
  const lower = await post({ code: `g03-${tag.toLowerCase()}-lo` });
  const two = await post({ code: 'G3' });
  const twenty = await post({ code: `G03-${tag}-`.padEnd(20, 'X') });
  const t200 = await post({ code: `G03-${tag}-T`, title: str(200) });
  const d2000 = await post({ code: `G03-${tag}-D`, description: str(2000) });
  const d2001 = await post({ code: `G03-${tag}-E`, description: str(2001) });
  const dupSame = await post({ code: `G03-${tag}-LO` }); // same code as the lower-case one after normalisation
  const other = await A('post', '/api/semesters', tok).send({ name: `G03-${tag}-OS`, startDate: '2031-02-01', endDate: '2031-06-01' });
  const dupOther = await A('post', '/api/courses', tok).send({ semesterId: other.body.semester.semesterId, code: `G03-${tag}-LO`, title: 'same code, other semester' });
  const stored = (await q(env.pool, 'select course_code from courses where course_id=$1', [lower.body.course?.courseId]))[0]?.course_code;
  const arch = await A('put', `/api/courses/${lower.body.course.courseId}`, tok).send({ code: `G03-${tag}-LO`, title: 'archived', isArchived: true });
  res.accepted = { lowerCaseCode: { status: lower.status, storedAs: stored }, twoCharCode: two.status, twentyCharCode: twenty.status, title200: t200.status, description2000: d2000.status, sameCodeOtherSemester: dupOther.status };
  res.rejected = { description2001: d2001.status, duplicateCodeSameSemester: { status: dupSame.status, message: dupSame.body?.message } }; res.archive = { status: arch.status, isArchived: arch.body.course?.isArchived };
  recordEvidence('TC-29-ADM-02', { evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: ['POST/PUT /api/courses'], rule: 'code 2-20 of A-Z,0-9,- (upper-cased); title <= 200; description <= 2000; unique code per semester' }, response: res, checks: ['lower-case code accepted and stored upper-case', '2-character, 20-character codes, 200-character title and 2000-character description accepted', 'description of 2001 rejected (400)', 'duplicate code in the same semester -> 409; the same code in another semester is allowed', 'archive flag stored'] });
  expect(lower.status).toBe(201); expect(stored).toBe(`G03-${tag}-LO`); expect([two.status, twenty.status, t200.status, d2000.status, dupOther.status]).toEqual([201, 201, 201, 201, 201]);
  expect(d2001.status).toBe(400); expect(dupSame.status).toBe(409); expect(arch.status).toBe(200); expect(arch.body.course.isArchived).toBe(true);
}, 180000);

test(D('03'), async () => {
  const res = {}; const c1 = fx.c1.courseId; const c2 = fx.c2.courseId;
  const secCount = async (c) => (await exists('select 1 from lecture_sections where course_id=$1 union all select 1 from lab_sections where course_id=$1', [c]));
  // duplicate teacher on the same course
  const dup = await A('post', `/api/courses/${c1}/sections/lecture`, tok).send({ staffId: fx.staff.lec });
  // wrong role
  const wrong = await A('post', `/api/courses/${c2}/sections/lab`, tok).send({ staffId: fx.staff.lec });
  const n0 = await secCount(c2);
  // valid: second lab teacher on course 2 with a 50-character name
  const name50 = await A('post', `/api/courses/${c2}/sections/lecture`, tok).send({ staffId: fx.staff.lec, sectionName: str(50) });
  // archived course refuses
  const ac = await A('post', '/api/courses', tok).send({ semesterId: fx.semesterId, code: `G03-${tag}-AR`, title: 'to archive' });
  await A('put', `/api/courses/${ac.body.course.courseId}`, tok).send({ code: `G03-${tag}-AR`, title: 'to archive', isArchived: true });
  const onArchived = await A('post', `/api/courses/${ac.body.course.courseId}/sections/lecture`, tok).send({ staffId: fx.staff.lec });
  // delete with enrolled students refused
  const delBusy = await A('delete', `/api/sections/lecture/${fx.c1.ls}`, tok);
  const busyStill = await exists('select 1 from lecture_sections where lecture_section_id=$1', [fx.c1.ls]);
  const delFree = await A('delete', `/api/sections/lecture/${name50.body.section?.sectionId}`, tok);
  res.rules = { duplicateTeacherOnCourse: { status: dup.status, message: dup.body?.message }, wrongRoleStaff: { status: wrong.status, rowsAdded: (await secCount(c2)) - n0 }, name50: name50.status, archivedCourse: { status: onArchived.status, message: onArchived.body?.message }, deleteWithEnrollments: { status: delBusy.status, message: delBusy.body?.message, stillThere: busyStill }, deleteFree: delFree.status };
  recordEvidence('TC-29-ADM-03', { evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: ['POST /api/courses/:id/sections/:kind', 'DELETE /api/sections/:kind/:id'] }, response: res, checks: ['a lecturer who already teaches the course cannot be added again (409)', 'a lecturer cannot be used as lab teacher (400) and no section is created', '50-character section name accepted', 'an archived course refuses new teachers (400)', 'a section with enrolled students cannot be deleted (409) and stays', 'an unused section can be deleted'] });
  expect(dup.status).toBe(409); expect(wrong.status).toBe(400); expect(res.rules.wrongRoleStaff.rowsAdded).toBe(0); expect(name50.status).toBe(201); expect(onArchived.status).toBe(400);
  expect(delBusy.status).toBe(409); expect(busyStill).toBe(1); expect(delFree.status).toBe(200);
}, 180000);

test(D('04'), async () => {
  const res = {}; const c1 = fx.c1.courseId; const base = `/api/courses/${c1}/enrollments`;
  const first = await A('post', base, tok).send({ studentId: fx.stu3.student_id });
  const dup = await A('post', base, tok).send({ studentId: fx.stu3.student_id });
  const eid = first.body.enrollment?.enrollmentId;
  const dropIt = await A('put', `/api/enrollments/${eid}`, tok).send({ status: 'dropped', lectureSectionId: fx.c1.ls, labSectionId: fx.c1.bs });
  const again = await A('post', base, tok).send({ studentId: fx.stu3.student_id }); // dropped enrollment is re-activated, same row
  const rows = await exists('select 1 from enrollments where student_id=$1 and course_id=$2', [fx.stu3.student_id, c1]);
  const completed = await A('put', `/api/enrollments/${eid}`, tok).send({ status: 'completed', lectureSectionId: fx.c1.ls, labSectionId: fx.c1.bs });
  // archived course refuses enrollment
  const ac = await A('post', '/api/courses', tok).send({ semesterId: fx.semesterId, code: `G03-${tag}-AE`, title: 'to archive' });
  await A('put', `/api/courses/${ac.body.course.courseId}`, tok).send({ code: `G03-${tag}-AE`, title: 'to archive', isArchived: true });
  const onArchived = await A('post', `/api/courses/${ac.body.course.courseId}/enrollments`, tok).send({ studentId: fx.stu1.student_id });
  // inactive student cannot be enrolled
  const u = await A('post', '/api/users', tok).send({ fullName: 'G03 Inactive', email: `g03-${tag.toLowerCase()}-in@campuscore.test`, password: PW, roles: ['student'], studentProfile: { universityId: `G03${tag}9` } });
  await A('patch', `/api/users/${u.body.user.userId}/status`, tok).send({ isActive: false });
  const inactive = await A('post', base, tok).send({ studentId: u.body.user.studentProfile.studentId });
  const inactiveRows = await exists('select 1 from enrollments where student_id=$1', [u.body.user.studentProfile.studentId]);
  res.rules = { firstEnrollment: { status: first.status, state: first.body.enrollment?.status, defaultSection: first.body.enrollment?.lectureSection?.name }, duplicateActive: { status: dup.status, message: dup.body?.message }, drop: { status: dropIt.status, state: dropIt.body.enrollment?.status }, reactivate: { status: again.status, state: again.body.enrollment?.status, sameRow: again.body.enrollment?.enrollmentId === eid, rows }, complete: completed.body.enrollment?.status, archivedCourse: { status: onArchived.status, message: onArchived.body?.message }, inactiveStudent: { status: inactive.status, message: inactive.body?.message, rows: inactiveRows } };
  recordEvidence('TC-29-ADM-04', { evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: ['POST /api/courses/:id/enrollments', 'PUT /api/enrollments/:id'] }, response: res, checks: ['a student is enrolled as active; the single lecture/lab section of the course is defaulted', 'a duplicate active enrollment -> 409', 'dropped -> re-enrol re-activates the SAME row (no second row)', 'completed is an accepted status', 'an archived course refuses enrollment (400)', 'a deactivated student cannot be enrolled (400) and no row is created'] });
  expect(first.status).toBe(201); expect(first.body.enrollment.status).toBe('active'); expect(dup.status).toBe(409); expect(dropIt.status).toBe(200); expect(again.status).toBe(201); expect(res.rules.reactivate).toMatchObject({ state: 'active', sameRow: true, rows: 1 });
  expect(completed.status).toBe(200); expect(onArchived.status).toBe(400); expect(inactive.status).toBe(400); expect(inactiveRows).toBe(0);
}, 240000);

test(D('05'), async () => {
  const res = {};
  const mkStudent = async (s, y) => { const r = await A('post', '/api/users', tok).send({ fullName: `G03 ${s}`, email: `g03-${tag.toLowerCase()}-${s}@campuscore.test`, password: PW, roles: ['student'], studentProfile: { universityId: `G03${tag}${s}`, academicYear: y } }); if (r.status !== 201) throw new Error(`${s}: ${r.status} ${JSON.stringify(r.body)}`); return r.body.user; };
  // self protection
  const selfOff = await A('patch', `/api/users/${me.user_id}/status`, tok).send({ isActive: false });
  const selfRoles = await A('put', `/api/users/${me.user_id}/roles`, tok).send({ roles: ['lecturer'] });
  const meAfter = (await q(env.pool, 'select u.is_active, (select count(*)::int from user_roles ur join roles r on r.role_id=ur.role_id where ur.user_id=u.user_id and r.role_name=\'admin\') admin_roles from users u where u.user_id=$1', [me.user_id]))[0];
  res.selfProtection = { deactivate: { status: selfOff.status, message: selfOff.body?.message }, removeAdminRole: { status: selfRoles.status, message: selfRoles.body?.message }, stillActiveAdmin: meAfter.is_active === true && meAfter.admin_roles === 1 };
  // role requires its profile
  const stu = await mkStudent('s1', 1);
  const needsStaff = await A('put', `/api/users/${stu.userId}/roles`, tok).send({ roles: ['student', 'lecturer'] });
  res.roleNeedsProfile = { status: needsStaff.status, message: needsStaff.body?.message, rolesAfter: (await q(env.pool, 'select r.role_name from user_roles ur join roles r on r.role_id=ur.role_id where ur.user_id=$1', [stu.userId])).map((r) => r.role_name) };
  // student with an active enrollment cannot lose the role
  await A('post', `/api/courses/${fx.c1.courseId}/enrollments`, tok).send({ studentId: stu.studentProfile.studentId });
  const loseStudent = await A('put', `/api/users/${stu.userId}/roles`, tok).send({ roles: ['admin'] });
  res.activeEnrollmentBlocksRoleRemoval = { status: loseStudent.status, message: loseStudent.body?.message, rolesAfter: (await q(env.pool, 'select r.role_name from user_roles ur join roles r on r.role_id=ur.role_id where ur.user_id=$1', [stu.userId])).map((r) => r.role_name) };
  // teacher assigned to a section cannot lose the role
  const t = await A('post', '/api/users', tok).send({ fullName: 'G03 Teacher', email: `g03-${tag.toLowerCase()}-tt@campuscore.test`, password: PW, roles: ['lecturer'], staffProfile: { employeeNumber: `G03E${tag}` } });
  const tStaff = t.body.user.staffProfile.staffId;
  await A('post', `/api/courses/${fx.c2.courseId}/sections/lecture`, tok).send({ staffId: tStaff, sectionName: 'G03 busy' });
  const loseLect = await A('put', `/api/users/${t.body.user.userId}/roles`, tok).send({ roles: ['admin'] });
  res.teachingBlocksRoleRemoval = { status: loseLect.status, message: loseLect.body?.message, rolesAfter: (await q(env.pool, 'select r.role_name from user_roles ur join roles r on r.role_id=ur.role_id where ur.user_id=$1', [t.body.user.userId])).map((r) => r.role_name) };
  // boundaries: academic year 1 and 7 accepted, phone 1 and 15 digits (+16 chars) accepted, 16 digits rejected
  const y1 = await A('put', `/api/users/${stu.userId}/student-profile`, tok).send({ universityId: `G03${tag}s1`, academicYear: 1, phoneNumber: '1' });
  const y7 = await A('put', `/api/users/${stu.userId}/student-profile`, tok).send({ universityId: `G03${tag}s1`, academicYear: 7, phoneNumber: '+123456789012345' });
  const p16 = await A('put', `/api/users/${stu.userId}/student-profile`, tok).send({ universityId: `G03${tag}s1`, academicYear: 7, phoneNumber: '1234567890123456' });
  const stored = (await q(env.pool, 'select academic_year, phone_number from students where user_id=$1', [stu.userId]))[0];
  res.boundaries = { year1: y1.status, year7: y7.status, phone16Digits: p16.status, stored };
  recordEvidence('TC-29-ADM-05', { evidence_class: 'live API + DB (OTP-verified Admin session)', http_status: 'see response', request: { endpoints: ['PATCH /api/users/:id/status', 'PUT /api/users/:id/roles', 'PUT /api/users/:id/student-profile'] }, response: res, checks: ['an admin cannot deactivate themselves or remove their own admin role (400); they stay active admin', 'the Lecturer role cannot be added without a staff profile (400)', 'a student with an active enrollment cannot lose the student role (409) and keeps it', 'a lecturer assigned to a section cannot lose the role (409) and keeps it', 'academic year 1 and 7, phone of 1 digit and "+"+15 digits accepted; 16 digits rejected and the stored profile is the last valid one'], observations: 'academic_year is returned as a number on the test project (smallint); production stores varchar(50) (drift S3, not applied).' });
  expect(selfOff.status).toBe(400); expect(selfRoles.status).toBe(400); expect(res.selfProtection.stillActiveAdmin).toBe(true);
  expect(needsStaff.status).toBe(400); expect(res.roleNeedsProfile.rolesAfter).toEqual(['student']);
  expect(loseStudent.status).toBe(409); expect(res.activeEnrollmentBlocksRoleRemoval.rolesAfter).toEqual(['student']);
  expect(loseLect.status).toBe(409); expect(res.teachingBlocksRoleRemoval.rolesAfter).toEqual(['lecturer']);
  expect([y1.status, y7.status, p16.status]).toEqual([200, 200, 400]); expect(String(stored.academic_year)).toBe('7'); expect(stored.phone_number).toBe('+123456789012345');
}, 300000);
