-- Xbox 1 USD, acheté chez lvlkey.
INSERT INTO public.service_packs (service_code,code,label,kind,quantity,price_htg,sort,active) VALUES ('xbox_usa','xbox_1_usd','Xbox 1 USD','gift_card',1,170,0,true) ON CONFLICT DO NOTHING;
INSERT INTO public.gift_pack_costs (service_code,pack_code,cost_usd,provider_category,provider_offer_id) VALUES ('xbox_usa','xbox_1_usd',1.00,'xbox_us','1_usd') ON CONFLICT DO NOTHING;
-- Cartes lvlkey en attente (nom conservé) : Netflix 75 et Xbox 1, avec 5 % de marge.
CREATE OR REPLACE FUNCTION public.nova_lvl_netflix_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(sum(c.cost_usd * 1.05), 0) FROM public.orders o
  JOIN public.services s ON s.id = o.service_id
  JOIN public.gift_pack_costs c ON c.service_code = s.code AND c.pack_code = o.metadata #>> '{pack,code}'
  WHERE (s.code, c.pack_code) IN (('netflix_card_usd','nf75'), ('xbox_usa','xbox_1_usd'))
    AND o.status IN ('pending','processing') AND o.provider_reference IS NULL
    AND o.created_at > now() - interval '3 days'
$$;
