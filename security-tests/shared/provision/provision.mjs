// Test-only provisioning of the ISOLATED test Supabase project. Never reads portal .env files for targets.
// Usage: node shared/provision/provision.mjs [--dry-run]
// Steps: verify target (fail closed) -> apply migrations -> create synthetic Auth users -> seed data -> private buckets.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { WORKSPACE, PROJECT_ROOT } from '../config/paths.mjs';
import { parseEnvFile, assertSafeTarget, urlIdentity } from '../config/guard.mjs';
import { redact } from '../helpers/redact.mjs';
import { USERS, SEMESTERS, COURSES, ASSIGNMENTS, ANNOUNCEMENTS, ENROLLMENTS } from '../../fixtures/seed-data.mjs';

const dry = process.argv.includes('--dry-run');
const envPath = path.join(WORKSPACE, '.env');
const env = parseEnvFile(envPath) ?? {};
const need = ['TEST_DATABASE_URL', 'TEST_SUPABASE_URL', 'TEST_SUPABASE_SERVICE_ROLE_KEY'];
for (const k of need) if (!env[k]) { console.error(`Missing ${k} in security-tests/.env`); process.exit(2); }

// 1. Fail-closed target verification, and both URLs must be the SAME project.
const allowlist = (env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
assertSafeTarget(env.TEST_DATABASE_URL, { allowlist });
assertSafeTarget(env.TEST_SUPABASE_URL, { allowlist });
const dbRef = urlIdentity(env.TEST_DATABASE_URL).ref;
const apiRef = urlIdentity(env.TEST_SUPABASE_URL).ref;
if (!dbRef || dbRef !== apiRef) { console.error('TEST_DATABASE_URL and TEST_SUPABASE_URL are not the same project; refusing.'); process.exit(2); }
console.log('target verified: isolated test project (not production)');
if (dry) { console.log('dry-run: stopping before any write'); process.exit(0); }

const API = env.TEST_SUPABASE_URL.replace(/\/+$/, '');
const SECRET = env.TEST_SUPABASE_SERVICE_ROLE_KEY;
const authHeaders = { apikey: SECRET, 'Content-Type': 'application/json', ...(SECRET.startsWith('eyJ') ? { Authorization: `Bearer ${SECRET}` } : {}) };

// Shared password for all synthetic accounts: generated once, stored only in the git-ignored .env.
let password = env.TEST_SEED_PASSWORD;
if (!password) {
  password = crypto.randomBytes(15).toString('base64url') + 'aA1!';
  fs.appendFileSync(envPath, `\nTEST_SEED_PASSWORD=${password}\n`);
}
const ROLE_ACCOUNTS = {
  ADMIN: 'admin@campuscore.test', LECTURER: 'k.mostafa@campuscore.test', LAB_TEACHER: 'o.fathy@campuscore.test', STUDENT: 'student1@campuscore.test',
};
let envText = fs.readFileSync(envPath, 'utf8');
for (const [role, email] of Object.entries(ROLE_ACCOUNTS)) {
  for (const [suffix, val] of [['EMAIL', email], ['PASSWORD', password]]) {
    const re = new RegExp(`^TEST_${role}_${suffix}=.*$`, 'm');
    envText = re.test(envText) ? envText.replace(re, `TEST_${role}_${suffix}=${val}`) : `${envText.trimEnd()}\nTEST_${role}_${suffix}=${val}\n`;
  }
}
fs.writeFileSync(envPath, envText);

const pool = new pg.Pool({ connectionString: env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 2 });
const log = (s) => console.log(redact(s));

async function migrate() {
  const dir = path.join(PROJECT_ROOT, 'admin-portal', 'database', 'migrations'); // read-only source (identical in all 4 portals)
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()); ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;');
  const applied = new Set((await pool.query('SELECT filename FROM schema_migrations')).rows.map((r) => r.filename));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (applied.has(f)) { log(`  skip   ${f}`); continue; }
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await c.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [f]); await c.query('COMMIT'); log(`  apply  ${f}`);
    } catch (e) { await c.query('ROLLBACK'); throw new Error(`Migration ${f} failed: ${e.message}`); } finally { c.release(); }
  }
}

