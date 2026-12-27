-- Recharge lvlkey pour tous les montants Netflix : une commande n'est comptée que si le site a noté
-- que la carte est disponible chez lvlkey à un prix acceptable et que seul le solde manque.
CREATE OR REPLACE FUNCTION public.nova_lvl_netflix_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(sum(c.cost_usd * 1.05), 0)
  FROM public.orders o
  JOIN public.services s ON s.id = o.service_id
  JOIN public.gift_pack_costs c ON c.service_code = s.code AND c.pack_code = o.metadata #>> '{pack,code}'
  WHERE ((s.code, c.pack_code) IN (('xbox_usa','xbox_1_usd'), ('roblox_global','robux_100'), ('roblox_global','robux_300'),
      ('roblox_global','robux_800'), ('roblox_global','robux_1000'), ('roblox_global','robux_2500'))
    OR (s.code = 'netflix_card_usd'
      AND o.metadata #>> '{fulfil,reason}' ~* '(lvlkey : solde insuffisant|solde lvlkey insuffisant)'))
    AND o.status IN ('pending','processing') AND o.provider_reference IS NULL
    AND o.created_at > now() - interval '3 days'
$$;
