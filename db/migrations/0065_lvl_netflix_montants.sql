-- Recharge lvlkey pour Netflix et Roblox : une commande n'est comptée que si le site a noté que la carte
-- est disponible chez lvlkey à un prix acceptable, moins cher que FowGame, et que seul le solde manque.
CREATE OR REPLACE FUNCTION public.nova_lvl_netflix_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(sum(c.cost_usd * 1.05), 0)
  FROM public.orders o
  JOIN public.services s ON s.id = o.service_id
  JOIN public.gift_pack_costs c ON c.service_code = s.code AND c.pack_code = o.metadata #>> '{pack,code}'
  WHERE ((s.code, c.pack_code) = ('xbox_usa','xbox_1_usd')
    OR (s.code IN ('netflix_card_usd','roblox_global')
      AND o.metadata #>> '{fulfil,reason}' ~* '(lvlkey : solde insuffisant|solde lvlkey insuffisant)'))
    AND o.status IN ('pending','processing') AND o.provider_reference IS NULL
    AND o.created_at > now() - interval '3 days'
$$;
