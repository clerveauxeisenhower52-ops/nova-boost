-- Free Fire et PUBG : achat que lvlkey aurait pris si son solde avait suffi, pour la recharge automatique.
CREATE OR REPLACE FUNCTION public.nova_lvl_missed(p_order uuid, p_price numeric) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  UPDATE public.orders SET metadata = metadata || jsonb_build_object('lvl_manque', p_price, 'lvl_manque_at', now())
  WHERE id = p_order AND p_price > 0 AND p_price <= 120 AND NOT metadata ? 'lvl_manque'
$$;

-- La commande est-elle réservée à la recharge lvlkey ? Non si FowGame l'a prise ou si une recharge lvlkey
-- a échoué. Sinon 30 minutes, plus 10 minutes après le crédit pour laisser le temps d'acheter.
CREATE OR REPLACE FUNCTION public.nova_lvl_reserve(p_meta jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(p_meta ? 'lvl_manque_at' AND coalesce(p_meta->>'route', '') <> 'fow'
    AND NOT EXISTS (SELECT 1 FROM public.lvlkey_refills r
      WHERE r.status = 'failed' AND (NOT r.reviewed OR r.updated_at > now() - interval '15 minutes'))
    AND ((p_meta->>'lvl_manque_at')::timestamptz > now() - interval '30 minutes'
      OR EXISTS (SELECT 1 FROM public.lvlkey_refills r
        WHERE r.status = 'completed' AND r.created_at >= (p_meta->>'lvl_manque_at')::timestamptz
          AND r.updated_at > now() - interval '10 minutes')), false)
$$;

-- Seulement les commandes pas encore achetées : une commande livrée par FowGame ne recharge plus lvlkey.
CREATE OR REPLACE FUNCTION public.nova_lvl_jeux_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(sum((o.metadata->>'lvl_manque')::numeric), 0) FROM public.orders o
  WHERE o.status IN ('pending','processing') AND o.provider_reference IS NULL
    AND o.created_at > now() - interval '3 days' AND o.created_at <= now() - interval '3 minutes'
    AND public.nova_lvl_reserve(o.metadata)
$$;
REVOKE ALL ON FUNCTION public.nova_lvl_missed(uuid,numeric), public.nova_lvl_jeux_needed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_missed(uuid,numeric), public.nova_lvl_jeux_needed() TO nova_boost_backend;
