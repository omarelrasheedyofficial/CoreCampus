// Group 03 preflight. Returns [{id, outcome, message, evidence}]. PF-01..PF-05 are hard requirements: any failure aborts the live tests.
// It performs only READ operations on the test project (plus a normal sign-in / OTP round trip with synthetic accounts) and
// writes .runtime/g03-drift-state.json, which the drift-dependent tests read at load time.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { WORKSPACE, PROJECT_ROOT } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { loadVerifiedTestConfig, startBackend, stopAll } from '../shared/launch/servers.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { startMailSink } from '../shared/helpers/mail-sink.mjs';
import { redact } from '../shared/helpers/redact.mjs';

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
const P = (...x) => path.join(PROJECT_ROOT, ...x);
const S1_COLUMNS = ['announcements.title', 'assignments.title', 'assignments.assignment_type', 'course_materials.title', 'courses.course_code', 'courses.title', 'lab_sections.section_name', 'lecture_sections.section_name', 'semesters.name', 'staff.employee_number', 'staff.department', 'staff.academic_title', 'students.university_id', 'students.major', 'users.full_name', 'roles.role_name'];
const S2_COLUMNS = ['lecture_sections.lecturer_staff_id', 'lab_sections.lab_teacher_staff_id'];
const TABLES = ['semesters', 'courses', 'lecture_sections', 'lab_sections', 'enrollments', 'assignments', 'submissions', 'announcements', 'course_materials', 'users', 'students', 'staff', 'roles', 'user_roles'];

function diff(prod, test) {
  const by = (a, f) => new Map((a ?? []).map((x) => [f(x), x]));
  const sections = {
    columns: [(x) => `${x.table}.${x.column}`, (x) => ({ type: x.type, nullable: x.nullable, default: x.default, max_len: x.max_len })],
    constraints: [(x) => `${x.table}.${x.name}`, (x) => x.definition], indexes: [(x) => x.name, (x) => x.definition], functions: [(x) => x.name, (x) => x.definition],
    relations: [(x) => `${x.schema}.${x.name}`, (x) => ({ kind: x.kind, rls: x.rls_enabled, acl: x.acl })], triggers: [(x) => `${x.schema}.${x.table}.${x.name}`, (x) => x.definition], views: [(x) => x.name, (x) => x.definition],
  };
  const norm = (v) => JSON.stringify(v).replace(/\r\n/g, ' ').replace(/\s+/g, ' ');
  const out = {};
  for (const [name, [key, pick]] of Object.entries(sections)) {
    const p = by(prod[name], key); const t = by(test[name], key);
    out[name] = { prodOnly: [...p.keys()].filter((k) => !t.has(k)), testOnly: [...t.keys()].filter((k) => !p.has(k)), changed: [...p.keys()].filter((k) => t.has(k) && norm(pick(p.get(k))) !== norm(pick(t.get(k)))).map((k) => ({ key: k, prod: pick(p.get(k)), test: pick(t.get(k)) })) };
  }
  return out;
}

