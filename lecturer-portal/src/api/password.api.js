import { apiRequest } from './client.js';
import { supabase } from './supabaseClient.js';

export const changePassword = (body) => apiRequest('/auth/password', { method: 'POST', body });

export async function requestPasswordResetEmail(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (error?.status === 429) throw new Error('Too many requests. Please wait a few minutes and try again.');
  if (error && (error.name === 'AuthRetryableFetchError' || error.status === 0)) {
    throw new Error('Cannot reach the sign-in service. Please try again.');
  }
}

export function passwordProblem(pw) {
  // Same symbol set Supabase Auth accepts when "symbols" is a required password character class.
  const symbols = /[!@#$%^&*()_+\-=[\]{};':"\\|<>?,./`~]/;
  if (pw.length < 10 || pw.length > 72) return 'The new password must be 10–72 characters long.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw) || !symbols.test(pw)) {
    return 'The new password must include an upper-case letter, a lower-case letter, a digit and a symbol (for example ! @ # $ %).';
  }
  return '';
}
