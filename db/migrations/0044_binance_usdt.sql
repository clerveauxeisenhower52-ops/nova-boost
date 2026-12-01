-- 0044 Binance USDT : même parcours que Plasma One et Pocket Option. Les USDT (BEP20) partent automatiquement
-- du wallet partagé vers l'adresse de dépôt Binance du client (réseau BNB Smart Chain).
-- Prix choisi par le propriétaire : 143 HTG par USDT + 10 % de frais (157,30 HTG par USDT). De 10 à 500 USDT par commande.
INSERT INTO public.crypto_payout_config(service_code, network, rate_htg, fee_pct, min_usdt, max_usdt, daily_max_usdt)
VALUES ('binance_usdt', 'bsc', 143, 10, 10, 500, 9999999)
ON CONFLICT (service_code) DO UPDATE SET rate_htg = EXCLUDED.rate_htg, fee_pct = EXCLUDED.fee_pct, min_usdt = EXCLUDED.min_usdt,
  max_usdt = EXCLUDED.max_usdt, daily_max_usdt = EXCLUDED.daily_max_usdt, updated_at = now();
UPDATE public.services SET is_active = true WHERE code = 'binance_usdt';

-- « Adresses déjà utilisées » : aussi pour Binance USDT.
CREATE OR REPLACE FUNCTION public.nova_my_orders(p_limit integer DEFAULT 50, p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_uid uuid := public.current_auth_user_id();
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF;
  RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (
    SELECT o.id, o.status, o.amount_usd, o.created_at, o.updated_at, s.code AS service_code, s.name AS service_name,
           o.metadata->'pack'->>'label' AS pack_label,
           CASE WHEN o.metadata->'target'->>'player_id' IS NOT NULL THEN o.metadata->'target'->>'player_id' END AS player_id,
           CASE WHEN s.code IN ('plasma_one','pocket_option','binance_usdt') AND o.status IN ('completed','delivered')
                THEN o.metadata->'target'->>'address' END AS usdt_address,
           (r.order_id IS NOT NULL) AS reviewed, r.rating AS review_rating
      FROM public.orders o
      LEFT JOIN public.services s ON s.id = o.service_id
      LEFT JOIN public.order_reviews r ON r.order_id = o.id
     WHERE o.user_id = v_uid AND (p_status IS NULL OR o.status = p_status)
     ORDER BY o.created_at DESC LIMIT least(greatest(coalesce(p_limit,50),1),200)) t));
END $function$;
