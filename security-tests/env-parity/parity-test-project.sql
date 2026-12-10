-- PARITY PATCH: ISOLATED TEST PROJECT ONLY. Generated from production-snapshot.json (catalog metadata; no data, no credentials).
-- Function bodies are production's own definitions, not reconstructions. Applied only by apply-parity.mjs (verified test project, one transaction).
BEGIN;

-- 1. Tables used by the session and OTP controls
CREATE TABLE IF NOT EXISTS public.session_activity (
  session_id uuid NOT NULL,
  auth_user_id uuid NOT NULL,
  last_activity_at timestamp with time zone NOT NULL DEFAULT now(),
  expired_at timestamp with time zone,
  CONSTRAINT session_activity_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT session_activity_pkey PRIMARY KEY (session_id)
);
CREATE INDEX IF NOT EXISTS session_activity_user_idx ON public.session_activity USING btree (auth_user_id);
ALTER TABLE public.session_activity ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.login_email_otp (
  session_id uuid NOT NULL,
  auth_user_id uuid NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  sends integer NOT NULL DEFAULT 1,
  sent_at timestamp with time zone NOT NULL DEFAULT now(),
  verified_at timestamp with time zone,
  CONSTRAINT login_email_otp_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT login_email_otp_pkey PRIMARY KEY (session_id)
);
ALTER TABLE public.login_email_otp ENABLE ROW LEVEL SECURITY;

-- 2. Functions (production definitions)
CREATE OR REPLACE FUNCTION public.check_session_activity(p_session_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
    v_created_at TIMESTAMPTZ;
    v_last_activity TIMESTAMPTZ;
    v_expired_at TIMESTAMPTZ;
    v_now TIMESTAMPTZ;
BEGIN
    SELECT created_at
    INTO v_created_at
    FROM auth.sessions
    WHERE id = p_session_id
      AND user_id = p_user_id;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    INSERT INTO public.session_activity (session_id, auth_user_id, last_activity_at)
    VALUES (p_session_id, p_user_id, v_created_at)
    ON CONFLICT (session_id) DO NOTHING;

    SELECT last_activity_at, expired_at
    INTO v_last_activity, v_expired_at
    FROM public.session_activity
    WHERE session_id = p_session_id
      AND auth_user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    v_now := clock_timestamp();

    IF v_expired_at IS NOT NULL THEN
        RETURN FALSE;
    END IF;

    IF v_now - v_last_activity >= INTERVAL '1 hour' THEN
        UPDATE public.session_activity
        SET expired_at = v_now
        WHERE session_id = p_session_id;

        RETURN FALSE;
    END IF;

    UPDATE public.session_activity
    SET last_activity_at = v_now
    WHERE session_id = p_session_id;

    RETURN TRUE;
END;
$function$;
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
$function$;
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
$function$;
CREATE OR REPLACE FUNCTION public.handle_profile_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  -- Update is_active in auth.users metadata
  UPDATE auth.users
  SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('is_active', NEW.is_active)
  WHERE id = OLD.id;

  -- Also update public.users if row exists
  UPDATE public.users
  SET is_active = NEW.is_active
  WHERE auth_user_id = OLD.id;

  RETURN NEW;
END;
$function$;

-- 3. profiles view + INSTead-of trigger (reads auth.users metadata)
CREATE OR REPLACE VIEW public.profiles AS SELECT id,
    email,
    COALESCE((raw_user_meta_data ->> 'full_name'::text), split_part((email)::text, '@'::text, 1)) AS full_name,
    COALESCE((raw_user_meta_data ->> 'role'::text), 'student'::text) AS role,
    COALESCE(((raw_user_meta_data ->> 'is_active'::text))::boolean, true) AS is_active,
    created_at
   FROM auth.users;
CREATE TRIGGER trg_profiles_update INSTEAD OF UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION handle_profile_update();

-- 4. Privileges as in production: function EXECUTE only for postgres + service_role (RPC functions)
REVOKE ALL ON FUNCTION public.check_session_activity(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.issue_email_otp(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_email_otp(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_session_activity(uuid,uuid), public.issue_email_otp(uuid,uuid,text), public.verify_email_otp(uuid,uuid,text) TO service_role;

-- 5. Table/view privileges as in production: ONLY postgres + service_role on every public relation
REVOKE ALL ON TABLE public.announcements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.announcements TO service_role;
REVOKE ALL ON TABLE public.assignments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.assignments TO service_role;
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.audit_logs TO service_role;
REVOKE ALL ON TABLE public.course_materials FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.course_materials TO service_role;
REVOKE ALL ON TABLE public.courses FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.courses TO service_role;
REVOKE ALL ON TABLE public.enrollments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.enrollments TO service_role;
REVOKE ALL ON TABLE public.lab_sections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.lab_sections TO service_role;
REVOKE ALL ON TABLE public.lecture_sections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.lecture_sections TO service_role;
REVOKE ALL ON TABLE public.login_email_otp FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.login_email_otp TO service_role;
REVOKE ALL ON TABLE public.roles FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.roles TO service_role;
REVOKE ALL ON TABLE public.semesters FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.semesters TO service_role;
REVOKE ALL ON TABLE public.session_activity FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.session_activity TO service_role;
REVOKE ALL ON TABLE public.staff FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.staff TO service_role;
REVOKE ALL ON TABLE public.students FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.students TO service_role;
REVOKE ALL ON TABLE public.submissions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.submissions TO service_role;
REVOKE ALL ON TABLE public.user_roles FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.user_roles TO service_role;
REVOKE ALL ON TABLE public.users FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.users TO service_role;
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

COMMIT;
