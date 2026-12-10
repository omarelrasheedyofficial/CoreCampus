// DB-level probes on the isolated test DB (bypass the API). Every probe runs inside a transaction that is ROLLED BACK.
// Drift-dependent probes are registered live only when the preflight's drift state says the schema matches the production
// snapshot for that aspect; otherwise they are static BLOCKED skips (never PASS/FAIL).
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios, DRIFT_BLOCK } from '../../shared/config/group03-scenarios.mjs';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { ctxInit, makeFixture, dropFixture, recordEvidence, str } from '../lib/g03.mjs';

const S = buildScenarios();
let state = { s1Aligned: false, s2Aligned: false };
try { state = JSON.parse(fs.readFileSync(path.join(WORKSPACE, '.runtime/g03-drift-state.json'), 'utf8')); } catch { /* no preflight state: treated as unaligned */ }
const D = (id) => `${id} ${S[id].title}`;
let env; let fx;
beforeAll(async () => { env = ctxInit(); fx = await makeFixture(env.pool); }, 120000);
afterAll(async () => { if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

/** Runs sql in the open transaction behind a savepoint; returns { ok, code, constraint }. */
async function attempt(c, sql, params = []) {
  await c.query('SAVEPOINT p');
  try { await c.query(sql, params); await c.query('RELEASE SAVEPOINT p'); return { ok: true }; }
  catch (e) { await c.query('ROLLBACK TO SAVEPOINT p'); return { ok: false, code: e.code, constraint: e.constraint ?? null }; }
}
async function inRolledBackTx(fn) {
  const c = await env.pool.connect();
  try { await c.query('BEGIN'); return await fn(c); } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
}

if (state.s1Aligned) {
  test(D('TC-27-ALL-DB-01'), async () => {
    const rows = await inRolledBackTx(async (c) => {
      const sem = fx.semesterId; const out = [];
      const probe = async (name, okSql, okP, badSql, badP) => { out.push({ probe: name, atLimit: (await attempt(c, okSql, okP)).ok, overLimit: await attempt(c, badSql, badP) }); };
      await probe('courses.course_code 50 / 51', 'insert into courses (semester_id, course_code, title) values ($1,$2,$3)', [sem, str(50, 'Z'), 't'], 'insert into courses (semester_id, course_code, title) values ($1,$2,$3)', [sem, str(51, 'Y'), 't']);
      await probe('courses.title 255 / 256', 'insert into courses (semester_id, course_code, title) values ($1,$2,$3)', [sem, 'G03-T255', str(255)], 'insert into courses (semester_id, course_code, title) values ($1,$2,$3)', [sem, 'G03-T256', str(256)]);
      await probe('lecture_sections.section_name 100 / 101', 'insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,$2,$3)', [fx.c1.courseId, fx.staff.lec2, str(100)], 'insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,$2,$3)', [fx.c1.courseId, fx.staff.lec2, str(101)]);
      await probe('announcements.title 255 / 256', 'insert into announcements (course_id, posted_by, title, message) values ($1,$2,$3,$4)', [fx.c1.courseId, fx.staff.lec, str(255), 'm'], 'insert into announcements (course_id, posted_by, title, message) values ($1,$2,$3,$4)', [fx.c1.courseId, fx.staff.lec, str(256), 'm']);
      await probe('semesters.name 100 / 101', "insert into semesters (name, start_date, end_date) values ($1,'2040-01-01','2040-06-01')", [str(100, 'S')], "insert into semesters (name, start_date, end_date) values ($1,'2040-01-01','2040-06-01')", [str(101, 'R')]);
      return out;
    });
    recordEvidence('TC-27-ALL-DB-01', { evidence_class: 'DB level (direct SQL, rolled back)', request: { note: 'inside a transaction that is rolled back; no row persists' }, response: rows, checks: ['value at the production column limit accepted', 'value one above it rejected with SQLSTATE 22001'] });
    for (const r of rows) { expect(r.atLimit, r.probe).toBe(true); expect(r.overLimit.ok, r.probe).toBe(false); expect(r.overLimit.code, r.probe).toBe('22001'); }
  }, 120000);
} else {
  test.skip(`TC-27-ALL-DB-01 [BLOCKED] ${S['TC-27-ALL-DB-01'].title}`, () => {});
}

if (state.s2Aligned) {
  test(D('TC-27-ALL-DB-02'), async () => {
    const r = await inRolledBackTx(async (c) => ({
      lecture: await attempt(c, 'insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,NULL,$2)', [fx.c1.courseId, 'G03 nostaff']),
      lab: await attempt(c, 'insert into lab_sections (course_id, lab_teacher_staff_id, section_name) values ($1,NULL,$2)', [fx.c1.courseId, 'G03 nostaff']),
      control: await attempt(c, 'insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,$2,$3)', [fx.c1.courseId, fx.staff.lec2, 'G03 staffed']),
    }));
    recordEvidence('TC-27-ALL-DB-02', { evidence_class: 'DB level (direct SQL, rolled back)', response: r, checks: ['a section with a teacher is accepted (control)', 'a section with NULL teacher is rejected with SQLSTATE 23502 (NOT NULL), as in production'] });
    expect(r.control.ok).toBe(true); expect(r.lecture.code).toBe('23502'); expect(r.lab.code).toBe('23502');
  }, 60000);
} else {
  test.skip(`TC-27-ALL-DB-02 [BLOCKED] ${S['TC-27-ALL-DB-02'].title}`, () => {});
}

test(D('TC-29-ALL-DB-01'), async () => {
  const out = await inRolledBackTx(async (c) => {
    const o = {}; const sem = fx.semesterId; const c1 = fx.c1.courseId;
    o.courseCodePerSemester = { control: (await attempt(c, 'insert into courses (semester_id, course_code, title) values ($1,$2,$3)', [sem, 'G03-DUP', 't'])).ok, duplicate: await attempt(c, 'insert into courses (semester_id, course_code, title) values ($1,$2,$3)', [sem, 'G03-DUP', 't2']) };
    o.sectionNamePerCourse = { duplicate: await attempt(c, 'insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,$2,$3)', [c1, fx.staff.lec2, 'G03 L1']) };
    const a = (await c.query("insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,'dbprobe','lecture', now()) returning assignment_id", [c1, fx.c1.ls, fx.staff.lec])).rows[0].assignment_id;
    o.submissionPerStudentAssignment = { control: (await attempt(c, 'insert into submissions (assignment_id, student_id, storage_key, original_filename) values ($1,$2,$3,$4)', [a, fx.stu1.student_id, 'g03/db/1.pdf', 'a.pdf'])).ok, duplicate: await attempt(c, 'insert into submissions (assignment_id, student_id, storage_key, original_filename) values ($1,$2,$3,$4)', [a, fx.stu1.student_id, 'g03/db/2.pdf', 'b.pdf']) };
    o.gradeRange = { low: await attempt(c, 'update submissions set grade=-0.01 where assignment_id=$1', [a]), high: await attempt(c, 'update submissions set grade=100.01 where assignment_id=$1', [a]) };
    o.gradeBoundsAccepted = { zero: (await attempt(c, 'update submissions set grade=0, graded_by_staff_id=$2, graded_at=now() where assignment_id=$1', [a, fx.staff.lec])).ok, hundred: (await attempt(c, 'update submissions set grade=100, graded_by_staff_id=$2, graded_at=now() where assignment_id=$1', [a, fx.staff.lec])).ok };
    o.singleSectionAnnouncement = { both: await attempt(c, 'insert into announcements (course_id, lecture_section_id, lab_section_id, posted_by, title, message) values ($1,$2,$3,$4,$5,$6)', [c1, fx.c1.ls, fx.c1.bs, fx.staff.lec, 't', 'm']) };
    o.singleSectionAssignment = { both: await attempt(c, "insert into assignments (course_id, lecture_section_id, lab_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,'t','lecture', now())", [c1, fx.c1.ls, fx.c1.bs, fx.staff.lec]) };
    o.uniqueEmail = { duplicate: await attempt(c, "insert into users (auth_user_id, full_name, email) select gen_random_uuid(), 'dup', email from users where lower(email)='admin@campuscore.test'") };
    return o;
  });
  recordEvidence('TC-29-ALL-DB-01', {
    evidence_class: 'DB level (direct SQL, rolled back)', request: { note: 'every probe in a rolled-back transaction; constraint NAMES differ between production and test but the rule and SQLSTATE are equivalent (see G03-DRIFT-REPORT section 2.4)' }, response: out,
    checks: ['unique course code per semester, unique section name per course, unique submission per student+assignment, unique e-mail -> 23505', 'grade -0.01 and 100.01 -> 23514 (check); 0 and 100 accepted', 'announcement/assignment with both a lecture and a lab section -> 23514'],
  });
  expect(out.courseCodePerSemester.control).toBe(true); expect(out.courseCodePerSemester.duplicate.code).toBe('23505');
  expect(out.sectionNamePerCourse.duplicate.code).toBe('23505'); expect(out.submissionPerStudentAssignment.control).toBe(true); expect(out.submissionPerStudentAssignment.duplicate.code).toBe('23505');
  expect(out.gradeRange.low.code).toBe('23514'); expect(out.gradeRange.high.code).toBe('23514'); expect(out.gradeBoundsAccepted).toEqual({ zero: true, hundred: true });
  expect(out.singleSectionAnnouncement.both.code).toBe('23514'); expect(out.singleSectionAssignment.both.code).toBe('23514'); expect(out.uniqueEmail.duplicate.code).toBe('23505');
}, 120000);

test.skip(`TC-29-ALL-DB-02 [BLOCKED] ${S['TC-29-ALL-DB-02'].title}`, () => {});
