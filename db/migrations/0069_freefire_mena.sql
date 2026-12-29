-- 0069 : service « Free Fire MENA » (Moyen-Orient et Afrique du Nord), livré par lvlkey seul.
-- Créé INACTIF : aucun achat possible tant que services.is_active reste faux. Rejouable (ne remplace ni prix ni coûts).
-- Prérequis : 0067 (gel des packs) et 0068.

INSERT INTO public.services (code, name, category, description, is_active, display_order)
VALUES ('free_fire_mena', 'Free Fire MENA', 'games', 'Recharge Free Fire — Moyen-Orient et Afrique du Nord', false, 51)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.service_packs (service_code, code, label, kind, quantity, price_htg, active, sort) VALUES
  ('free_fire_mena', 'ffm-110', '110 💎', 'diamonds', 110, 205, true, 1),
  ('free_fire_mena', 'ffm-231', '231 💎', 'diamonds', 231, 410, true, 2),
  ('free_fire_mena', 'ffm-583', '583 💎', 'diamonds', 583, 1025, true, 3),
  ('free_fire_mena', 'ffm-1188', '1188 💎', 'diamonds', 1188, 2050, true, 4),
  ('free_fire_mena', 'ffm-2420', '2420 💎', 'diamonds', 2420, 4075, true, 5),
  ('free_fire_mena', 'ffm-weekly', 'Abonnement Semaine', 'subscription', NULL, 400, true, 6),
  ('free_fire_mena', 'ffm-monthly', 'Abonnement Mois', 'subscription', NULL, 1850, true, 7),
  ('free_fire_mena', 'ffm-booyah', 'Booyah Pass', 'pass', NULL, 600, true, 8)
ON CONFLICT (service_code, code) DO NOTHING;

-- Coûts lvlkey (USD) relevés par le propriétaire ; ensuite suivis par src/fowgame-costs.js.
INSERT INTO public.freefire_pack_costs (pack_code, cost_usd) VALUES
  ('ffm-110', 0.97), ('ffm-231', 1.93), ('ffm-583', 4.84), ('ffm-1188', 9.63), ('ffm-2420', 19.29),
  ('ffm-weekly', 1.90), ('ffm-monthly', 8.72), ('ffm-booyah', 2.85)
ON CONFLICT (pack_code) DO NOTHING;

-- Vérifications de compte à part : un compte validé pour Free Fire (NA) n'autorise jamais un achat MENA.
CREATE TABLE IF NOT EXISTS public.freefire_mena_player_checks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  player_id text NOT NULL CHECK (player_id ~ '^[0-9]{5,15}$'),
  status text NOT NULL CHECK (status IN ('valid','invalid','wrong_region','unavailable')),
  player_name text,
  region text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS freefire_mena_player_checks_idx ON public.freefire_mena_player_checks (user_id, player_id, created_at DESC);
ALTER TABLE public.freefire_mena_player_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.freefire_mena_player_checks FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nova_ffm_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text, p_region text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF;
  IF p_player_id IS NULL OR p_player_id !~ '^[0-9]{5,15}$' OR p_status IS NULL OR p_status NOT IN ('valid','invalid','wrong_region','unavailable') THEN RETURN false; END IF;
  DELETE FROM public.freefire_mena_player_checks WHERE user_id = p_user AND created_at < now() - interval '7 days';
  INSERT INTO public.freefire_mena_player_checks(user_id, player_id, status, player_name, region) VALUES (p_user, p_player_id, p_status, left(p_player_name, 40), left(p_region, 20));
  RETURN true;
END $function$;

