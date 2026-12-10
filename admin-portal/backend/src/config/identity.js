import { createSupabaseAdmin } from './supabase.js';

export async function createAuthUser(email, password) {
  const { data, error } = await createSupabaseAdmin().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { must_change_password: true },
  });
  if (error) {
    const err = new Error(error.message);
    err.authStatus = error.status;
    err.authCode = error.code; // e.g. weak_password, email_exists: lets callers tell the cases apart
    throw err;
  }
  return data.user.id;
}


export async function sendPasswordResetEmail(email, redirectTo) {
  const { error } = await createSupabaseAdmin().auth.resetPasswordForEmail(email, { redirectTo });
  if (error) {
    const err = new Error(error.message);
    err.authStatus = error.status;
    err.authCode = error.code; // e.g. email_address_invalid
    throw err;
  }
}

export async function deleteAuthUser(authUserId) {
  const { error } = await createSupabaseAdmin().auth.admin.deleteUser(authUserId);
  if (error) throw new Error(`Supabase deleteUser failed: ${error.message}`);
}


export async function setAuthUserBlocked(authUserId, blocked) {
  const { error } = await createSupabaseAdmin().auth.admin.updateUserById(authUserId, {
    ban_duration: blocked ? '876000h' : 'none',
  });
  if (error) throw new Error(`Supabase updateUser failed: ${error.message}`);
}
