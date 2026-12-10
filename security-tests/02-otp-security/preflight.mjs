// Group 02 preflight (Email OTP). Returns [{id, outcome, message, evidence}]. PF-01..PF-05 are hard requirements: any failure aborts live tests.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { WORKSPACE, PROJECT_ROOT } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { loadVerifiedTestConfig, startBackend, stopAll } from '../shared/launch/servers.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { startMailSink } from '../shared/helpers/mail-sink.mjs';
import { redact } from '../shared/helpers/redact.mjs';

const norm = (s) => String(s).replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
const A = path.join(PROJECT_ROOT, 'admin-portal');

export async function preflight() {
  const out = [];
  const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  let cfg; let ctx; let pool; let sink; let be;
  try {
    cfg = loadVerifiedTestConfig(); ctx = testContext(); pool = ctx.pool();
    const prodEnv = envFiles().map(assessEnvFile).filter((f) => f.present);
    const a = ctx.account('ADMIN'); const s = await ctx.signIn(a.email, a.password);
    if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    const ok = prodEnv.every((f) => f.safe === false) && s.status === 200 && /@campuscore\.test$/i.test(a.email);
    add('PF-01', ok ? 'PASS' : 'FAIL', ok ? 'Allowlisted test project (DB, Auth and API share one project ID); every portal .env resolves to production and is never loaded; the synthetic Admin account (@campuscore.test) signs in.' : 'Isolation or synthetic Admin sign-in not verified.',
      { guardVerdictApi: assessTarget(cfg.apiUrl).classification, guardVerdictDb: assessTarget(cfg.env.TEST_DATABASE_URL).classification, adminSignIn: s.status, adminRecipientIsSyntheticDomain: /@campuscore\.test$/i.test(a.email) });
    if (!ok) return out;
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); return out; }

  try {
    // PF-02 schema
    const cols = (await pool.query("select column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema='public' and table_name='login_email_otp' order by ordinal_position")).rows;
    const need = ['session_id', 'auth_user_id', 'code_hash', 'expires_at', 'attempts', 'sends', 'sent_at', 'verified_at'];
    const colsOk = need.every((c) => cols.some((x) => x.column_name === c));
    const rls = (await pool.query("select relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relname='login_email_otp'")).rows[0]?.relrowsecurity === true;
    const priv = (await pool.query("select p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x, has_function_privilege('service_role', p.oid, 'EXECUTE') svc_x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('issue_email_otp','verify_email_otp')")).rows;
    const tblPriv = (await pool.query("select has_table_privilege('anon','public.login_email_otp','SELECT') anon_s, has_table_privilege('authenticated','public.login_email_otp','SELECT') auth_s")).rows[0];
    const fnOk = priv.length === 2 && priv.every((p) => !p.anon_x && !p.auth_x && p.svc_x) && !tblPriv.anon_s && !tblPriv.auth_s;
    const rowsAtStart = Number((await pool.query('select count(*) n from login_email_otp')).rows[0].n);
    add('PF-02', colsOk && rls && fnOk ? 'PASS' : 'FAIL', `login_email_otp columns ${colsOk ? 'complete' : 'INCOMPLETE'}, RLS ${rls ? 'enabled' : 'DISABLED'}, issue/verify functions executable by service_role only: ${fnOk}; table readable by anon/authenticated: ${tblPriv.anon_s || tblPriv.auth_s}.`, { columns: cols, rls, functionPrivileges: priv, tablePrivileges: tblPriv, otpRowsAtStart: rowsAtStart });

    // PF-03: the ORIGINAL definitions (archived before FIX-04) must equal the production snapshot; the CURRENT ones must equal either
    // the production snapshot (baseline) or the approved migration 005 (FIX-04). Anything else is an unexplained difference -> FAIL.
    const snap = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'env-parity/production-snapshot.json'), 'utf8')).functions;
    const migration = fs.readFileSync(path.join(PROJECT_ROOT, 'admin-portal/database/migrations/005_otp_total_failed_attempts.sql'), 'utf8').split('\r\n').join('\n');
    const archiveDir = path.join(WORKSPACE, '08-final-report/archive/original-files-pre-fix04-06-07/db');
    const fromMigration = (name) => { const s = migration.indexOf('CREATE OR REPLACE FUNCTION public.' + name + '('); const e = migration.indexOf('$function$;', migration.indexOf('$function$', s) + 10); return s < 0 || e < 0 ? null : migration.slice(s, e + '$function$'.length); };
    const diffs = []; const constants = {};
    for (const name of ['issue_email_otp', 'verify_email_otp']) {
      const db = (await pool.query('select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=\'public\' and proname=$1', [name])).rows[0]?.d;
      const prod = snap.find((f) => f.schema === 'public' && f.name === name)?.definition;
      let archived = null; try { archived = fs.readFileSync(path.join(archiveDir, name + '.sql'), 'utf8').replace(/;\s*$/, ''); } catch { /* absent */ }
      const mig = fromMigration(name);
      const baseline = !!db && !!prod && norm(db) === norm(prod);
      const fix04 = !!db && !!mig && norm(db) === norm(mig);
      const originalIsProduction = !!archived && !!prod && norm(archived) === norm(prod);
      if (!(baseline || fix04) || !originalIsProduction) diffs.push(name);
      constants[name] = { state: baseline ? 'production baseline' : fix04 ? 'FIX-04 (migration 005)' : 'UNEXPLAINED', archivedOriginalEqualsProductionSnapshot: originalIsProduction, sha256_16: db ? crypto.createHash('sha256').update(norm(db)).digest('hex').slice(0, 16) : null };
      if (name === 'issue_email_otp') Object.assign(constants[name], { expiryInterval: /INTERVAL '5 minutes'/.test(db), maxSends: /sends < 5/.test(db), resendGap: /INTERVAL '60 seconds'/.test(db), rowAttemptsResetOnResend: /attempts = 0/.test(db), refusesWhileLocked: /login_email_otp_lockout/.test(db) });
      else Object.assign(constants[name], { rowMaxAttempts: /attempts < 5/.test(db), checksExpiry: /expires_at > NOW\(\)/.test(db), singleUse: /verified_at IS NULL/.test(db), userLevelLockAfter5Failures: /failed_attempts \+ 1 >= 5/.test(db), cooldown15Minutes: /INTERVAL '15 minutes'/.test(db), serialisedByRowLock: /FOR UPDATE/.test(db) });
    }
    const lockTable = (await pool.query("select c.relrowsecurity rls, has_table_privilege('anon','public.login_email_otp_lockout','SELECT') anon_s, has_table_privilege('authenticated','public.login_email_otp_lockout','SELECT') auth_s from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='login_email_otp_lockout'")).rows[0];
    const lockFn = (await pool.query("select has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='email_otp_lock_seconds'")).rows[0];
    constants.lockoutObjects = { tableRls: lockTable?.rls, tableReadableByClients: !!(lockTable?.anon_s || lockTable?.auth_s), lockSecondsFunctionServiceRoleOnly: !!lockFn && !lockFn.a && !lockFn.u && lockFn.s };
    const isFix04 = constants.verify_email_otp.state.startsWith('FIX-04');
    const limitsOk = constants.issue_email_otp.expiryInterval && constants.issue_email_otp.maxSends && constants.issue_email_otp.resendGap && constants.verify_email_otp.rowMaxAttempts
      && (!isFix04 || (constants.verify_email_otp.userLevelLockAfter5Failures && constants.verify_email_otp.cooldown15Minutes && constants.verify_email_otp.serialisedByRowLock && constants.lockoutObjects.tableRls && !constants.lockoutObjects.tableReadableByClients && constants.lockoutObjects.lockSecondsFunctionServiceRoleOnly));
    add('PF-03', diffs.length === 0 && limitsOk ? 'PASS' : 'FAIL', diffs.length === 0 && limitsOk ? 'OTP function definitions are explained: the originals equal the production snapshot and the current ones are ' + (isFix04 ? 'the approved FIX-04 migration 005 (cumulative per-user failure counter, 15-minute cooldown, row-lock serialised, lockout table RLS-protected)' : 'unchanged production definitions') + '; limits found: expiry 5 min, max 5 sends, 60 s resend gap, max 5 failed attempts.' : 'OTP function definitions differ unexpectedly or limits not found: ' + diffs.join(', '), constants);
  } catch (e) { add('PF-02', 'FAIL', `Schema/function checks failed: ${redact(e.message)}`); }

  // PF-04 egress guard: every OTP provider host is refused, only the loopback sink answers
  try {
    sink = await startMailSink();
    const guard = pathToFileURL(path.join(WORKSPACE, 'shared/launch/egress-guard.mjs')).href;
    const log = path.join(WORKSPACE, '.runtime', 'g02-pf04-egress.log'); fs.rmSync(log, { force: true });
    const code = `const hosts=['https://api.mailjet.com/v3.1/send','https://api.brevo.com/v3/smtp/email','https://example.org/'];
const res={};for(const u of hosts){try{await fetch(u,{method:'POST',signal:AbortSignal.timeout(5000)});res[u]='REACHED'}catch(e){res[u]=String(e.cause?.code||e.code||e.message)}}
try{const r=await fetch('https://api.resend.com/emails',{method:'POST',body:JSON.stringify({to:['guard.check@campuscore.test'],subject:'guard',text:'no code here'})});res.resend='sink:'+r.status}catch(e){res.resend='ERR:'+e.message}
console.log(JSON.stringify(res));`;
    // async spawn: the sink lives in THIS process, so the event loop must stay free (spawnSync would deadlock)
    const r = await new Promise((resolve) => { const c = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, NODE_OPTIONS: `--import=${guard}`, SECURITY_EGRESS_ALLOW: cfg.egressAllow.join(','), SECURITY_EGRESS_LOG: log, SECURITY_MAIL_SINK_URL: sink.url } }); let stdout = ''; let stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; }); const k = setTimeout(() => c.kill(), 40000); c.on('close', (status) => { clearTimeout(k); resolve({ status, stdout, stderr }); }); });
    const res = JSON.parse(r.stdout.trim().split('\n').pop() || JSON.stringify({ error: `${r.status} ${String(r.stderr).slice(0, 300)}` }));
    const refused = Object.entries(res).filter(([k]) => k.startsWith('https://')).every(([, v]) => /EGRESS_BLOCKED/.test(v));
    const viaSink = res.resend === 'sink:200' && sink.count('guard.check@campuscore.test') === 1;
    add('PF-04', refused && viaSink ? 'PASS' : 'FAIL', refused && viaSink ? 'With the guard active, Mailjet/Brevo/other hosts are refused (EGRESS_BLOCKED, no socket opened) and the Resend provider call is answered only by the loopback sink.' : `Guard/sink check failed: ${JSON.stringify(res)}`, { results: res, sinkMessagesForProbe: sink.count('guard.check@campuscore.test') });
    sink.reset();
  } catch (e) { add('PF-04', 'FAIL', redact(e.message)); }

  // PF-05 round trip: real Admin backend -> real issue_email_otp -> provider call -> loopback sink
  try {
    if (!sink) sink = await startMailSink();
    be = await startBackend('ADM', { cfg, label: 'g02-preflight', mailSinkUrl: sink.url });
    const a = ctx.account('ADMIN'); const s = await ctx.signIn(a.email, a.password);
    const claims = ctx.decode(s.body.access_token);
    const send = await fetch(`${be.url}/api/auth/email-otp/send`, { method: 'POST', headers: { Authorization: `Bearer ${s.body.access_token}`, 'content-type': 'application/json' }, body: '{}' });
    const meta = sink.meta(a.email);
    const row = (await pool.query('select attempts, sends, expires_at - sent_at as ttl from login_email_otp where session_id=$1', [claims.session_id])).rows[0];
    await pool.query('delete from login_email_otp where session_id=$1', [claims.session_id]);
    await ctx.signOut(s.body.access_token);
    const recipients = sink.recipients();
    const ok = send.status === 200 && meta.length === 1 && meta[0].templateOk && meta[0].hasSixDigitCode && meta[0].subject === 'CampusCore Login Verification' && recipients.every((r) => /@campuscore\.test$/i.test(r)) && row?.sends === 1;
    add('PF-05', ok ? 'PASS' : 'FAIL', ok ? 'Round trip verified: POST /api/auth/email-otp/send -> 200, exactly one message captured by the loopback sink for the synthetic recipient (subject and template as in the application, six-digit code present, never stored). MOCK delivery: provider API stubbed at the fetch boundary; real e-mail delivery is NOT verified (see PF-07).' : `Round trip failed: send=${send.status} messages=${meta.length}`, { sendStatus: send.status, captured: meta.map(({ subject, templateOk, hasSixDigitCode }) => ({ subject, templateOk, hasSixDigitCode })), recipientsAllSynthetic: recipients.every((r) => /@campuscore\.test$/i.test(r)), rowSends: row?.sends, delivery: 'MOCK (loopback sink)' });
    sink.reset();
  } catch (e) { add('PF-05', 'FAIL', `Mail-capture round trip failed: ${redact(e.message)}`); } finally { await stopAll([be]); await sink?.stop(); }

  // PF-06 configuration under test record
  try {
    const req = createRequire(path.join(WORKSPACE, 'package.json'));
    const ver = (m) => { try { return req(`${m}/package.json`).version; } catch { return 'n/a'; } };
    const files = ['backend/src/modules/auth/emailOtp.routes.js', 'backend/src/modules/auth/emailOtp.service.js', 'backend/src/modules/auth/email.service.js', 'backend/src/middleware/emailOtp.middleware.js', 'backend/src/app.js', 'backend/src/utils/validation.js', 'backend/src/modules/auth/password.service.js', 'backend/src/config/identity.js', 'backend/src/modules/users/users.service.js', 'backend/src/middleware/error.middleware.js', 'src/components/EmailVerification.jsx', 'src/context/AuthContext.jsx'];
    const hashes = Object.fromEntries(files.map((f) => [`admin-portal/${f}`, sha(path.join(A, f))]));
    const has = (f, re) => re.test(fs.readFileSync(path.join(A, f), 'utf8'));
    const fixes = {
      'FIX-01 symbol rule (validation.js)': has('backend/src/utils/validation.js', /PASSWORD_SYMBOLS/),
      'FIX-02 authCode (identity.js)': has('backend/src/config/identity.js', /authCode/),
      'FIX-03 sanitised Supabase messages (password.service.js)': has('backend/src/modules/auth/password.service.js', /weak_password/),
      'FIX-04 lockout message (emailOtp.service.js)': has('backend/src/modules/auth/emailOtp.service.js', /email_otp_lock_seconds/),
      'FIX-06 no err.message detail (error.middleware.js, 4 portals)': ['admin', 'student', 'lecturer', 'lab-teacher'].every((x) => { const s = fs.readFileSync(path.join(PROJECT_ROOT, x + '-portal/backend/src/middleware/error.middleware.js'), 'utf8'); return !/detail:/.test(s) && /logSafe/.test(s); }),
      'FIX-07 reset error mapping (users.service.js)': has('backend/src/modules/users/users.service.js', /email_address_invalid/),
    };
    const apiRoutes = fs.readFileSync(path.join(A, 'backend/src/app.js'), 'utf8');
    const doc = { recordedAt: new Date().toISOString(), node: process.version, packages: { vitest: ver('vitest'), supertest: ver('supertest'), '@playwright/test': ver('@playwright/test'), pg: ver('pg') }, applicationFileSha256_16: hashes, group01Fixes: fixes, authSettingsUnderTest: 'Require current password ON, Confirm email OFF, min length 10 + lower/upper/digit/symbol (verified in env-parity/auth-probe-3-test-require-current-password-ON.json and PARITY-REPORT.md)', otpConstants: { expiryMinutes: 5, maxAttempts: 5, maxSends: 5, resendGapSeconds: 60, routeLimiter: '15 requests / 15 min / user (express-rate-limit, per backend instance, shared by send and verify)' }, otpRoutesMounted: /email-otp/.test(apiRoutes), mailDelivery: 'MOCK: loopback sink (provider API stubbed at the fetch boundary by the harness); application source unchanged' };
    fs.writeFileSync(path.join(WORKSPACE, '02-otp-security', 'evidence', 'config-under-test.json'), JSON.stringify(doc, null, 2));
    add('PF-06', Object.values(fixes).every(Boolean) && doc.otpRoutesMounted ? 'PASS' : 'FAIL', 'Configuration under test recorded (application file hashes, FIX-01/02/03/04/06/07 present, package versions, OTP constants, DB migration 005).', doc);
  } catch (e) { add('PF-06', 'FAIL', redact(e.message)); }
  await pool?.end();
  return out;
}

export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05'];
