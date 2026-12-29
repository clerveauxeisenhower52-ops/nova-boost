-- 0070 : service « Free Fire Europe », livré par lvlkey seul, sur le modèle de 0069 (MENA).
-- Créé INACTIF : aucun achat possible tant que services.is_active reste faux. Rejouable (ne remplace ni prix ni coûts).
-- Prérequis : 0069.

INSERT INTO public.services (code, name, category, description, is_active, display_order)
VALUES ('free_fire_eu', 'Free Fire Europe', 'games', 'Recharge Free Fire — Europe', false, 52)
ON CONFLICT (code) DO NOTHING;

-- Prix de vente : environ 33 % de marge à 141 HTG pour 1 $.
INSERT INTO public.service_packs (service_code, code, label, kind, quantity, price_htg, active, sort) VALUES
  ('free_fire_eu', 'ffe-25', '25 💎', 'diamonds', 25, 60, true, 1),
  ('free_fire_eu', 'ffe-100', '100 💎', 'diamonds', 100, 195, true, 2),
  ('free_fire_eu', 'ffe-310', '310 💎', 'diamonds', 310, 580, true, 3),
  ('free_fire_eu', 'ffe-520', '520 💎', 'diamonds', 520, 970, true, 4),
  ('free_fire_eu', 'ffe-1060', '1060 💎', 'diamonds', 1060, 1935, true, 5),
  ('free_fire_eu', 'ffe-2180', '2180 💎', 'diamonds', 2180, 3870, true, 6),
  ('free_fire_eu', 'ffe-5600', '5600 💎', 'diamonds', 5600, 9675, true, 7),
  ('free_fire_eu', 'ffe-11500', '11500 💎', 'diamonds', 11500, 21175, true, 8),
  ('free_fire_eu', 'ffe-lite', 'Abonnement Semaine Lite', 'subscription', NULL, 65, true, 9),
  ('free_fire_eu', 'ffe-weekly', 'Abonnement Semaine', 'subscription', NULL, 365, true, 10),
  ('free_fire_eu', 'ffe-monthly', 'Abonnement Mois', 'subscription', NULL, 1690, true, 11),
  ('free_fire_eu', 'ffe-evo3', 'Evo Access 3 jours', 'pass', NULL, 120, true, 12),
  ('free_fire_eu', 'ffe-evo7', 'Evo Access 7 jours', 'pass', NULL, 180, true, 13),
  ('free_fire_eu', 'ffe-evo30', 'Evo Access 30 jours', 'pass', NULL, 470, true, 14)
ON CONFLICT (service_code, code) DO NOTHING;

-- Coûts lvlkey (USD) relevés par le propriétaire ; ensuite suivis par src/fowgame-costs.js.
INSERT INTO public.freefire_pack_costs (pack_code, cost_usd) VALUES
  ('ffe-25', 0.27),
  ('ffe-100', 0.92),
  ('ffe-310', 2.76),
  ('ffe-520', 4.60),
  ('ffe-1060', 9.20),
  ('ffe-2180', 18.39),
  ('ffe-5600', 45.97),
  ('ffe-11500', 100.62),
  ('ffe-lite', 0.29),
  ('ffe-weekly', 1.72),
  ('ffe-monthly', 8.03),
  ('ffe-evo3', 0.57),
  ('ffe-evo7', 0.85),
  ('ffe-evo30', 2.22)
ON CONFLICT (pack_code) DO NOTHING;

-- Vérifications de compte à part : un compte validé pour un autre serveur n'autorise jamais un achat Europe.
CREATE TABLE IF NOT EXISTS public.freefire_eu_player_checks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  player_id text NOT NULL CHECK (player_id ~ '^[0-9]{5,15}$'),
  status text NOT NULL CHECK (status IN ('valid','invalid','wrong_region','unavailable')),
  player_name text,
  region text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS freefire_eu_player_checks_idx ON public.freefire_eu_player_checks (user_id, player_id, created_at DESC);
