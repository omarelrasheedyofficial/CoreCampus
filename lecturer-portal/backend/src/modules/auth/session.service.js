import { createSupabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../middleware/error.middleware.js';

export async function checkSessionActivity(authUserId, sessionId) {
  const supabase = createSupabaseAdmin();

  const { data, error } = await supabase.rpc('check_session_activity', {
    p_session_id: sessionId,
    p_user_id: authUserId,
  });

  if (error) {
    console.error('[Session] RPC error:', error.message);
    throw new AppError('Unable to validate session.', 503);
  }

  if (data !== true) {
    throw new AppError('Session expired. Please log in again.', 401);
  }
}
