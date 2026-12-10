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
