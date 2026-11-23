-- nova_service_packs : le stock vient d'app_store_pack_costs (Apple) ou, a defaut, de provider_pack_stock (Netflix, Nintendo).
CREATE OR REPLACE FUNCTION public.nova_service_packs(p_service_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF public.current_auth_user_id() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF p_service_code IS NULL OR length(p_service_code) > 64 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'service_code', p_service_code,
    'packs', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'code', sp.code,
          'label', sp.label,
          'kind', sp.kind,
          'quantity', sp.quantity,
          'price_htg', sp.price_htg,
          'stock', COALESCE(c.provider_stock, ps.provider_stock),
          'stock_checked_at', COALESCE(c.stock_checked_at, ps.stock_checked_at)
        ) ORDER BY sp.sort, sp.code
      )
      FROM public.service_packs sp
      LEFT JOIN public.app_store_pack_costs c
        ON c.pack_id = sp.code AND c.service_code = sp.service_code
      LEFT JOIN public.provider_pack_stock ps
        ON ps.pack_code = sp.code AND ps.service_code = sp.service_code
      WHERE sp.service_code = p_service_code AND sp.active
    ), '[]'::jsonb)
  );
END
$function$;
