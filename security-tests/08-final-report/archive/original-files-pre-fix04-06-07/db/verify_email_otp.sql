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
