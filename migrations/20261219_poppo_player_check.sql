-- Poppo Live : vérification de l'ID utilisateur avant l'achat (G2Bulk). Même schéma que Blood Strike.
-- À appliquer avec le rôle nova_boost_owner (propriétaire des fonctions SECURITY DEFINER).
-- Testée à blanc le 2026-12-19 sur la base principale (transaction annulée).
-- Effet sur les achats : seul un statut « invalid » récent (30 min) pour le même ID refuse l'achat.
-- Sans vérification enregistrée (ou si le fournisseur est indisponible), la double saisie actuelle reste la règle.

CREATE TABLE IF NOT EXISTS public.poppo_player_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  player_id text NOT NULL,
  status text NOT NULL,
  player_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS poppo_player_checks_idx ON public.poppo_player_checks (user_id, player_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.poppo_validate_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS poppo_validate_log_user_idx ON public.poppo_validate_log (user_id, created_at);

ALTER TABLE public.poppo_player_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poppo_validate_log ENABLE ROW LEVEL SECURITY;

-- Limite de requêtes par compte : 10 par 10 minutes, 60 par 24 h (comme Blood Strike).
CREATE OR REPLACE FUNCTION public.nova_poppo_allow_request(p_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE n10 integer; n24 integer; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF; PERFORM pg_advisory_xact_lock(hashtextextended('pp:' || p_user::text, 0)); DELETE FROM public.poppo_validate_log WHERE user_id = p_user AND created_at < now() - interval '2 days'; SELECT count(*) INTO n10 FROM public.poppo_validate_log WHERE user_id = p_user AND created_at > now() - interval '10 minutes'; SELECT count(*) INTO n24 FROM public.poppo_validate_log WHERE user_id = p_user AND created_at > now() - interval '24 hours'; IF n10 >= 10 OR n24 >= 60 THEN RETURN false; END IF; INSERT INTO public.poppo_validate_log(user_id) VALUES (p_user); RETURN true; END $function$;

CREATE OR REPLACE FUNCTION public.nova_poppo_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF; IF p_player_id IS NULL OR p_player_id !~ '^[0-9]{5,20}$' OR p_status IS NULL OR p_status NOT IN ('valid','invalid','unavailable') THEN RETURN false; END IF; DELETE FROM public.poppo_player_checks WHERE user_id = p_user AND created_at < now() - interval '7 days'; INSERT INTO public.poppo_player_checks(user_id, player_id, status, player_name) VALUES (p_user, p_player_id, p_status, left(p_player_name, 40)); RETURN true; END $function$;

REVOKE ALL ON FUNCTION public.nova_poppo_allow_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_poppo_record_check(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_poppo_allow_request(uuid) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_poppo_record_check(uuid, text, text, text) TO nova_boost_api;

-- Achat d'un pack Poppo : refuse si la dernière vérification (30 min) de cet ID est « invalid ».
-- On part de la définition actuelle de nova_wallet_purchase_pack et on insère le contrôle après la double saisie.
DO $patch$
DECLARE
  d text;
  anchor text := $a$IF v_pid2 IS DISTINCT FROM v_pid THEN RETURN jsonb_build_object('ok', false, 'status', 'id_mismatch'); END IF;$a$;
  extra text := $e$
    SELECT status INTO v_chk FROM public.poppo_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1;
    IF FOUND AND v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF;$e$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'nova_wallet_purchase_pack';
  IF d IS NULL OR (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'ancre introuvable ou ambigue dans nova_wallet_purchase_pack';
  END IF;
  IF position('poppo_player_checks' in d) > 0 THEN RETURN; END IF;
  EXECUTE replace(d, anchor, anchor || extra);
END $patch$;
