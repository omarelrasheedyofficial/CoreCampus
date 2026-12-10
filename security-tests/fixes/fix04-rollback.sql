CREATE OR REPLACE FUNCTION public.issue_email_otp(p_session uuid, p_user uuid, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
BEGIN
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
$function$
;
CREATE OR REPLACE FUNCTION public.verify_email_otp(p_session uuid, p_user uuid, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
DECLARE
    success BOOLEAN;
BEGIN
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

    RETURN COALESCE(success, FALSE);
END;
$function$
;
DROP FUNCTION IF EXISTS public.email_otp_lock_seconds(uuid);
DROP TABLE IF EXISTS public.login_email_otp_lockout;
REVOKE ALL ON FUNCTION public.issue_email_otp(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_email_otp(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_email_otp(uuid, uuid, text), public.verify_email_otp(uuid, uuid, text) TO service_role;
