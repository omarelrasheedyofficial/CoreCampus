import { createClient } from '@supabase/supabase-js';
import { env } from '../../config/env.js';
import { AUDIT_EVENTS, logAuditEvent } from '../../config/audit.js';
import { createSupabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../middleware/error.middleware.js';
import { PASSWORD_REQUIREMENTS_MESSAGE, requiredPassword } from '../../utils/validation.js';

const EMAIL_LINK_WINDOW_SECONDS = 15 * 60;
const EMAIL_LINK_METHODS = new Set(['recovery', 'otp']);

function openedFromRecentEmailLink(amr = []) {
  const now = Date.now() / 1000;
  return amr.some((entry) => EMAIL_LINK_METHODS.has(entry?.method) && now - Number(entry.timestamp) <= EMAIL_LINK_WINDOW_SECONDS);
}

async function passwordMatches(email, password) {
  const client = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.status === 429) throw new AppError('Too many attempts. Please wait a few minutes and try again.', 429);
    if (error.code === 'invalid_credentials' || error.status === 400) return false;
    throw new Error(`Supabase sign-in check failed: ${error.message}`);
  }
  await client.auth.signOut({ scope: 'local' }).catch(() => {});
  return true;
}

export async function changePassword(user, identity, body = {}) {
  const newPassword = requiredPassword(body.newPassword);
  const viaEmailLink = openedFromRecentEmailLink(identity.amr);

  if (!viaEmailLink) {
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!current) throw new AppError('Enter your current password.', 400);
    if (current === newPassword) throw new AppError('Choose a new password that is different from your current one.', 400);
    if (!(await passwordMatches(identity.email, current))) throw new AppError('Your current password is incorrect.', 400);
  }

  const { error } = await createSupabaseAdmin().auth.admin.updateUserById(identity.authUserId, {
    password: newPassword,
    app_metadata: { must_change_password: false },
  });
  if (error) {
    // Sanitised diagnostics for operators (error code/status and the character classes Auth reported); no raw message, no password.
    console.warn('[auth] password update rejected by Supabase:', JSON.stringify({ code: error.code ?? null, status: error.status ?? null, reasons: error.weak_password?.reasons ?? undefined }));
    if (error.code === 'weak_password') throw new AppError(PASSWORD_REQUIREMENTS_MESSAGE, 400);
    if (error.code === 'same_password') throw new AppError('Choose a new password that is different from your current one.', 400);
    if (error.status === 422) throw new AppError('Your new password could not be accepted. Choose a different password that meets the requirements.', 400);
    throw new Error(`Supabase password update failed: ${error.message}`);
  }

  logAuditEvent({
    userId: user.userId,
    eventType: AUDIT_EVENTS.PASSWORD_CHANGED,
    entityType: 'user',
    entityId: user.userId,
    details: { method: viaEmailLink ? 'email_link' : 'current_password' },
  });
}