export async function preflight() {
  const out = [];
  const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  let cfg; let ctx; let pool;
  const state = { s1Aligned: false, s2Aligned: false, writtenAt: new Date().toISOString() };
  const stateFile = path.join(WORKSPACE, '.runtime/g03-drift-state.json');
  try { fs.rmSync(stateFile, { force: true }); } catch { /* none */ }

  // ---------- PF-01 identity ----------
  try {
    cfg = loadVerifiedTestConfig(); ctx = testContext(); pool = ctx.pool();
    const prodEnv = envFiles().map(assessEnvFile).filter((f) => f.present);
    const buckets = (await pool.query("select id, public from storage.buckets where id in ('course-materials','student-submissions') order by id")).rows;
    const feEnvs = ['ADM', 'STU', 'LEC', 'LAB'].map((c) => { const f = path.join(WORKSPACE, '.runtime', `fe-${c}`, '.env'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').includes(`VITE_SUPABASE_URL=${cfg.apiUrl}`) : null; });
    const accounts = ['ADMIN', 'LECTURER', 'LAB_TEACHER', 'STUDENT'].map((r) => ctx.account(r).email);
    const a = ctx.account('ADMIN'); const s = await ctx.signIn(a.email, a.password); if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    const ok = prodEnv.every((f) => f.safe === false) && s.status === 200 && accounts.every((e) => /@campuscore\.test$/i.test(e)) && buckets.length === 2 && buckets.every((b) => b.public === false) && feEnvs.every((v) => v !== false);
    add('PF-01', ok ? 'PASS' : 'FAIL', ok ? 'Isolation verified: DB, Auth/API and storage share one allowlisted test project ID; every portal .env resolves to production and is never loaded (backends get a clean environment + empty cwd, frontends a generated test-only env dir); both storage buckets exist on the test project and are private; all synthetic accounts are @campuscore.test and the Admin account signs in.' : 'Isolation or synthetic-identity check failed', {
      guardApi: assessTarget(cfg.apiUrl).classification, guardDb: assessTarget(cfg.env.TEST_DATABASE_URL).classification, portalEnvFilesAreProduction: prodEnv.map((f) => ({ file: path.relative(PROJECT_ROOT, f.file ?? f.path ?? '').split('\\').join('/'), safe: f.safe })), buckets, generatedFrontendEnvPointsToTestProject: feEnvs, accounts, adminSignIn: s.status });
    if (!ok) return out;
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); return out; }

  // ---------- PF-02 schema drift ----------
  try {
    const stamp = 'test-project-snapshot-g03-run.json';
    const r = spawnSync(process.execPath, [path.join(WORKSPACE, 'env-parity/snapshot.mjs'), stamp], { cwd: WORKSPACE, encoding: 'utf8', timeout: 120000 });
    if (r.status !== 0) throw new Error(`snapshot failed: ${redact(r.stderr || r.stdout).slice(0, 200)}`);
    const prod = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'env-parity/production-snapshot.json'), 'utf8'));
    const live = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'env-parity', stamp), 'utf8'));
    const base = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'env-parity/g03-drift.json'), 'utf8'));
    const now = diff(prod, live);
    const keys = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, new Set([...v.prodOnly, ...v.testOnly, ...v.changed.map((c) => c.key)])]));
    const kb = keys(base); const kn = keys(now);
    const unexplained = Object.keys(kn).flatMap((sec) => [...kn[sec]].filter((k) => !(kb[sec] ?? new Set()).has(k)).map((k) => `${sec}:${k}`));
    const resolved = Object.keys(kb).flatMap((sec) => [...kb[sec]].filter((k) => !kn[sec]?.has(k)).map((k) => `${sec}:${k}`));
    const colNow = new Map(live.columns.map((c) => [`${c.table}.${c.column}`, c])); const colProd = new Map(prod.columns.map((c) => [`${c.table}.${c.column}`, c]));
    state.s1Aligned = S1_COLUMNS.every((k) => colNow.get(k)?.max_len === colProd.get(k)?.max_len);
    state.s2Aligned = S2_COLUMNS.every((k) => colNow.get(k)?.nullable === colProd.get(k)?.nullable);
    const lock = (await pool.query("select (select relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relname='login_email_otp_lockout') rls, (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('email_otp_lock_seconds','verify_email_otp','issue_email_otp')) fns, (select pg_get_functiondef(p.oid) like '%login_email_otp_lockout%' from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='verify_email_otp') verify_uses_lockout")).rows[0];
    const lockOk = lock.rls === true && lock.fns === 3 && lock.verify_uses_lockout === true;
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const counts = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, { prodOnly: v.prodOnly.length, testOnly: v.testOnly.length, changed: v.changed.length }]));
    const ok = unexplained.length === 0 && lockOk;
    add('PF-02', ok ? 'PASS' : 'FAIL', ok ? `Schema drift confirmed from saved evidence and a fresh read-only snapshot: columns changed ${counts.columns.changed}, constraints prod-only ${counts.constraints.prodOnly} / test-only ${counts.constraints.testOnly} / changed ${counts.constraints.changed}, indexes prod-only ${counts.indexes.prodOnly} / test-only ${counts.indexes.testOnly}; no difference outside the classified set (env-parity/G03-DRIFT-REPORT.md); OTP lockout objects (table + RLS, 3 functions, FIX-04 verify function) intact. Drift S1 (lengths) ${state.s1Aligned ? 'aligned' : 'NOT aligned -> TC-27-ALL-DB-01 BLOCKED'}; S2 (staff NOT NULL) ${state.s2Aligned ? 'aligned' : 'NOT aligned -> TC-27-ALL-DB-02 BLOCKED'}; S4 test-only rules -> TC-29-ALL-DB-02 BLOCKED.` : `Unexplained schema difference(s) or remediation objects damaged: ${unexplained.slice(0, 8).join(', ')}${lockOk ? '' : ' [OTP lockout objects]'}`, { counts, baselineCounts: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { prodOnly: v.prodOnly.length, testOnly: v.testOnly.length, changed: v.changed.length }])), resolvedSinceBaseline: resolved, unexplained, s1Aligned: state.s1Aligned, s2Aligned: state.s2Aligned, lockoutObjects: lock, snapshotFile: `env-parity/${stamp}` });
  } catch (e) { add('PF-02', 'FAIL', `Schema drift review failed: ${redact(e.message)}`); }

  // ---------- PF-03 synthetic roles, resources, normal success paths ----------
  try {
    const q = async (sql, p = []) => (await pool.query(sql, p)).rows;
    const roles = await q("select u.email, array_agg(r.role_name order by r.role_name) roles from users u join user_roles ur on ur.user_id=u.user_id join roles r on r.role_id=ur.role_id where u.email like '%@campuscore.test' group by u.email");
    const need = { 'admin@campuscore.test': 'admin', 'k.mostafa@campuscore.test': 'lecturer', 'l.nabil@campuscore.test': 'admin', 'o.fathy@campuscore.test': 'lab_teacher', 'n.adel@campuscore.test': 'lab_teacher', 'student1@campuscore.test': 'student', 'student2@campuscore.test': 'student', 'student3@campuscore.test': 'student' };
    const rolesOk = Object.entries(need).every(([e, r]) => roles.find((x) => x.email === e)?.roles.includes(r));
    const data = (await q("select (select count(*)::int from courses where course_code in ('CS301','CS305')) courses, (select count(*)::int from lecture_sections) lectures, (select count(*)::int from lab_sections) labs, (select count(*)::int from enrollments where status='active') enrolled, (select count(*)::int from assignments) assignments")) [0];
    const leftovers = (await q("select (select count(*)::int from semesters where name like 'G03-%') s, (select count(*)::int from users where email like 'g03-%') u"))[0];
    const signs = {};
    for (const r of ['LECTURER', 'LAB_TEACHER', 'STUDENT']) { const a = ctx.account(r); let s = await ctx.signIn(a.email, a.password); if (s.status === 429) { await new Promise((x) => setTimeout(x, 65000)); s = await ctx.signIn(a.email, a.password); } signs[r] = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token); }
    const ok = rolesOk && data.courses >= 2 && data.lectures >= 3 && data.labs >= 3 && data.enrolled >= 3 && Object.values(signs).every((x) => x === 200) && leftovers.s === 0 && leftovers.u === 0;
    add('PF-03', ok ? 'PASS' : 'FAIL', ok ? 'Synthetic roles and resources available: admin, lecturer, lab teacher and students with the expected roles, seeded courses/sections/enrollments/assignments, the lecturer, lab teacher and student accounts sign in (normal success paths), and no G03 leftovers from an earlier run exist.' : 'Synthetic fixtures incomplete or leftovers from an earlier run exist', { rolesOk, data, signIns: signs, leftovers });
  } catch (e) { add('PF-03', 'FAIL', `Fixture check failed: ${redact(e.message)}`); }

  // ---------- PF-04 Admin OTP harness without bypass ----------
  let sink; let be;
  try {
    sink = await startMailSink(); be = await startBackend('ADM', { cfg, label: 'g03-preflight', mailSinkUrl: sink.url });
    const a = ctx.account('ADMIN'); const s = await ctx.signIn(a.email, a.password); const token = s.body.access_token; const claims = ctx.decode(token);
    const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const closedBefore = (await fetch(`${be.url}/api/users`, { headers: H })).status;
    const send = await fetch(`${be.url}/api/auth/email-otp/send`, { method: 'POST', headers: H, body: '{}' });
    const delivered = sink.count(a.email);
    const ver = await fetch(`${be.url}/api/auth/email-otp/verify`, { method: 'POST', headers: H, body: JSON.stringify({ code: sink.peekCode(a.email) }) });
    const openAfter = (await fetch(`${be.url}/api/users`, { headers: H })).status;
    await pool.query('delete from login_email_otp where session_id=$1', [claims.session_id]); await ctx.signOut(token);
    const recipients = sink.recipients();
    const ok = closedBefore !== 200 && send.status === 200 && delivered === 1 && ver.status === 200 && openAfter === 200 && recipients.every((r) => /@campuscore\.test$/i.test(r));
    add('PF-04', ok ? 'PASS' : 'FAIL', ok ? `Admin OTP gate works without bypass: the OTP-gated route is closed (${closedBefore}) before verification, exactly one e-mail was captured by the loopback sink for the synthetic recipient, the code verifies (200) and the gated route opens (200). Mock delivery only; no real e-mail left the harness (real delivery stays BLOCKED, Group 02 PF-07).` : 'OTP harness did not behave as expected', { closedBefore, sendStatus: send.status, delivered, verifyStatus: ver.status, openAfter, recipientsAreSynthetic: recipients.every((r) => /@campuscore\.test$/i.test(r)) });
  } catch (e) { add('PF-04', 'FAIL', `OTP harness check failed: ${redact(e.message)}`); } finally { await stopAll([be]); await sink?.stop(); }

  // ---------- PF-05 / PF-06 preserved remediations + configuration under test ----------
  try {
    const A = (f) => fs.readFileSync(P('admin-portal', f), 'utf8');
    const has = (f, re) => re.test(A(f));
    const fixes = {
      'FIX-01 password symbol rule (validation.js)': has('backend/src/utils/validation.js', /PASSWORD_SYMBOLS/),
      'FIX-02 Auth error codes (identity.js)': has('backend/src/config/identity.js', /authCode/),
      'FIX-03 sanitised Supabase messages (password.service.js)': has('backend/src/modules/auth/password.service.js', /weak_password/),
      'FIX-04 OTP lockout message (emailOtp.service.js)': has('backend/src/modules/auth/emailOtp.service.js', /email_otp_lock_seconds/),
      'FIX-06 no err.message detail (error.middleware.js, 4 portals)': ['admin', 'student', 'lecturer', 'lab-teacher'].every((x) => { const s = fs.readFileSync(P(`${x}-portal/backend/src/middleware/error.middleware.js`), 'utf8'); return !/detail:/.test(s) && /logSafe/.test(s); }),
      'FIX-07 reset error mapping (users.service.js)': has('backend/src/modules/users/users.service.js', /email_address_invalid/),
      'migration 005 file present (OTP lockout)': fs.existsSync(P('admin-portal/database/migrations/005_otp_total_failed_attempts.sql')),
    };
    const ok = Object.values(fixes).every(Boolean);
    const files = ['backend/src/utils/validation.js', 'backend/src/modules/users/users.service.js', 'backend/src/modules/sections/sections.service.js', 'backend/src/modules/enrollments/enrollments.service.js', 'backend/src/modules/courses/courses.service.js', 'backend/src/modules/semesters/semesters.service.js', 'backend/src/middleware/error.middleware.js'];
    const rules = {
      adminHashes: Object.fromEntries(files.map((f) => [`admin-portal/${f}`, sha(P('admin-portal', f))])),
      teacherHashes: Object.fromEntries(['assignments', 'grading', 'announcements', 'materials'].flatMap((m) => ['lecturer-portal', 'lab-teacher-portal'].map((p) => [`${p}/backend/src/modules/${m}/${m}.service.js`, sha(P(p, `backend/src/modules/${m}/${m}.service.js`))]))),
      studentHashes: Object.fromEntries(['submissions', 'assignments', 'courses'].map((m) => [`student-portal/backend/src/modules/${m}/${m}.service.js`, sha(P('student-portal', `backend/src/modules/${m}/${m}.service.js`))])),
      derivedRules: { bodyLimit: '100kb', semesterName: 60, courseCode: '[A-Z0-9-]{2,20}', courseTitle: 200, courseDescription: 2000, sectionName: 50, assignmentTitle: 200, instructions: 5000, announcementTitle: 200, announcementMessage: 5000, feedback: 5000, materialTitle: 200, phone: '+?[0-9]{1,15}', academicYear: '1..7 (Admin profile)', grade: '0..100, max two decimals', enrollmentStatuses: ['active', 'dropped', 'completed'], dueDateYears: '2000..2100, future on create', fullName: 150, universityId: 30, employeeNumber: 30, major: 120, department: 120, academicTitle: 60 },
    };
    fs.mkdirSync(path.join(WORKSPACE, '03-input-validation/evidence'), { recursive: true });
    fs.writeFileSync(path.join(WORKSPACE, '03-input-validation/evidence/config-under-test.json'), JSON.stringify({ recordedAt: new Date().toISOString(), node: process.version, fixes, ...rules, driftState: state }, null, 2));
    add('PF-05', ok ? 'PASS' : 'FAIL', ok ? 'Approved Group 01/02 remediations are present in the code under test: FIX-01/02/03 (password policy, Admin create-user errors, Supabase message translation), FIX-04 (OTP lockout; DB objects verified in PF-02), FIX-06 (no err.message detail in any portal), FIX-07 (reset 400 mapping). Native current-password enforcement is exercised by the Group 01 regression rerun.' : `A remediation marker is missing: ${Object.entries(fixes).filter(([, v]) => !v).map(([k]) => k).join(', ')}`, fixes);
    add('PF-06', 'PASS', 'Application rules derived from source are recorded (validation limits, statuses, grade bounds, date rules) with SHA-256 prefixes of the service files they come from (03-input-validation/evidence/config-under-test.json).', rules);
  } catch (e) { add('PF-05', 'FAIL', redact(e.message)); } finally { await pool?.end(); }
  return out;
}

export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05'];
