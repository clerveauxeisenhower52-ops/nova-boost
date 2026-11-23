-- 0024 : Free Fire de bout en bout (vérification de l'ID joueur sur le serveur NA, garde-fou à l'achat, livraison FazerCards).
-- Rejouable. Appliquée sur la branche de staging (nova-auth-rls-test). Le service free_fire reste inactif tant que tu ne l'actives pas.
-- Les coûts fournisseur (freefire_pack_costs) ne sont pas dans ce fichier : ce sont tes marges, à renseigner à part.
-- Porté de Cash Boost (Supabase) : freefire-validate, freefire-topup, freefire_pack_costs.

CREATE TABLE IF NOT EXISTS public.freefire_validate_log (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS freefire_validate_log_user_idx ON public.freefire_validate_log (user_id, created_at);

CREATE TABLE IF NOT EXISTS public.freefire_player_checks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  player_id text NOT NULL CHECK (player_id ~ '^[0-9]{5,15}$'),
  status text NOT NULL CHECK (status IN ('valid','invalid','wrong_region','unavailable')),
  player_name text,
  region text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS freefire_player_checks_idx ON public.freefire_player_checks (user_id, player_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.freefire_pack_costs (
  pack_code text PRIMARY KEY,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric NOT NULL CHECK (cost_usd > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.freefire_validate_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freefire_player_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freefire_pack_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.freefire_validate_log, public.freefire_player_checks, public.freefire_pack_costs FROM PUBLIC;

-- Limite par compte : 5 vérifications autorisées sur 10 minutes, puis pause de 2 minutes.
CREATE TABLE IF NOT EXISTS public.freefire_validate_limits (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.freefire_validate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.freefire_validate_limits FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nova_freefire_allow_request(p_user uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE
  v_blocked_until timestamptz;
  v_count integer;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ff:' || p_user::text, 0));
  SELECT blocked_until INTO v_blocked_until FROM public.freefire_validate_limits WHERE user_id = p_user FOR UPDATE;
  IF v_blocked_until IS NOT NULL AND v_blocked_until > now() THEN RETURN false; END IF;
  DELETE FROM public.freefire_validate_limits WHERE user_id = p_user AND blocked_until IS NOT NULL AND blocked_until <= now();
  SELECT count(*) INTO v_count FROM public.freefire_validate_log WHERE user_id = p_user AND created_at > now() - interval '10 minutes';
  IF v_count >= 5 THEN
    INSERT INTO public.freefire_validate_limits(user_id, blocked_until, updated_at)
    VALUES (p_user, now() + interval '2 minutes', now())
    ON CONFLICT (user_id) DO UPDATE SET blocked_until = EXCLUDED.blocked_until, updated_at = now();
    DELETE FROM public.freefire_validate_log WHERE user_id = p_user;
    RETURN false;
  END IF;
  INSERT INTO public.freefire_validate_log(user_id) VALUES (p_user);
  RETURN true;
END $function$;

-- status : valid (compte trouvé ET serveur NA) | invalid (ID introuvable) | wrong_region (compte hors NA) | unavailable.
CREATE OR REPLACE FUNCTION public.nova_freefire_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text, p_region text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF;
  IF p_player_id IS NULL OR p_player_id !~ '^[0-9]{5,15}$' OR p_status IS NULL OR p_status NOT IN ('valid','invalid','wrong_region','unavailable') THEN RETURN false; END IF;
  DELETE FROM public.freefire_player_checks WHERE user_id = p_user AND created_at < now() - interval '7 days';
  INSERT INTO public.freefire_player_checks(user_id, player_id, status, player_name, region) VALUES (p_user, p_player_id, p_status, left(p_player_name, 40), left(p_region, 20));
  RETURN true;
END $function$;

-- Achat d'un pack : version courante (stock cartes cadeaux, Blood Strike) + branche Free Fire.
-- Free Fire : l'ID joueur doit avoir été vérifié (valide, serveur NA) dans les 30 dernières minutes
-- et le pack doit avoir un coût fournisseur configuré.
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$ DECLARE v_pack public.service_packs%ROWTYPE; v_res jsonb; v_order uuid; v_pid text; v_chk text; v_target jsonb := p_target; v_stock integer; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_request_id IS NULL OR p_service_code IS NULL OR p_pack_code IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; SELECT * INTO v_pack FROM public.service_packs WHERE service_code = p_service_code AND code = p_pack_code AND active; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF; IF p_service_code IN ('apple_gift_card','netflix_card_usd','nintendo_eshop_usa') AND NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = p_user AND request_id = p_request_id) THEN SELECT COALESCE(c.provider_stock, ps.provider_stock) INTO v_stock FROM public.service_packs sp LEFT JOIN public.app_store_pack_costs c ON c.pack_id = sp.code AND c.service_code = sp.service_code LEFT JOIN public.provider_pack_stock ps ON ps.pack_code = sp.code AND ps.service_code = sp.service_code WHERE sp.service_code = p_service_code AND sp.code = p_pack_code; IF v_stock IS NULL OR v_stock < 1 THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF; END IF; IF p_service_code = 'blood_strike' THEN v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g'); IF v_pid !~ '^[0-9]{5,20}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; SELECT status INTO v_chk FROM public.bloodstrike_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF; IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF; IF NOT EXISTS (SELECT 1 FROM public.bloodstrike_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF; v_target := jsonb_build_object('player_id', v_pid); END IF; IF p_service_code = 'free_fire' THEN v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g'); IF v_pid !~ '^[0-9]{5,15}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; SELECT status INTO v_chk FROM public.freefire_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF; IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; IF v_chk = 'wrong_region' THEN RETURN jsonb_build_object('ok', false, 'status', 'region_not_supported'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF; IF NOT EXISTS (SELECT 1 FROM public.freefire_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF; v_target := jsonb_build_object('player_id', v_pid); END IF; v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_pack.price_htg, v_target, p_pin_authorization, true); IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN v_order := (v_res->>'order_id')::uuid; UPDATE public.orders SET metadata = metadata || jsonb_build_object('pack', jsonb_build_object('code', v_pack.code, 'label', v_pack.label, 'kind', v_pack.kind, 'quantity', v_pack.quantity, 'price_htg', v_pack.price_htg)), updated_at = now() WHERE id = v_order AND user_id = p_user; END IF; RETURN v_res; END $function$;

-- Livraison : fonctions réservées au rôle nova_boost_backend (balayage du Worker, voir src/freefire.js).
CREATE OR REPLACE FUNCTION public.nova_ff_work(p_limit integer DEFAULT 5) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_svc uuid; v_new jsonb; v_track jsonb;
BEGIN
  SELECT id INTO v_svc FROM public.services WHERE code = 'free_fire';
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
  INTO v_new FROM upd LEFT JOIN public.freefire_pack_costs c ON c.pack_code = upd.metadata #>> '{pack,code}';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.id, 'created_at', t.created_at, 'provider_reference', t.provider_reference)), '[]'::jsonb)
  INTO v_track FROM (SELECT id, created_at, provider_reference FROM public.orders WHERE service_id = v_svc AND status = 'processing' AND provider_reference IS NOT NULL AND created_at > now() - interval '3 days' ORDER BY created_at LIMIT 10) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $function$;

CREATE OR REPLACE FUNCTION public.nova_ff_hold(p_order uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.orders SET status = 'pending', updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300), 'held_at', now()))
  WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

CREATE OR REPLACE FUNCTION public.nova_ff_set_ref(p_order uuid, p_ref text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_ref IS NULL OR length(p_ref) = 0 OR length(p_ref) > 100 THEN RETURN jsonb_build_object('ok', false); END IF;
  UPDATE public.orders SET provider_reference = p_ref, updated_at = now() WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

CREATE OR REPLACE FUNCTION public.nova_ff_complete(p_order uuid, p_ref text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.orders SET status = 'completed', provider_reference = COALESCE(provider_reference, left(p_ref, 100)), updated_at = now(), metadata = metadata - 'fulfil' WHERE id = p_order AND status = 'processing';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.ff_delivered', 'order', p_order::text, jsonb_build_object('provider_reference', left(p_ref, 100)));
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Échec définitif : la commande passe à « refunded » et le solde du client est recrédité (une seule fois).
CREATE OR REPLACE FUNCTION public.nova_ff_fail(p_order uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_order public.orders%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_debit public.wallet_transactions%ROWTYPE; v_key uuid; v_after numeric; n integer;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF;
  IF v_order.status NOT IN ('pending', 'processing') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state', 'current', v_order.status); END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_order.user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  SELECT * INTO v_debit FROM public.wallet_transactions WHERE order_id = p_order AND type = 'debit';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'no_debit'); END IF;
  INSERT INTO public.order_refund_claims(order_id, user_id, status) VALUES (p_order, v_order.user_id, 'refunded') ON CONFLICT (order_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', true, 'status', 'already_refunded', 'duplicate', true); END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (v_order.user_id, p_order, 'refund') RETURNING id INTO v_key;
  UPDATE public.wallets SET balance_usd = balance_usd + v_debit.amount_usd, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, order_id, operation_key_id, type, amount_usd, balance_before, balance_after, description) VALUES (v_wallet.id, v_order.user_id, p_order, v_key, 'refund', v_debit.amount_usd, v_wallet.balance_usd, v_after, 'Remboursement commande');
  UPDATE public.orders SET status = 'refunded', updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300), 'failed_at', now())) WHERE id = p_order;
  UPDATE public.wallet_operation_keys SET result = jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after) WHERE id = v_key;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.ff_failed_refunded', 'order', p_order::text, jsonb_build_object('reason', left(COALESCE(p_reason, ''), 200), 'amount_usd', v_debit.amount_usd, 'user_id', v_order.user_id));
  RETURN jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after);
END $function$;

REVOKE ALL ON FUNCTION public.nova_ff_work(integer), public.nova_ff_hold(uuid, text), public.nova_ff_set_ref(uuid, text), public.nova_ff_complete(uuid, text), public.nova_ff_fail(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_freefire_allow_request(uuid), public.nova_freefire_record_check(uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_ff_work(integer), public.nova_ff_hold(uuid, text), public.nova_ff_set_ref(uuid, text), public.nova_ff_complete(uuid, text), public.nova_ff_fail(uuid, text) TO nova_boost_backend;
GRANT EXECUTE ON FUNCTION public.nova_freefire_allow_request(uuid), public.nova_freefire_record_check(uuid, text, text, text, text) TO nova_boost_api;
