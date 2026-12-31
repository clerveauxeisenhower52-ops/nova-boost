-- 0074 : un achat lvlkey refusé pour une raison passagère (402 solde, 429 trop de requêtes) repasse en attente.
-- Appelée par src/lvlkey-refus.js. Seulement si aucun numéro de commande lvlkey n'existe. Peut être rejouée sans effet.
CREATE OR REPLACE FUNCTION public.nova_lvl_retry(p_order uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  UPDATE public.orders
     SET status = 'pending', provider_reference = NULL, updated_at = now(),
         metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300), 'held_at', now()))
   WHERE id = p_order AND status = 'processing' AND provider_reference = 'lvl:' || p_order::text
     AND NOT EXISTS (SELECT 1 FROM nova_private.lvl_suivi l WHERE l.order_id = p_order);
  RETURN FOUND;
END $function$;

REVOKE ALL ON FUNCTION public.nova_lvl_retry(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_retry(uuid, text) TO nova_boost_backend;
