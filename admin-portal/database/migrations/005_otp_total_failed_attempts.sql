-- 005: FIX-04. Cumulative failed e-mail OTP attempts per user with a cooldown.
-- Before: login_email_otp.attempts was reset to 0 by every resend, so one session could make 5 sends x 5 attempts = 25 guesses,
--         and a new sign-in (new session) started a fresh counter.
-- After:  at most 5 INCORRECT codes per user per rolling 15-minute window, across resends and across sessions. The 5th failure
--         locks OTP verification and sending for 15 minutes; afterwards the counter starts again. A correct code clears the counter.
-- Unchanged: max 5 sends per session, 60-second resend gap, 5-minute expiry, single use, function signatures and return types.
-- Requires public.login_email_otp (created out of band in production; not part of migrations 001-004).
-- Apply: psql -f 005_otp_total_failed_attempts.sql   (rollback: security-tests/fixes/fix04-rollback.sql)

CREATE TABLE IF NOT EXISTS public.login_email_otp_lockout (
    auth_user_id      uuid PRIMARY KEY,
    failed_attempts   integer      NOT NULL DEFAULT 0,
    window_started_at timestamptz  NOT NULL DEFAULT now(),
    locked_until      timestamptz
);
ALTER TABLE public.login_email_otp_lockout ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.login_email_otp_lockout FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.login_email_otp_lockout TO service_role;

CREATE OR REPLACE FUNCTION public.issue_email_otp(p_session uuid, p_user uuid, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- No new code while the user is locked out (the cooldown must not be bypassed by requesting more e-mails)
    IF EXISTS (SELECT 1 FROM public.login_email_otp_lockout
               WHERE auth_user_id = p_user AND locked_until > NOW()) THEN
        RETURN FALSE;
    END IF;

    INSERT INTO public.login_email_otp (
        session_id, auth_user_id, code_hash,
        expires_at
    )
    VALUES (
        p_session, p_user, p_hash,
        NOW() + INTERVAL '5 minutes'
    )
    ON CONFLICT (session_id) DO UPDATE SET
        code_hash = EXCLUDED.code_hash,
        expires_at = EXCLUDED.expires_at,
        attempts = 0,
        sent_at = NOW(),
        sends = login_email_otp.sends + 1
    WHERE login_email_otp.auth_user_id = p_user
      AND login_email_otp.verified_at IS NULL
      AND login_email_otp.sends < 5
      AND login_email_otp.sent_at
          <= NOW() - INTERVAL '60 seconds';

    RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.verify_email_otp(p_session uuid, p_user uuid, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
DECLARE
    success BOOLEAN;
    v_locked_until timestamptz;
    v_window timestamptz;
BEGIN
    INSERT INTO public.login_email_otp_lockout (auth_user_id)
    VALUES (p_user)
    ON CONFLICT (auth_user_id) DO NOTHING;

    -- Row lock: concurrent verifications for one user are serialised, so the limit cannot be exceeded by racing requests
    SELECT locked_until, window_started_at INTO v_locked_until, v_window
    FROM public.login_email_otp_lockout
    WHERE auth_user_id = p_user
    FOR UPDATE;

    IF v_locked_until IS NOT NULL AND v_locked_until > NOW() THEN
        RETURN FALSE;
    END IF;

    IF v_locked_until IS NOT NULL OR v_window < NOW() - INTERVAL '15 minutes' THEN
        UPDATE public.login_email_otp_lockout
        SET failed_attempts = 0, window_started_at = NOW(), locked_until = NULL
        WHERE auth_user_id = p_user;
    END IF;

    UPDATE public.login_email_otp
    SET attempts = attempts + 1,
        verified_at = CASE
            WHEN code_hash = p_hash THEN NOW()
            ELSE NULL
        END
    WHERE session_id = p_session
      AND auth_user_id = p_user
      AND verified_at IS NULL
      AND expires_at > NOW()
      AND attempts < 5
    RETURNING verified_at IS NOT NULL INTO success;

    IF success IS TRUE THEN
        UPDATE public.login_email_otp_lockout
        SET failed_attempts = 0, window_started_at = NOW(), locked_until = NULL
        WHERE auth_user_id = p_user;
    ELSIF success IS FALSE THEN
        -- only a real mismatch counts (no row / expired / already used are not guesses)
        UPDATE public.login_email_otp_lockout
        SET window_started_at = CASE WHEN failed_attempts = 0 THEN NOW() ELSE window_started_at END,
            failed_attempts = failed_attempts + 1,
            locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE NULL END
        WHERE auth_user_id = p_user;
    END IF;

    RETURN COALESCE(success, FALSE);
END;
$function$;

-- Seconds of cooldown left for a user (0 = not locked). Lets the API explain a refusal.
CREATE OR REPLACE FUNCTION public.email_otp_lock_seconds(p_user uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
    SELECT COALESCE(
        (SELECT CEIL(EXTRACT(EPOCH FROM (locked_until - NOW())))::integer
         FROM public.login_email_otp_lockout
         WHERE auth_user_id = p_user AND locked_until > NOW()),
        0);
$function$;

REVOKE ALL ON FUNCTION public.issue_email_otp(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_email_otp(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.email_otp_lock_seconds(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_email_otp(uuid, uuid, text), public.verify_email_otp(uuid, uuid, text), public.email_otp_lock_seconds(uuid) TO service_role;
