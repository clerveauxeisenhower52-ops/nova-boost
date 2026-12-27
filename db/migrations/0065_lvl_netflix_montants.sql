-- Recharge lvlkey pour Netflix et Roblox : une commande n'est comptée que si le site a noté que la carte
-- est disponible chez lvlkey à un prix acceptable, moins cher que FowGame, et que seul le solde manque.
-- Si une recharge lvlkey a échoué, la commande n'est plus réservée à lvlkey : FowGame peut la compter.
CREATE OR REPLACE FUNCTION public.nova_lvl_netflix_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(sum(c.cost_usd * 1.05), 0)
  FROM public.orders o
  JOIN public.services s ON s.id = o.service_id
  JOIN public.gift_pack_costs c ON c.service_code = s.code AND c.pack_code = o.metadata #>> '{pack,code}'
  WHERE ((s.code, c.pack_code) = ('xbox_usa','xbox_1_usd')
    OR (s.code IN ('netflix_card_usd','roblox_global')
      AND o.metadata #>> '{fulfil,reason}' ~* '(lvlkey : solde insuffisant|solde lvlkey insuffisant)'
      AND NOT EXISTS (SELECT 1 FROM public.lvlkey_refills r
        WHERE r.status = 'failed' AND (NOT r.reviewed OR r.updated_at > now() - interval '15 minutes'))))
    AND o.status IN ('pending','processing') AND o.provider_reference IS NULL
    AND o.created_at > now() - interval '3 days' AND o.created_at <= now() - interval '3 minutes'
$$;

-- nova_gc_work effaçait le motif en prenant la commande : la recharge lancée au même moment se trompait
-- de fournisseur. Le motif est maintenant gardé, avec l'heure de prise en charge.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.nova_gc_work(integer)'::regprocedure);
  IF position('o.metadata->''fulfil''' in d) = 0 THEN
    n := replace(d, 'jsonb_build_object(''fulfil'', jsonb_build_object(''locked_at'', now()))',
      'jsonb_build_object(''fulfil'', COALESCE(o.metadata->''fulfil'', ''{}''::jsonb) || jsonb_build_object(''locked_at'', now()))');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans nova_gc_work'; END IF;
    EXECUTE n;
  END IF;
END $do$;

-- Une seule recharge en route à la fois : FowGame attend aussi qu'une recharge lvlkey soit créditée
-- (lvlkey attend déjà FowGame). Une recharge échouée ne compte pas.
DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.nova_fow_refill_state()'::regprocedure);
  IF position('lvlkey_refills' in d) = 0 THEN
    d := replace(d, 'where status in (''creating'',''created'',''sending''))',
      'where status in (''creating'',''created'',''sending'')) or exists(select 1 from public.lvlkey_refills where status in (''sending'',''sent''))');
    IF position('lvlkey_refills' in d) = 0 THEN RAISE EXCEPTION 'condition introuvable dans nova_fow_refill_state'; END IF;
    EXECUTE d;
  END IF;
END $do$;
