-- 0073 : après une recharge lvlkey créditée, les commandes mises en attente faute de solde repartent tout de suite
-- (sinon elles attendent 2 minutes). Appelée par src/lvlkey-refill.js. Peut être rejouée sans effet.
CREATE OR REPLACE FUNCTION public.nova_lvl_release()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE n integer;
BEGIN
  UPDATE public.orders
     SET metadata = jsonb_set(metadata, '{fulfil,held_at}', to_jsonb(now() - interval '121 seconds'))
   WHERE status = 'pending' AND provider_reference IS NULL AND created_at > now() - interval '3 days'
     AND metadata ? 'lvl_manque'
     AND (metadata #>> '{fulfil,held_at}')::timestamptz > now() - interval '2 minutes';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;

REVOKE ALL ON FUNCTION public.nova_lvl_release() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_release() TO nova_boost_backend;
