// Per-test fixture: a fresh Admin backend (own route limiter) + loopback mail sink + OTP harness. Torn down (and its OTP rows removed) after use.
import { startBackend, stopAll, loadVerifiedTestConfig } from '../launch/servers.mjs';
import { testContext } from './supa.mjs';
import { startMailSink } from './mail-sink.mjs';
import { otpHarness } from './admin-otp.mjs';

export const shared = { ctx: null, cfg: null, pool: null };
export function sharedInit() {
  if (!shared.ctx) { shared.ctx = testContext(); shared.cfg = loadVerifiedTestConfig(); shared.pool = shared.ctx.pool(); }
  return shared;
}
export async function sharedClose() { await shared.pool?.end(); shared.pool = null; shared.ctx = null; }

/** Runs fn(h) with a fresh backend + sink; always cleans this run's OTP rows and sessions. */
export async function withOtp(label, fn, opts = {}) {
  const { ctx, cfg, pool } = sharedInit();
  const sink = await startMailSink();
  let be; let h;
  await pool.query('delete from login_email_otp_lockout where auth_user_id in (select auth_user_id from users where lower(email)=lower($1))', [ctx.account('ADMIN').email]); // no stale cooldown from an earlier run
  try {
    be = await startBackend('ADM', { cfg, label: `g02-${label}`, mailSinkUrl: sink.url, nodeEnv: opts.nodeEnv });
    h = otpHarness({ ctx, pool, sink, backend: be, account: ctx.account('ADMIN') });
    return await fn(h);
  } finally {
    await h?.finish();
    await stopAll([be]);
    await sink.stop();
  }
}
