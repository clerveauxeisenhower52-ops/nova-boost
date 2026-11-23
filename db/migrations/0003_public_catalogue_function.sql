-- Staging only (Neon branch nova-auth-rls-test).
-- The Worker role nova_boost_webhook has no direct SELECT on public.services,
-- so /api/services failed with 'permission denied'. Expose only active,
-- non-sensitive catalogue columns through a SECURITY DEFINER function.
CREATE OR REPLACE FUNCTION public.list_active_services()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.display_order, s.name), '[]'::jsonb)
  FROM (
    SELECT code, name, category, description, is_active, display_order,
           min_amount_usd, max_amount_usd
    FROM public.services
    WHERE is_active = true
  ) s
$$;

REVOKE ALL ON FUNCTION public.list_active_services() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_active_services() TO nova_boost_webhook;
