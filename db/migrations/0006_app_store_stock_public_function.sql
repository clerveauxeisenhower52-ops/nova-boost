-- Public, read-only view of Apple pack stock for the storefront.
-- app_store_pack_costs is protected by RLS (admin only); this SECURITY DEFINER function
-- exposes only pack_id, stock, check time and a boolean 'mapped' (never provider offer ids or costs).
CREATE OR REPLACE FUNCTION public.nova_app_store_stock()
RETURNS TABLE(pack_id text, provider_stock integer, stock_checked_at timestamptz, mapped boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.pack_id::text, c.provider_stock::integer, c.stock_checked_at, (c.fazer_offer_id IS NOT NULL)
  FROM public.app_store_pack_costs c ORDER BY c.pack_id
$$;

REVOKE ALL ON FUNCTION public.nova_app_store_stock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_app_store_stock()
  TO nova_boost_webhook, nova_boost_api, nova_boost_backend, nova_boost_staging_api;
