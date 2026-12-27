-- Retrouver un achat lvlkey dont la réponse s'est perdue (HTTP 500).
CREATE UNIQUE INDEX IF NOT EXISTS lvl_suivi_token_unique ON nova_private.lvl_suivi (token);
CREATE OR REPLACE FUNCTION public.nova_lvl_lost() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM (
    SELECT o.id AS order_id, s.code AS service_code, o.metadata->'pack'->>'code' AS pack_code, o.updated_at AS since
    FROM public.orders o JOIN public.services s ON s.id = o.service_id
    WHERE o.status = 'processing' AND o.provider_reference LIKE 'lvl:%' AND o.updated_at > now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM nova_private.lvl_suivi l WHERE l.order_id = o.id)) t
$$;
CREATE OR REPLACE FUNCTION public.nova_lvl_libre(p_token text, p_codes jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM nova_private.lvl_suivi WHERE token = p_token)
     AND NOT EXISTS (SELECT 1 FROM public.gift_codes g, jsonb_array_elements_text(g.codes) c, jsonb_array_elements_text(p_codes) n WHERE c.value = n.value)
$$;
REVOKE ALL ON FUNCTION public.nova_lvl_lost(), public.nova_lvl_libre(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_lost(), public.nova_lvl_libre(text,jsonb) TO nova_boost_backend;
