-- 0049 Prix des services USDT modifiables depuis l'espace admin (Plasma One, Binance USDT, Pocket Option, Karta) :
-- taux HTG, frais (%), frais minimum, paliers de frais réduits, minimum et maximum par commande.
-- Réservé aux rôles owner et admin (même contrôle que l'interrupteur des services). Chaque changement est noté
-- dans audit_logs (valeurs avant / après). Le prix d'une commande est toujours recalculé par le serveur
-- (nova_wallet_purchase) avec la configuration du moment : un changement s'applique tout de suite aux nouvelles commandes.

CREATE OR REPLACE FUNCTION public.nova_admin_payout_configs()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF nova_private.actor_with_role(ARRAY['owner','admin']) IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  RETURN jsonb_build_object('ok', true, 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'service_code', c.service_code, 'name', coalesce(s.name, c.service_code), 'is_active', coalesce(s.is_active, false),
      'rate_htg', c.rate_htg, 'fee_pct', c.fee_pct, 'min_fee_usdt', c.min_fee_usdt,
      'tier_from_usdt', c.tier_from_usdt, 'tier_fee_pct', c.tier_fee_pct,
      'tier2_from_usdt', c.tier2_from_usdt, 'tier2_fee_pct', c.tier2_fee_pct,
      'min_usdt', c.min_usdt, 'max_usdt', c.max_usdt, 'auto_send', c.auto_send, 'updated_at', c.updated_at)
      ORDER BY coalesce(s.name, c.service_code)), '[]'::jsonb)
    FROM public.crypto_payout_config c LEFT JOIN public.services s ON s.code = c.service_code));
END $function$;

CREATE OR REPLACE FUNCTION public.nova_admin_payout_config_set(p_service text, p_rate_htg numeric, p_fee_pct numeric,
  p_min_fee_usdt numeric, p_tier_from_usdt numeric, p_tier_fee_pct numeric, p_tier2_from_usdt numeric, p_tier2_fee_pct numeric,
  p_min_usdt numeric, p_max_usdt numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin']); v_old public.crypto_payout_config%ROWTYPE;
  bad constant jsonb := jsonb_build_object('ok', false, 'status', 'invalid_input');
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  IF p_service IS NULL OR p_rate_htg IS NULL OR p_fee_pct IS NULL OR p_min_fee_usdt IS NULL OR p_min_usdt IS NULL OR p_max_usdt IS NULL THEN
    RETURN bad || jsonb_build_object('field', 'required');
  END IF;
  -- Deux décimales au plus partout (comme les montants des commandes).
  IF p_rate_htg <> round(p_rate_htg, 2) OR p_fee_pct <> round(p_fee_pct, 2) OR p_min_fee_usdt <> round(p_min_fee_usdt, 2)
     OR p_min_usdt <> round(p_min_usdt, 2) OR p_max_usdt <> round(p_max_usdt, 2)
     OR p_tier_from_usdt <> round(p_tier_from_usdt, 2) OR p_tier_fee_pct <> round(p_tier_fee_pct, 2)
     OR p_tier2_from_usdt <> round(p_tier2_from_usdt, 2) OR p_tier2_fee_pct <> round(p_tier2_fee_pct, 2) THEN
    RETURN bad || jsonb_build_object('field', 'decimals');
  END IF;
  -- Garde-fous contre une faute de frappe (ex. 1450 au lieu de 145).
  IF p_rate_htg < 50 OR p_rate_htg > 1000 THEN RETURN bad || jsonb_build_object('field', 'rate_htg'); END IF;
  IF p_fee_pct < 0 OR p_fee_pct > 50 THEN RETURN bad || jsonb_build_object('field', 'fee_pct'); END IF;
  IF p_min_fee_usdt < 0 OR p_min_fee_usdt > 50 THEN RETURN bad || jsonb_build_object('field', 'min_fee_usdt'); END IF;
  IF p_min_usdt <= 0 OR p_min_usdt > 10000 THEN RETURN bad || jsonb_build_object('field', 'min_usdt'); END IF;
  IF p_max_usdt < p_min_usdt OR p_max_usdt > 100000 THEN RETURN bad || jsonb_build_object('field', 'max_usdt'); END IF;
  -- Paliers : « à partir de » et « % » vont ensemble ; le second palier commence après le premier.
  IF (p_tier_from_usdt IS NULL) <> (p_tier_fee_pct IS NULL) THEN RETURN bad || jsonb_build_object('field', 'tier'); END IF;
  IF (p_tier2_from_usdt IS NULL) <> (p_tier2_fee_pct IS NULL) THEN RETURN bad || jsonb_build_object('field', 'tier2'); END IF;
  IF p_tier_from_usdt IS NOT NULL AND (p_tier_from_usdt <= 0 OR p_tier_fee_pct < 0 OR p_tier_fee_pct > 50) THEN
    RETURN bad || jsonb_build_object('field', 'tier');
  END IF;
  IF p_tier2_from_usdt IS NOT NULL AND (p_tier_from_usdt IS NULL OR p_tier2_from_usdt <= p_tier_from_usdt OR p_tier2_fee_pct < 0 OR p_tier2_fee_pct > 50) THEN
    RETURN bad || jsonb_build_object('field', 'tier2');
  END IF;

  SELECT * INTO v_old FROM public.crypto_payout_config WHERE service_code = p_service FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  UPDATE public.crypto_payout_config SET rate_htg = p_rate_htg, fee_pct = p_fee_pct, min_fee_usdt = p_min_fee_usdt,
      tier_from_usdt = p_tier_from_usdt, tier_fee_pct = p_tier_fee_pct, tier2_from_usdt = p_tier2_from_usdt, tier2_fee_pct = p_tier2_fee_pct,
      min_usdt = p_min_usdt, max_usdt = p_max_usdt, updated_at = now()
    WHERE service_code = p_service;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (v_actor, 'payout_config.update', 'service', p_service, jsonb_build_object(
    'before', jsonb_build_object('rate_htg', v_old.rate_htg, 'fee_pct', v_old.fee_pct, 'min_fee_usdt', v_old.min_fee_usdt,
      'tier_from_usdt', v_old.tier_from_usdt, 'tier_fee_pct', v_old.tier_fee_pct, 'tier2_from_usdt', v_old.tier2_from_usdt,
      'tier2_fee_pct', v_old.tier2_fee_pct, 'min_usdt', v_old.min_usdt, 'max_usdt', v_old.max_usdt),
    'after', jsonb_build_object('rate_htg', p_rate_htg, 'fee_pct', p_fee_pct, 'min_fee_usdt', p_min_fee_usdt,
      'tier_from_usdt', p_tier_from_usdt, 'tier_fee_pct', p_tier_fee_pct, 'tier2_from_usdt', p_tier2_from_usdt,
      'tier2_fee_pct', p_tier2_fee_pct, 'min_usdt', p_min_usdt, 'max_usdt', p_max_usdt)));
  RETURN jsonb_build_object('ok', true, 'status', 'updated');
END $function$;

REVOKE ALL ON FUNCTION public.nova_admin_payout_configs() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_admin_payout_config_set(text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_admin_payout_configs() TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_admin_payout_config_set(text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric) TO nova_boost_api;
