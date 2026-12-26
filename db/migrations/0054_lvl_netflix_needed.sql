-- Montant (avec 5 % de marge) des Netflix 75 USD en attente d'achat chez lvlkey.
CREATE OR REPLACE FUNCTION public.nova_lvl_netflix_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(sum(c.cost_usd * 1.05), 0) FROM public.orders o
  JOIN public.services s ON s.id = o.service_id AND s.code = 'netflix_card_usd'
  JOIN public.gift_pack_costs c ON c.service_code = s.code AND c.pack_code = o.metadata #>> '{pack,code}'
  WHERE c.pack_code = 'nf75' AND o.status IN ('pending','processing') AND o.provider_reference IS NULL
    AND o.created_at > now() - interval '3 days'
$$;
REVOKE ALL ON FUNCTION public.nova_lvl_netflix_needed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_netflix_needed() TO nova_boost_backend;
