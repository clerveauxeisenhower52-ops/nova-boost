-- 0022: reinitialisation du PIN par code e-mail (OTP Neon Auth).
-- Deja applique sur la branche Neon br-sparkling-hat-bbxvtni8 (base nova_boost). Idempotent.
--
-- Principe : le Worker envoie un code a 6 chiffres a l'adresse du profil (jamais fournie par le client),
-- verifie ce code aupres de Neon Auth, puis appelle nova_pin_reset_apply. Le code est a usage unique
-- cote Nova Boost (empreinte SHA-256 conservee 24 h) et les essais sont limites par compte.

BEGIN;

CREATE TABLE IF NOT EXISTS public.pin_reset_attempts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('request','confirm')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pin_reset_attempts_idx ON public.pin_reset_attempts (user_id, kind, created_at);

CREATE TABLE IF NOT EXISTS public.pin_reset_used (
  otp_ref text PRIMARY KEY CHECK (otp_ref ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pin_reset_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pin_reset_used ENABLE ROW LEVEL SECURITY;

-- Limite les demandes (3 par heure) et les confirmations (5 par 15 minutes) et renvoie l'e-mail du profil au Worker.
CREATE OR REPLACE FUNCTION public.nova_pin_reset_allow(p_user uuid, p_kind text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_email text; v_limit integer; v_window interval; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_kind IS NULL OR p_kind NOT IN ('request','confirm') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; PERFORM pg_advisory_xact_lock(hashtextextended('pin_reset:' || p_user::text, 0)); IF NOT EXISTS (SELECT 1 FROM public.wallet_pin_credentials WHERE user_id = p_user) THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_not_set'); END IF; SELECT email INTO v_email FROM public.profiles WHERE id = p_user; IF coalesce(v_email, '') = '' THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF; v_limit := CASE p_kind WHEN 'request' THEN 3 ELSE 5 END; v_window := CASE p_kind WHEN 'request' THEN interval '1 hour' ELSE interval '15 minutes' END; DELETE FROM public.pin_reset_attempts WHERE created_at < now() - interval '1 day'; IF (SELECT count(*) FROM public.pin_reset_attempts WHERE user_id = p_user AND kind = p_kind AND created_at > now() - v_window) >= v_limit THEN RETURN jsonb_build_object('ok', false, 'status', 'too_many_attempts'); END IF; INSERT INTO public.pin_reset_attempts (user_id, kind) VALUES (p_user, p_kind); RETURN jsonb_build_object('ok', true, 'email', v_email); END $function$;

-- A appeler seulement apres verification du code par le Worker. p_otp_ref = SHA-256 hex de "<user>:<code>".
CREATE OR REPLACE FUNCTION public.nova_pin_reset_apply(p_user uuid, p_new_pin text, p_otp_ref text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_n integer; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_new_pin IS NULL OR p_new_pin !~ '^[0-9]{4}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin'); END IF; IF p_otp_ref IS NULL OR p_otp_ref !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; PERFORM pg_advisory_xact_lock(hashtextextended('pin_reset:' || p_user::text, 0)); IF NOT EXISTS (SELECT 1 FROM public.wallet_pin_credentials WHERE user_id = p_user) THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_not_set'); END IF; DELETE FROM public.pin_reset_used WHERE created_at < now() - interval '1 day'; INSERT INTO public.pin_reset_used (otp_ref, user_id) VALUES (p_otp_ref, p_user) ON CONFLICT DO NOTHING; GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'already_used'); END IF; UPDATE public.wallet_pin_credentials SET pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf', 12)), failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE user_id = p_user; DELETE FROM public.wallet_pin_authorizations WHERE user_id = p_user; DELETE FROM public.pin_reset_attempts WHERE user_id = p_user AND kind = 'confirm'; INSERT INTO public.audit_logs (actor_user_id, action, target_type, target_id) VALUES (p_user, 'pin.reset_email', 'profile', p_user::text); RETURN jsonb_build_object('ok', true, 'status', 'pin_reset'); END $function$;

REVOKE ALL ON FUNCTION public.nova_pin_reset_allow(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_pin_reset_apply(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_pin_reset_allow(uuid, text) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_pin_reset_apply(uuid, text, text) TO nova_boost_api, nova_boost_staging_api;

COMMIT;
