-- 0026 : PUBG Mobile de bout en bout (vérification de l'ID joueur version Global, garde-fou à l'achat, livraison FazerCards).
-- Rejouable. Porté de Cash Boost (Supabase) : pubg-validate, pubg-topup, pubg_pack_costs.
-- Le service pubg_mobile reste inactif tant que tu ne l'actives pas dans l'espace admin.
-- La livraison réutilise nova_ff_hold / nova_ff_set_ref / nova_ff_complete / nova_ff_fail (communes à toute commande de jeu).
-- Rôle nova_boost_staging_api : n'existe que sur le staging ; le GRANT est conditionnel.

CREATE TABLE IF NOT EXISTS public.pubg_validate_log (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pubg_validate_log_user_idx ON public.pubg_validate_log (user_id, created_at);

CREATE TABLE IF NOT EXISTS public.pubg_player_checks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  player_id text NOT NULL CHECK (player_id ~ '^[0-9]{5,20}$'),
  status text NOT NULL CHECK (status IN ('valid','invalid','wrong_region','unavailable')),
  player_name text,
  region text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pubg_player_checks_idx ON public.pubg_player_checks (user_id, player_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.pubg_validate_limits (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Coût fournisseur par pack (repris de Cash Boost). Sans coût, la commande reste en attente.
CREATE TABLE IF NOT EXISTS public.pubg_pack_costs (
  pack_code text PRIMARY KEY,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric NOT NULL CHECK (cost_usd > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pubg_validate_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pubg_player_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pubg_validate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pubg_pack_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pubg_validate_log, public.pubg_player_checks, public.pubg_validate_limits, public.pubg_pack_costs FROM PUBLIC;

INSERT INTO public.pubg_pack_costs (pack_code, fazer_product, fazer_offer_id, cost_usd)
SELECT v.pack_code, v.fazer_product, v.fazer_offer_id, v.cost_usd
FROM (VALUES
  ('pubg-60', '60 UC', '60_uc', 0.88),
  ('pubg-325', '325 UC', '325_uc', 4.39),
  ('pubg-660', '660 UC', '660_uc', 8.79),
  ('pubg-1800', '1800 UC', '1800_uc', 21.97),
  ('pubg-3850', '3850 UC', '3850_uc', 43.94),
  ('pubg-8100', '8100 UC', '8100_uc', 87.87)
) AS v(pack_code, fazer_product, fazer_offer_id, cost_usd)
WHERE EXISTS (SELECT 1 FROM public.service_packs p WHERE p.service_code = 'pubg_mobile' AND p.code = v.pack_code)
ON CONFLICT (pack_code) DO NOTHING;

-- Limite par compte : 5 vérifications sur 10 minutes, puis pause de 2 minutes.
CREATE OR REPLACE FUNCTION public.nova_pubg_allow_request(p_user uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_blocked_until timestamptz; v_count integer;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pubg:' || p_user::text, 0));
  SELECT blocked_until INTO v_blocked_until FROM public.pubg_validate_limits WHERE user_id = p_user FOR UPDATE;
  IF v_blocked_until IS NOT NULL AND v_blocked_until > now() THEN RETURN false; END IF;
  DELETE FROM public.pubg_validate_limits WHERE user_id = p_user AND blocked_until IS NOT NULL AND blocked_until <= now();
  SELECT count(*) INTO v_count FROM public.pubg_validate_log WHERE user_id = p_user AND created_at > now() - interval '10 minutes';
  IF v_count >= 5 THEN
    INSERT INTO public.pubg_validate_limits(user_id, blocked_until, updated_at) VALUES (p_user, now() + interval '2 minutes', now())
    ON CONFLICT (user_id) DO UPDATE SET blocked_until = EXCLUDED.blocked_until, updated_at = now();
    DELETE FROM public.pubg_validate_log WHERE user_id = p_user;
    RETURN false;
  END IF;
  INSERT INTO public.pubg_validate_log(user_id) VALUES (p_user);
  RETURN true;
END $function$;

-- status : valid (compte trouvé, version Global) | invalid | wrong_region | unavailable.
CREATE OR REPLACE FUNCTION public.nova_pubg_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text, p_region text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF;
  IF p_player_id IS NULL OR p_player_id !~ '^[0-9]{5,20}$' OR p_status IS NULL OR p_status NOT IN ('valid','invalid','wrong_region','unavailable') THEN RETURN false; END IF;
  DELETE FROM public.pubg_player_checks WHERE user_id = p_user AND created_at < now() - interval '7 days';
  INSERT INTO public.pubg_player_checks(user_id, player_id, status, player_name, region) VALUES (p_user, p_player_id, p_status, left(p_player_name, 40), left(p_region, 40));
  RETURN true;
END $function$;

-- Achat d'un pack : version 0024 (stock cartes cadeaux, Blood Strike, Free Fire) + branche PUBG Mobile.
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
DECLARE v_pack public.service_packs%ROWTYPE; v_res jsonb; v_order uuid; v_pid text; v_chk text; v_target jsonb := p_target; v_stock integer;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_request_id IS NULL OR p_service_code IS NULL OR p_pack_code IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  SELECT * INTO v_pack FROM public.service_packs WHERE service_code = p_service_code AND code = p_pack_code AND active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF;
  IF p_service_code IN ('apple_gift_card','netflix_card_usd','nintendo_eshop_usa') AND NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = p_user AND request_id = p_request_id) THEN
    SELECT COALESCE(c.provider_stock, ps.provider_stock) INTO v_stock FROM public.service_packs sp LEFT JOIN public.app_store_pack_costs c ON c.pack_id = sp.code AND c.service_code = sp.service_code LEFT JOIN public.provider_pack_stock ps ON ps.pack_code = sp.code AND ps.service_code = sp.service_code WHERE sp.service_code = p_service_code AND sp.code = p_pack_code;
    IF v_stock IS NULL OR v_stock < 1 THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF;
  END IF;
  IF p_service_code = 'blood_strike' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,20}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    SELECT status INTO v_chk FROM public.bloodstrike_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bloodstrike_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  IF p_service_code = 'free_fire' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,15}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    SELECT status INTO v_chk FROM public.freefire_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; IF v_chk = 'wrong_region' THEN RETURN jsonb_build_object('ok', false, 'status', 'region_not_supported'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.freefire_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  IF p_service_code = 'pubg_mobile' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,20}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    SELECT status INTO v_chk FROM public.pubg_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; IF v_chk = 'wrong_region' THEN RETURN jsonb_build_object('ok', false, 'status', 'pubg_region_not_supported'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pubg_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_pack.price_htg, v_target, p_pin_authorization, true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('pack', jsonb_build_object('code', v_pack.code, 'label', v_pack.label, 'kind', v_pack.kind, 'quantity', v_pack.quantity, 'price_htg', v_pack.price_htg)), updated_at = now() WHERE id = v_order AND user_id = p_user;
  END IF;
  RETURN v_res;
END $function$;

-- Livraison : commandes PUBG à traiter (réservé au rôle nova_boost_backend, balayage du Worker, voir src/pubg.js).
CREATE OR REPLACE FUNCTION public.nova_pubg_work(p_limit integer DEFAULT 5) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_svc uuid; v_new jsonb; v_track jsonb;
BEGIN
  SELECT id INTO v_svc FROM public.services WHERE code = 'pubg_mobile';
  IF v_svc IS NULL THEN RETURN jsonb_build_object('new', '[]'::jsonb, 'track', '[]'::jsonb); END IF;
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
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', upd.id, 'created_at', upd.created_at, 'player_id', upd.metadata #>> '{target,player_id}', 'pack_code', upd.metadata #>> '{pack,code}', 'pack_label', upd.metadata #>> '{pack,label}', 'pack_kind', upd.metadata #>> '{pack,kind}', 'pack_quantity', upd.metadata #>> '{pack,quantity}', 'fazer_product', c.fazer_product, 'fazer_offer_id', c.fazer_offer_id, 'cost_usd', c.cost_usd)), '[]'::jsonb)
  INTO v_new FROM upd LEFT JOIN public.pubg_pack_costs c ON c.pack_code = upd.metadata #>> '{pack,code}';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.id, 'created_at', t.created_at, 'provider_reference', t.provider_reference)), '[]'::jsonb)
  INTO v_track FROM (SELECT id, created_at, provider_reference FROM public.orders WHERE service_id = v_svc AND status = 'processing' AND provider_reference IS NOT NULL AND created_at > now() - interval '3 days' ORDER BY created_at LIMIT 10) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $function$;

REVOKE ALL ON FUNCTION public.nova_pubg_work(integer), public.nova_pubg_allow_request(uuid), public.nova_pubg_record_check(uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_pubg_work(integer) TO nova_boost_backend;
GRANT EXECUTE ON FUNCTION public.nova_pubg_allow_request(uuid), public.nova_pubg_record_check(uuid, text, text, text, text) TO nova_boost_api;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_staging_api') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.nova_pubg_allow_request(uuid), public.nova_pubg_record_check(uuid, text, text, text, text) TO nova_boost_staging_api';
  END IF;
END $$;
