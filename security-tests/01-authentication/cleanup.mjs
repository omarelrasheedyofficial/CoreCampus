// Removes ONLY test-generated audit rows from the verified TEST database (rows created since the run started).
// The test project receives no other traffic, so the time window identifies rows produced by this run.
import { testContext } from '../shared/helpers/supa.mjs';
import { assertSafeTarget } from '../shared/config/guard.mjs';

export async function cleanup(startIso) {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  const pool = ctx.pool();
  try {
    await pool.query("delete from login_email_otp_lockout where auth_user_id in (select auth_user_id from users where lower(email)=lower($1))", [ctx.account('ADMIN').email]).catch(() => {});
    const byType = (await pool.query('select event_type, count(*)::int n from audit_logs where created_at >= $1 group by 1 order by 1', [startIso])).rows;
    const del = await pool.query('delete from audit_logs where created_at >= $1', [startIso]);
    // account state check: seeded passwords still work for the mutated account
    const s = await ctx.signIn('student2@campuscore.test', ctx.sharedPassword);
    if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    return { auditRowsDeleted: del.rowCount, auditRowsByType: byType, mutatedAccountPasswordRestored: s.status === 200 };
  } finally { await pool.end(); }
}
