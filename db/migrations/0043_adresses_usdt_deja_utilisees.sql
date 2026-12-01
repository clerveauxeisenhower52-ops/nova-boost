-- Plasma One et Pocket Option : « Mes commandes » renvoie aussi l'adresse USDT des commandes réussies
-- (champ usdt_address), pour que la page de commande propose les adresses déjà utilisées.
-- Le client ne lit que ses propres commandes (même contrôle qu'avant : current_auth_user_id()).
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
           CASE WHEN s.code IN ('plasma_one','pocket_option') AND o.status IN ('completed','delivered')
                THEN o.metadata->'target'->>'address' END AS usdt_address,
           (r.order_id IS NOT NULL) AS reviewed, r.rating AS review_rating
      FROM public.orders o
      LEFT JOIN public.services s ON s.id = o.service_id
      LEFT JOIN public.order_reviews r ON r.order_id = o.id
     WHERE o.user_id = v_uid AND (p_status IS NULL OR o.status = p_status)
     ORDER BY o.created_at DESC LIMIT least(greatest(coalesce(p_limit,50),1),200)) t));
END $function$;
