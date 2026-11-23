-- 0023 : livraison automatique des cartes cadeaux (Netflix, Apple, Nintendo) via FazerCards.
-- Rejouable. Appliquée sur la branche de staging (test dans une transaction annulée : prise en charge,
-- suspension, code livré, double livraison refusée, remboursement unique, signalement unique).
-- gift_pack_costs : le coût fournisseur (cost_usd) est ta marge, à renseigner à part. Sans coût, la commande reste en attente.

CREATE TABLE IF NOT EXISTS public.gift_pack_costs (
  service_code text NOT NULL,
  pack_code text NOT NULL,
  provider_category text,
  provider_offer_id text NOT NULL,
  cost_usd numeric CHECK (cost_usd IS NULL OR cost_usd > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (service_code, pack_code)
);
ALTER TABLE public.gift_pack_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gift_pack_costs FROM PUBLIC;

INSERT INTO public.gift_pack_costs(service_code, pack_code, provider_category, provider_offer_id)
  SELECT service_code, pack_code, provider_category, provider_offer_id FROM public.provider_pack_stock WHERE provider_offer_id IS NOT NULL ON CONFLICT DO NOTHING;
INSERT INTO public.gift_pack_costs(service_code, pack_code, provider_category, provider_offer_id)
  SELECT service_code, pack_id, NULL, fazer_offer_id FROM public.app_store_pack_costs WHERE fazer_offer_id IS NOT NULL ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.nova_gc_work(p_limit integer DEFAULT 5) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_new jsonb; v_track jsonb;
BEGIN
  WITH svc AS (SELECT id, code FROM public.services WHERE code IN ('netflix_card_usd','apple_gift_card','nintendo_eshop_usa')),
  picked AS (
    SELECT o.id FROM public.orders o JOIN svc ON svc.id = o.service_id
    WHERE o.created_at > now() - interval '3 days'
      AND ((o.status = 'pending' AND COALESCE((o.metadata #>> '{fulfil,held_at}')::timestamptz, 'epoch'::timestamptz) < now() - interval '2 minutes')
        OR (o.status = 'processing' AND o.provider_reference IS NULL AND (o.metadata #>> '{fulfil,locked_at}') IS NOT NULL AND (o.metadata #>> '{fulfil,locked_at}')::timestamptz < now() - interval '3 minutes'))
    ORDER BY o.created_at LIMIT greatest(1, least(coalesce(p_limit, 5), 20)) FOR UPDATE OF o SKIP LOCKED
  ), upd AS (
    UPDATE public.orders o SET status = 'processing', updated_at = now(), metadata = o.metadata || jsonb_build_object('fulfil', jsonb_build_object('locked_at', now()))
    FROM picked WHERE o.id = picked.id RETURNING o.id, o.created_at, o.service_id, o.metadata
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', upd.id, 'created_at', upd.created_at, 'service_code', svc.code, 'pack_code', upd.metadata #>> '{pack,code}', 'pack_label', upd.metadata #>> '{pack,label}', 'provider_category', c.provider_category, 'provider_offer_id', c.provider_offer_id, 'cost_usd', c.cost_usd)), '[]'::jsonb)
  INTO v_new FROM upd JOIN svc ON svc.id = upd.service_id LEFT JOIN public.gift_pack_costs c ON c.service_code = svc.code AND c.pack_code = upd.metadata #>> '{pack,code}';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.id, 'created_at', t.created_at, 'provider_reference', t.provider_reference)), '[]'::jsonb)
  INTO v_track FROM (SELECT o.id, o.created_at, o.provider_reference FROM public.orders o JOIN public.services s ON s.id = o.service_id WHERE s.code IN ('netflix_card_usd','apple_gift_card','nintendo_eshop_usa') AND o.status = 'processing' AND o.provider_reference IS NOT NULL AND o.created_at > now() - interval '3 days' ORDER BY o.created_at LIMIT 10) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $function$;

CREATE OR REPLACE FUNCTION public.nova_gc_hold(p_order uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.orders SET status = 'pending', updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300), 'held_at', now()))
  WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

CREATE OR REPLACE FUNCTION public.nova_gc_set_ref(p_order uuid, p_ref text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_ref IS NULL OR length(p_ref) = 0 OR length(p_ref) > 100 THEN RETURN jsonb_build_object('ok', false); END IF;
  UPDATE public.orders SET provider_reference = p_ref, updated_at = now() WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

CREATE OR REPLACE FUNCTION public.nova_gc_complete(p_order uuid, p_ref text, p_codes jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
  IF p_codes IS NULL OR jsonb_typeof(p_codes) <> 'array' OR jsonb_array_length(p_codes) NOT BETWEEN 1 AND 20 OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_codes) e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') NOT BETWEEN 1 AND 200) THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_codes'); END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF;
  IF v_order.status <> 'processing' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state', 'current', v_order.status); END IF;
  INSERT INTO public.gift_codes(order_id, user_id, codes) VALUES (v_order.id, v_order.user_id, p_codes) ON CONFLICT (order_id) DO NOTHING;
  UPDATE public.orders SET status = 'completed', provider_reference = COALESCE(provider_reference, left(p_ref, 100)), updated_at = now(), metadata = metadata - 'fulfil' WHERE id = v_order.id;
  INSERT INTO public.user_notifications(user_id, kind, title, body) VALUES (v_order.user_id, 'gift_code', 'Gift Code disponible', 'Ta commande est livree.');
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.gc_delivered', 'order', v_order.id::text, jsonb_build_object('provider_reference', left(p_ref, 100), 'count', jsonb_array_length(p_codes)));
  RETURN jsonb_build_object('ok', true, 'status', 'delivered');
END $function$;

-- Échec définitif : commande « refunded » et solde recrédité une seule fois. Refusé si des codes ont déjà été livrés.
CREATE OR REPLACE FUNCTION public.nova_gc_fail(p_order uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_order public.orders%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_debit public.wallet_transactions%ROWTYPE; v_key uuid; v_after numeric; n integer;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF;
  IF v_order.status NOT IN ('pending', 'processing') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state', 'current', v_order.status); END IF;
  IF EXISTS (SELECT 1 FROM public.gift_codes WHERE order_id = p_order) THEN RETURN jsonb_build_object('ok', false, 'status', 'codes_already_delivered'); END IF;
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
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.gc_failed_refunded', 'order', p_order::text, jsonb_build_object('reason', left(COALESCE(p_reason, ''), 200), 'amount_usd', v_debit.amount_usd, 'user_id', v_order.user_id));
  RETURN jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after);
END $function$;

-- Signalement (une seule fois par commande) pour une commande à surveiller : visible dans audit_logs.
CREATE OR REPLACE FUNCTION public.nova_gc_flag(p_order uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  SELECT NULL, 'order.gc_attention', 'order', p_order::text, jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300))
  WHERE NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE action = 'order.gc_attention' AND target_id = p_order::text);
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

REVOKE ALL ON FUNCTION public.nova_gc_work(integer), public.nova_gc_hold(uuid, text), public.nova_gc_set_ref(uuid, text), public.nova_gc_complete(uuid, text, jsonb), public.nova_gc_fail(uuid, text), public.nova_gc_flag(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_gc_work(integer), public.nova_gc_hold(uuid, text), public.nova_gc_set_ref(uuid, text), public.nova_gc_complete(uuid, text, jsonb), public.nova_gc_fail(uuid, text), public.nova_gc_flag(uuid, text) TO nova_boost_backend;