ALTER TABLE public.freefire_eu_player_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.freefire_eu_player_checks FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nova_ffe_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text, p_region text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF;
  IF p_player_id IS NULL OR p_player_id !~ '^[0-9]{5,15}$' OR p_status IS NULL OR p_status NOT IN ('valid','invalid','wrong_region','unavailable') THEN RETURN false; END IF;
  DELETE FROM public.freefire_eu_player_checks WHERE user_id = p_user AND created_at < now() - interval '7 days';
  INSERT INTO public.freefire_eu_player_checks(user_id, player_id, status, player_name, region) VALUES (p_user, p_player_id, p_status, left(p_player_name, 40), left(p_region, 20));
  RETURN true;
END $function$;

-- Commandes à livrer (mêmes règles que nova_ff_work ; le suivi passe par nova_lvl_pending).
CREATE OR REPLACE FUNCTION public.nova_ffe_work(p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_svc uuid; v_new jsonb;
BEGIN
  SELECT id INTO v_svc FROM public.services WHERE code = 'free_fire_eu';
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
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', upd.id, 'created_at', upd.created_at, 'service_code', 'free_fire_eu', 'player_id', upd.metadata #>> '{target,player_id}', 'pack_code', upd.metadata #>> '{pack,code}', 'pack_label', upd.metadata #>> '{pack,label}', 'pack_kind', upd.metadata #>> '{pack,kind}', 'pack_quantity', upd.metadata #>> '{pack,quantity}', 'cost_usd', c.cost_usd)), '[]'::jsonb)
  INTO v_new FROM upd LEFT JOIN public.freefire_pack_costs c ON c.pack_code = upd.metadata #>> '{pack,code}';
  RETURN jsonb_build_object('new', v_new);
END $function$;

REVOKE ALL ON FUNCTION public.nova_ffe_record_check(uuid, text, text, text, text), public.nova_ffe_work(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_ffe_record_check(uuid, text, text, text, text) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_ffe_work(integer) TO nova_boost_backend;

-- Fonctions existantes complétées sur place (leurs droits sont conservés). Arrêt net si le texte attendu a changé.
DO $do$
DECLARE d text; n text;
BEGIN
  -- Achat : ID vérifié (Europe) depuis moins de 30 minutes et coût configuré.
  d := pg_get_functiondef('public.nova_wallet_purchase_pack_core(uuid,uuid,text,text,jsonb,uuid)'::regprocedure);
  IF position('free_fire_eu' in d) = 0 THEN
    n := replace(d, 'v_res := nova_private.wallet_purchase_core(', $new$IF p_service_code = 'free_fire_eu' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,15}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    SELECT status INTO v_chk FROM public.freefire_eu_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; IF v_chk = 'wrong_region' THEN RETURN jsonb_build_object('ok', false, 'status', 'ffe_region_not_supported'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.freefire_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  v_res := nova_private.wallet_purchase_core($new$);
    IF n = d THEN RAISE EXCEPTION 'point d''insertion introuvable dans nova_wallet_purchase_pack_core'; END IF;
    EXECUTE n;
  END IF;

  -- Coût d'un pack (prix admin, relevé des coûts).
  d := pg_get_functiondef('nova_private.pack_cost_usd(text,text)'::regprocedure);
  IF position('free_fire_eu' in d) = 0 THEN
    n := replace(d, 'WHEN ''pubg_mobile'' THEN', 'WHEN ''free_fire_eu'' THEN (SELECT cost_usd FROM public.freefire_pack_costs WHERE pack_code = p_code)
    WHEN ''pubg_mobile'' THEN');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans pack_cost_usd'; END IF;
    EXECUTE n;
  END IF;

  d := pg_get_functiondef('public.nova_sync_cost(text,text,numeric)'::regprocedure);
  IF position('free_fire_eu' in d) = 0 THEN
    n := replace(d, '''free_fire_mena''', '''free_fire_mena'',''free_fire_eu''');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans nova_sync_cost'; END IF;
    EXECUTE n;
  END IF;
END $do$;
