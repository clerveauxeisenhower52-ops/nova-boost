-- 0027 Poppo Live (User) : achat de coins par ID utilisateur et livraison automatique FazerCards.
-- Porté de Cash Boost (poppo_purchase + fonction poppo-topup).
-- FazerCards ne permet pas de vérifier un ID Poppo : comme sur Cash Boost, le client saisit deux fois son ID
-- (les deux doivent être identiques, contrôle refait ici côté serveur) et coche une confirmation avant le débit.
-- Le service reste désactivé (services.is_active) tant que le propriétaire ne l'active pas dans l'admin.

CREATE TABLE IF NOT EXISTS public.poppo_pack_costs (
  pack_code text PRIMARY KEY,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric NOT NULL CHECK (cost_usd > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.poppo_pack_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.poppo_pack_costs FROM PUBLIC;

-- Coûts FazerCards repris de Cash Boost (poppo_pack_costs), seulement pour les packs présents ici.
INSERT INTO public.poppo_pack_costs (pack_code, fazer_product, fazer_offer_id, cost_usd)
SELECT v.pack_code, v.fazer_product, v.fazer_offer_id, v.cost_usd
FROM (VALUES
  ('poppo-1000','1,000 Coins','1000_coins',0.12),
  ('poppo-7000','7,000 Coins','7000_coins',0.74),
  ('poppo-21000','21,000 Coins','21000_coins',2.21),
  ('poppo-25500','25,500 Coins','25500_coins',2.68),
  ('poppo-43500','43,500 Coins','43500_coins',4.58),
  ('poppo-70000','70,000 Coins','70000_coins',7.33),
  ('poppo-83000','83,000 Coins','83000_coins',8.72),
  ('poppo-88990','88,990 Coins','88990_coins',9.39),
  ('poppo-180000','180,000 Coins','180000_coins',18.98),
  ('poppo-210000','210,000 Coins','210000_coins',21.98),
  ('poppo-252000','252,000 Coins','252000_coins',26.61),
  ('poppo-270000','270,000 Coins','270000_coins',28.47),
  ('poppo-350000','350,000 Coins','350000_coins',36.64),
  ('poppo-450000','450,000 Coins','450000_coins',47.41),
  ('poppo-455000','455,000 Coins','455000_coins',48),
  ('poppo-700000','700,000 Coins','700000_coins',73.28),
  ('poppo-1050000','1,050,000 Coins','1050000_coins',109.92),
  ('poppo-1400000','1,400,000 Coins','1400000_coins',146.55),
  ('poppo-1750000','1,750,000 Coins','1750000_coins',183.18),
  ('poppo-2100000','2,100,000 Coins','2100000_coins',219.83),
  ('poppo-2450000','2,450,000 Coins','2450000_coins',256.46),
  ('poppo-2800000','2,800,000 Coins','2800000_coins',293.09),
  ('poppo-3150000','3,150,000 Coins','3150000_coins',329.73),
  ('poppo-3500000','3,500,000 Coins','3500000_coins',366.37),
  ('poppo-4200000','4,200,000 Coins','4200000_coins',439.64),
  ('poppo-4900000','4,900,000 Coins','4900000_coins',512.92),
  ('poppo-5600000','5,600,000 Coins','5600000_coins',586.18),
  ('poppo-6300000','6,300,000 Coins','6300000_coins',659.46),
  ('poppo-7000000','7,000,000 Coins','7000000_coins',732.73),
  ('poppo-8750000','8,750,000 Coins','8750000_coins',915.92),
  ('poppo-10500000','10,500,000 Coins','10500000_coins',1099.09),
  ('poppo-12250000','12,250,000 Coins','12250000_coins',1282.28),
  ('poppo-14000000','14,000,000 Coins','14000000_coins',1465.46),
  ('poppo-15750000','15,750,000 Coins','15750000_coins',1648.64),
  ('poppo-17500000','17,500,000 Coins','17500000_coins',1831.83),
  ('poppo-19250000','19,250,000 Coins','19250000_coins',2015),
  ('poppo-21000000','21,000,000 Coins','21000000_coins',2198.18),
  ('poppo-24500000','24,500,000 Coins','24500000_coins',2564.55),
  ('poppo-28000000','28,000,000 Coins','28000000_coins',2930.92),
  ('poppo-31500000','31,500,000 Coins','31500000_coins',3297.28),
  ('poppo-35000000','35,000,000 Coins','35000000_coins',3663.64)
) AS v(pack_code, fazer_product, fazer_offer_id, cost_usd)
WHERE EXISTS (SELECT 1 FROM public.service_packs p WHERE p.service_code = 'poppo_live' AND p.code = v.pack_code)
ON CONFLICT (pack_code) DO NOTHING;

-- Achat d'un pack : ajoute la branche Poppo Live (ID saisi deux fois, identiques ; coût fournisseur configuré).
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
DECLARE v_pack public.service_packs%ROWTYPE; v_res jsonb; v_order uuid; v_pid text; v_pid2 text; v_chk text; v_target jsonb := p_target; v_stock integer;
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
  IF p_service_code = 'poppo_live' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    v_pid2 := regexp_replace(COALESCE(p_target->>'player_id_confirm', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,20}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    IF v_pid2 IS DISTINCT FROM v_pid THEN RETURN jsonb_build_object('ok', false, 'status', 'id_mismatch'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.poppo_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_pack.price_htg, v_target, p_pin_authorization, true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('pack', jsonb_build_object('code', v_pack.code, 'label', v_pack.label, 'kind', v_pack.kind, 'quantity', v_pack.quantity, 'price_htg', v_pack.price_htg)), updated_at = now() WHERE id = v_order AND user_id = p_user;
  END IF;
  RETURN v_res;
END $function$;

-- Commandes Poppo à livrer (nouvelles) et à suivre (déjà envoyées à FazerCards). Même schéma que nova_pubg_work.
CREATE OR REPLACE FUNCTION public.nova_poppo_work(p_limit integer DEFAULT 5) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_svc uuid; v_new jsonb; v_track jsonb;
BEGIN
  SELECT id INTO v_svc FROM public.services WHERE code = 'poppo_live';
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
  INTO v_new FROM upd LEFT JOIN public.poppo_pack_costs c ON c.pack_code = upd.metadata #>> '{pack,code}';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.id, 'created_at', t.created_at, 'provider_reference', t.provider_reference)), '[]'::jsonb)
  INTO v_track FROM (SELECT id, created_at, provider_reference FROM public.orders WHERE service_id = v_svc AND status = 'processing' AND provider_reference IS NOT NULL AND created_at > now() - interval '3 days' ORDER BY created_at LIMIT 10) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $function$;

REVOKE ALL ON FUNCTION public.nova_poppo_work(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_poppo_work(integer) TO nova_boost_backend;
