-- À exécuter à la publication : ajoute l'ID du joueur aux achats lvlkey perdus (Season Pass).
CREATE OR REPLACE FUNCTION public.nova_lvl_lost() RETURNS jsonb
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
 select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
  select o.id as order_id, s.code as service_code, o.metadata->'pack'->>'code' as pack_code,
         o.metadata->'target'->>'player_id' as player_id, o.updated_at as since
  from public.orders o join public.services s on s.id = o.service_id
  where o.status = 'processing' and o.provider_reference like 'lvl:%' and o.updated_at > now() - interval '1 day'
    and not exists (select 1 from nova_private.lvl_suivi l where l.order_id = o.id)) t $function$;
