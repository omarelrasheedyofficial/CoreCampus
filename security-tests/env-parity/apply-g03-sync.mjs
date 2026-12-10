// Applies g03-proposal/g03-sync-proposal.sql (S1 widen varchars, S2 SET NOT NULL) to the VERIFIED TEST project only.
// node env-parity/apply-g03-sync.mjs            (dry-run: executes, then ROLLBACK)
// node env-parity/apply-g03-sync.mjs --apply    (dry-run first, then commits)
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { assessTarget } from '../shared/config/guard.mjs';

const apply = process.argv.includes('--apply');
const cfg = loadVerifiedTestConfig(); // fail closed: guard + preflight identity
const url = cfg.env.TEST_DATABASE_URL;
const verdict = assessTarget(url);
if (verdict.kind === 'production' || verdict.allowed === false) throw new Error('Target is not an allowed test database: ' + JSON.stringify({ kind: verdict.kind }));
const raw = fs.readFileSync(path.join(WORKSPACE, 'env-parity', 'g03-proposal', 'g03-sync-proposal.sql'), 'utf8');
const stripped = raw.replace(/--.*$/gm, '');
const statements = stripped.replace(/\b(BEGIN|COMMIT);/gi, '').split(';').map((s) => s.trim()).filter(Boolean);
const forbidden = statements.filter((s) => !/^ALTER TABLE \w+\s+ALTER COLUMN \w+\s+(TYPE varchar\(\d+\)|SET NOT NULL)$/i.test(s));
if (forbidden.length) throw new Error('Unexpected statement(s) in the proposal: ' + forbidden.join(' | '));

const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 1 });
const c = await pool.connect();
const log = { mode: apply ? 'apply' : 'dry-run', statements: statements.length };
const state = async () => (await c.query(`select table_name, column_name, character_maximum_length len, is_nullable from information_schema.columns where table_schema='public' and ((table_name, column_name) in (
  ('announcements','title'),('assignments','title'),('assignments','assignment_type'),('course_materials','title'),('courses','course_code'),('courses','title'),('lab_sections','section_name'),('lecture_sections','section_name'),('semesters','name'),('staff','employee_number'),('staff','department'),('staff','academic_title'),('students','university_id'),('students','major'),('users','full_name'),('roles','role_name'),('lecture_sections','lecturer_staff_id'),('lab_sections','lab_teacher_staff_id'))) order by 1,2`)).rows;
try {
  log.target = (await c.query('select current_database() db, (select count(*)::int from public.users) users')).rows[0];
  log.nullStaff = (await c.query('select (select count(*)::int from lecture_sections where lecturer_staff_id is null) lec, (select count(*)::int from lab_sections where lab_teacher_staff_id is null) lab')).rows[0];
  if (log.nullStaff.lec || log.nullStaff.lab) throw new Error('NULL staff rows exist; S2 would fail: ' + JSON.stringify(log.nullStaff));
  log.before = await state();
  for (const phase of apply ? ['dry-run', 'apply'] : ['dry-run']) {
    await c.query('BEGIN');
    for (const s of statements) await c.query(s);
    log[phase + 'After'] = await state();
    await c.query(phase === 'apply' ? 'COMMIT' : 'ROLLBACK');
  }
  log.final = await state();
  log.ok = true;
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  log.ok = false; log.error = String(e.message).slice(0, 300);
} finally { c.release(); await pool.end(); }
fs.writeFileSync(path.join(WORKSPACE, 'env-parity', apply ? 'g03-sync-apply-log.json' : 'g03-sync-dryrun-log.json'), JSON.stringify(log, null, 2));
console.log(JSON.stringify({ mode: log.mode, ok: log.ok, error: log.error, db: log.target?.db, nullStaff: log.nullStaff, changedByDryRun: log.ok ? log.before.filter((b, i) => (log['dry-runAfter'][i].len !== b.len) || (log['dry-runAfter'][i].is_nullable !== b.is_nullable)).length : null, finalDiffersFromBefore: log.ok ? log.final.filter((f, i) => f.len !== log.before[i].len || f.is_nullable !== log.before[i].is_nullable).length : null }));
process.exit(log.ok ? 0 : 1);
