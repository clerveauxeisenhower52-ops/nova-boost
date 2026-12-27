-- La recherche des achats perdus a besoin du joueur et de la quantité (Season Pass, Free Fire, PUBG).
CREATE OR REPLACE FUNCTION public.nova_lvl_lost() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM (
    SELECT o.id AS order_id, s.code AS service_code, o.metadata->'pack'->>'code' AS pack_code, o.updated_at AS since,
      o.metadata #>> '{target,player_id}' AS player_id, o.metadata #>> '{pack,kind}' AS pack_kind, o.metadata #>> '{pack,quantity}' AS pack_quantity
    FROM public.orders o JOIN public.services s ON s.id = o.service_id
    WHERE o.status = 'processing' AND o.provider_reference LIKE 'lvl:%' AND o.updated_at > now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM nova_private.lvl_suivi l WHERE l.order_id = o.id)) t
$$;