-- Commandes à livrer (mêmes règles que nova_ff_work ; le suivi passe par nova_lvl_pending).
CREATE OR REPLACE FUNCTION public.nova_ffm_work(p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_svc uuid; v_new jsonb;
BEGIN
  SELECT id INTO v_svc FROM public.services WHERE code = 'free_fire_mena';
  IF v_svc IS NULL THEN RETURN jsonb_build_object('new', '[]'::jsonb); END IF;
  WITH picked AS (
    SELECT o.id FROM public.orders o
    WHERE o.service_id = v_svc AND o.created_at > now() - interval '3 days'
      AND ((o.status = 'pending' AND COALESCE((o.metadata #>> '{fulfil,held_at}')::timestamptz, 'epoch'::timestamptz) < now() - interval '2 minutes')
        OR (o.status = 'processing' AND o.provider_reference IS NULL AND (o.metadata #>> '{fulfil,locked_at}') IS NOT NULL AND (o.metadata #>> '{fulfil,locked_at}')::timestamptz < now() - interval '3 minutes'))
    ORDER BY o.created_at LIMIT greatest(1, least(coalesce(p_limit, 5), 20)) FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.orders o SET status = 'processing', updated_at = now(), metadata = o.metadata || jsonb_build_object('fulfil', jsonb_build_object('locked_at', now()))
    FROM picked WHERE o.id = picked.id RETURNING o.id, o.created_at, o.metadata
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', upd.id, 'created_at', upd.created_at, 'service_code', 'free_fire_mena', 'player_id', upd.metadata #>> '{target,player_id}', 'pack_code', upd.metadata #>> '{pack,code}', 'pack_label', upd.metadata #>> '{pack,label}', 'pack_kind', upd.metadata #>> '{pack,kind}', 'pack_quantity', upd.metadata #>> '{pack,quantity}', 'cost_usd', c.cost_usd)), '[]'::jsonb)
  INTO v_new FROM upd LEFT JOIN public.freefire_pack_costs c ON c.pack_code = upd.metadata #>> '{pack,code}';
  RETURN jsonb_build_object('new', v_new);
END $function$;

REVOKE ALL ON FUNCTION public.nova_ffm_record_check(uuid, text, text, text, text), public.nova_ffm_work(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_ffm_record_check(uuid, text, text, text, text) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_ffm_work(integer) TO nova_boost_backend;

-- Fonctions existantes complétées sur place (leurs droits sont conservés). Arrêt net si le texte attendu a changé.
DO $do$
DECLARE d text; n text;
BEGIN
  -- Achat : ID vérifié (MENA) depuis moins de 30 minutes et coût configuré.
  d := pg_get_functiondef('public.nova_wallet_purchase_pack_core(uuid,uuid,text,text,jsonb,uuid)'::regprocedure);
  IF position('free_fire_mena' in d) = 0 THEN
    n := replace(d, 'v_res := nova_private.wallet_purchase_core(', $new$IF p_service_code = 'free_fire_mena' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,15}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    SELECT status INTO v_chk FROM public.freefire_mena_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; IF v_chk = 'wrong_region' THEN RETURN jsonb_build_object('ok', false, 'status', 'ffm_region_not_supported'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.freefire_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  v_res := nova_private.wallet_purchase_core($new$);
    IF n = d THEN RAISE EXCEPTION 'point d''insertion introuvable dans nova_wallet_purchase_pack_core'; END IF;
    EXECUTE n;
  END IF;

  -- Coût d'un pack (prix admin, relevé des coûts).
  d := pg_get_functiondef('nova_private.pack_cost_usd(text,text)'::regprocedure);
  IF position('free_fire_mena' in d) = 0 THEN
    n := replace(d, 'WHEN ''pubg_mobile'' THEN', 'WHEN ''free_fire_mena'' THEN (SELECT cost_usd FROM public.freefire_pack_costs WHERE pack_code = p_code)
    WHEN ''pubg_mobile'' THEN');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans pack_cost_usd'; END IF;
    EXECUTE n;
  END IF;

  d := pg_get_functiondef('public.nova_sync_cost(text,text,numeric)'::regprocedure);
  IF position('free_fire_mena' in d) = 0 THEN
    n := replace(d, 'p_service = ''free_fire''', 'p_service IN (''free_fire'',''free_fire_mena'')');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans nova_sync_cost'; END IF;
    EXECUTE n;
  END IF;
END $do$;
