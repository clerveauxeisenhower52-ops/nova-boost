-- 0032 Plasma One : taux de base + frais, affichés comme sur Cash Boost (« Taux en direct », Montant demandé, Frais, Total).
-- Prix payé = USDT × taux × (1 + frais / 100), arrondi au centime, toujours calculé ici (jamais par le navigateur).
-- Plasma One : 141 HTG par USDT + 10 % de frais (≈ 155,10 HTG par USDT).

ALTER TABLE public.crypto_payout_config ADD COLUMN IF NOT EXISTS fee_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (fee_pct >= 0 AND fee_pct <= 50);
UPDATE public.crypto_payout_config SET rate_htg = 141, fee_pct = 10, updated_at = now() WHERE service_code = 'plasma_one';

CREATE OR REPLACE FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_cfg public.crypto_payout_config%ROWTYPE; v_addr text; v_addr2 text; v_usdt numeric; v_amount numeric; v_res jsonb; v_order uuid;
BEGIN
  SELECT * INTO v_cfg FROM public.crypto_payout_config WHERE service_code = p_service_code;
  IF NOT FOUND THEN
    RETURN nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, p_amount_usd, p_target, p_pin_authorization, false);
  END IF;
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_target IS NULL OR jsonb_typeof(p_target) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  v_addr := btrim(COALESCE(p_target->>'address', ''));
  v_addr2 := btrim(COALESCE(p_target->>'address_confirm', ''));
  IF v_addr !~ '^0x[0-9a-fA-F]{40}$' OR lower(v_addr) = '0x0000000000000000000000000000000000000000' THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_address');
  END IF;
  IF lower(v_addr2) IS DISTINCT FROM lower(v_addr) THEN RETURN jsonb_build_object('ok', false, 'status', 'address_mismatch'); END IF;
  BEGIN v_usdt := (p_target->>'usdt')::numeric; EXCEPTION WHEN others THEN v_usdt := NULL; END;
  IF v_usdt IS NULL OR v_usdt <> round(v_usdt, 2) OR v_usdt < v_cfg.min_usdt OR v_usdt > v_cfg.max_usdt THEN
    RETURN jsonb_build_object('ok', false, 'status', 'amount_out_of_range');
  END IF;
  v_amount := round(v_usdt * v_cfg.rate_htg * (1 + v_cfg.fee_pct / 100), 2);
  v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_amount,
    jsonb_build_object('address', v_addr, 'usdt', v_usdt), p_pin_authorization, true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('payout', jsonb_build_object('usdt', v_usdt, 'rate_htg', v_cfg.rate_htg, 'fee_pct', v_cfg.fee_pct, 'network', v_cfg.network)), updated_at = now()
      WHERE id = v_order AND user_id = p_user;
    INSERT INTO public.crypto_payouts(order_id, user_id, service_code, network, to_address, amount_usdt)
      VALUES (v_order, p_user, p_service_code, v_cfg.network, v_addr, v_usdt);
    v_res := v_res || jsonb_build_object('usdt', v_usdt, 'amount_htg', v_amount);
  END IF;
  RETURN v_res;
END $function$;

CREATE OR REPLACE FUNCTION public.nova_payout_config(p_service text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v public.crypto_payout_config%ROWTYPE;
BEGIN
  IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  SELECT * INTO v FROM public.crypto_payout_config WHERE service_code = p_service;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
  RETURN jsonb_build_object('ok', true, 'network', v.network, 'rate_htg', v.rate_htg, 'fee_pct', v.fee_pct, 'min_usdt', v.min_usdt, 'max_usdt', v.max_usdt);
END $function$;
