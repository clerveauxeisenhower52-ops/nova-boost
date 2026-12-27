-- Free Fire et PUBG : achats que lvlkey aurait pris si son solde avait suffi, pour la recharge automatique.
CREATE OR REPLACE FUNCTION public.nova_lvl_missed(p_order uuid, p_price numeric) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  UPDATE public.orders SET metadata = metadata || jsonb_build_object('lvl_manque', p_price, 'lvl_manque_at', now())
  WHERE id = p_order AND p_price > 0 AND p_price <= 90 AND NOT metadata ? 'lvl_manque'
$$;
-- Commandes encore en attente, plus les achats manqués depuis le dernier envoi (24 h au plus, 60 $ au plus).
CREATE OR REPLACE FUNCTION public.nova_lvl_jeux_needed() RETURNS numeric
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT least(coalesce(sum((o.metadata->>'lvl_manque')::numeric), 0), 60) FROM public.orders o
  WHERE o.created_at > now() - interval '24 hours' AND o.metadata ? 'lvl_manque'
    AND ((o.status IN ('pending','processing') AND o.provider_reference IS NULL)
      OR (o.status <> 'refunded' AND (o.metadata->>'lvl_manque_at')::timestamptz >
          coalesce((SELECT max(created_at) FROM public.lvlkey_refills WHERE tx_hash IS NOT NULL), '-infinity')))
$$;
REVOKE ALL ON FUNCTION public.nova_lvl_missed(uuid,numeric), public.nova_lvl_jeux_needed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_missed(uuid,numeric), public.nova_lvl_jeux_needed() TO nova_boost_backend;