async function authUsers() {
  const existing = new Map();
  for (let page = 1; ; page++) {
    const r = await fetch(`${API}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: authHeaders });
    if (!r.ok) throw new Error(`list users failed: HTTP ${r.status}`);
    const { users = [] } = await r.json();
    users.forEach((u) => existing.set(u.email.toLowerCase(), u.id));
    if (users.length < 200) break;
  }
  const ids = new Map();
  for (const u of USERS) {
    const email = u.email.toLowerCase();
    if (existing.has(email)) { ids.set(email, existing.get(email)); continue; }
    const r = await fetch(`${API}/auth/v1/admin/users`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ email, password, email_confirm: true }) });
    if (!r.ok) throw new Error(`create user failed (${email}): HTTP ${r.status} ${redact(await r.text()).slice(0, 200)}`);
    ids.set(email, (await r.json()).id);
  }
  log(`  auth   ${ids.size} synthetic users ready`);
  return ids;
}

async function oneOrGet(c, ins, insP, sel, selP) {
  const i = await c.query(ins, insP);
  if (i.rows[0]) return Object.values(i.rows[0])[0];
  return Object.values((await c.query(sel, selP)).rows[0])[0];
}

async function seed(authIds) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const roleIds = new Map((await c.query('SELECT role_id, role_name FROM roles')).rows.map((r) => [r.role_name, r.role_id]));
    const staffIds = new Map(), studentIds = new Map(), semIds = new Map(), courseIds = new Map(), lec = new Map(), lab = new Map();
    for (const u of USERS) {
      const uid = await oneOrGet(c, 'INSERT INTO users (auth_user_id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id', [authIds.get(u.email), u.fullName, u.email], 'SELECT user_id FROM users WHERE lower(email)=lower($1)', [u.email]);
      for (const r of u.roles) await c.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [uid, roleIds.get(r)]);
      if (u.staff) staffIds.set(u.email, await oneOrGet(c, 'INSERT INTO staff (user_id, employee_number, department, academic_title) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING staff_id', [uid, u.staff.employeeNumber, u.staff.department, u.staff.academicTitle], 'SELECT staff_id FROM staff WHERE user_id=$1', [uid]));
      if (u.student) studentIds.set(u.email, await oneOrGet(c, 'INSERT INTO students (user_id, university_id, major, academic_year) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING student_id', [uid, u.student.universityId, u.student.major, u.student.academicYear], 'SELECT student_id FROM students WHERE user_id=$1', [uid]));
    }
    for (const s of SEMESTERS) semIds.set(s.name, await oneOrGet(c, 'INSERT INTO semesters (name, start_date, end_date) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING semester_id', [s.name, s.startDate, s.endDate], 'SELECT semester_id FROM semesters WHERE name=$1', [s.name]));
    for (const co of COURSES) {
      const sid = semIds.get(co.semester); const key = `${co.semester}|${co.code}`;
      const cid = await oneOrGet(c, 'INSERT INTO courses (semester_id, course_code, title, description) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING course_id', [sid, co.code, co.title, co.description], 'SELECT course_id FROM courses WHERE semester_id=$1 AND course_code=$2', [sid, co.code]);
      courseIds.set(key, cid);
      for (const [n, em] of Object.entries(co.lectures)) lec.set(`${key}|${n}`, await oneOrGet(c, 'INSERT INTO lecture_sections (course_id, lecturer_staff_id, section_name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING lecture_section_id', [cid, staffIds.get(em), n], 'SELECT lecture_section_id FROM lecture_sections WHERE course_id=$1 AND section_name=$2', [cid, n]));
      for (const [n, em] of Object.entries(co.labs)) lab.set(`${key}|${n}`, await oneOrGet(c, 'INSERT INTO lab_sections (course_id, lab_teacher_staff_id, section_name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING lab_section_id', [cid, staffIds.get(em), n], 'SELECT lab_section_id FROM lab_sections WHERE course_id=$1 AND section_name=$2', [cid, n]));
    }
    for (const e of ENROLLMENTS) {
      const key = `${e.semester}|${e.course}`;
      await c.query('INSERT INTO enrollments (student_id, course_id, lecture_section_id, lab_section_id, status) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [studentIds.get(e.student), courseIds.get(key), lec.get(`${key}|${e.lecture}`), e.lab ? lab.get(`${key}|${e.lab}`) : null, e.status ?? 'active']);
    }
    for (const a of ASSIGNMENTS) {
      const key = `${a.semester}|${a.course}`; const sec = (a.type === 'lab' ? lab : lec).get(`${key}|${a.section}`);
      await c.query(`INSERT INTO assignments (course_id, lecture_section_id, lab_section_id, created_by, title, instructions, assignment_type, due_at)
        SELECT $1::int,$2::int,$3::int,$4::int,$5::text,$6::text,$7::text, date_trunc('hour', now()) + make_interval(days => $8::int)
        WHERE NOT EXISTS (SELECT 1 FROM assignments WHERE course_id=$1::int AND title=$5::text)`,
      [courseIds.get(key), a.type === 'lecture' ? sec : null, a.type === 'lab' ? sec : null, staffIds.get(a.createdBy), a.title, a.instructions, a.type, a.dueInDays]);
    }
    for (const n of ANNOUNCEMENTS) {
      const key = `${n.semester}|${n.course}`;
      await c.query(`INSERT INTO announcements (course_id, lecture_section_id, lab_section_id, posted_by, title, message)
        SELECT $1::int,$2::int,$3::int,$4::int,$5::text,$6::text WHERE NOT EXISTS (SELECT 1 FROM announcements WHERE course_id=$1::int AND title=$5::text)`,
      [courseIds.get(key), n.lectureSection ? lec.get(`${key}|${n.lectureSection}`) : null, n.labSection ? lab.get(`${key}|${n.labSection}`) : null, staffIds.get(n.postedBy), n.title, n.message]);
    }
    await c.query('COMMIT'); log('  data   users, roles, semesters, courses, sections, enrollments, assignments, announcements');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

async function buckets() {
  for (const id of [env.TEST_MATERIALS_BUCKET || 'course-materials', env.TEST_SUBMISSIONS_BUCKET || 'student-submissions']) {
    const r = await fetch(`${API}/storage/v1/bucket`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ id, name: id, public: false, allowed_mime_types: ['application/pdf'], file_size_limit: 10 * 1024 * 1024 }) });
    const body = r.ok ? '' : await r.text();
    if (r.ok) log(`  bucket created ${id} (private, PDF only)`);
    else if (/already exists|Duplicate/i.test(body)) log(`  bucket exists  ${id}`);
    else throw new Error(`bucket ${id}: HTTP ${r.status} ${redact(body).slice(0, 200)}`);
  }
}

try { await migrate(); const ids = await authUsers(); await seed(ids); await buckets(); console.log('Provisioning complete (test project only).'); }
catch (e) { console.error(`Provisioning failed: ${redact(e.message)}`); process.exitCode = 1; }
finally { await pool.end(); }
