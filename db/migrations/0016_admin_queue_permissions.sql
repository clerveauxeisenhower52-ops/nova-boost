-- Return server-derived capabilities so the admin UI can hide actions unavailable to the actor.
CREATE OR REPLACE FUNCTION public.nova_admin_queue(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit,50),1),100);
  v_finance boolean := nova_private.actor_with_role(ARRAY['owner','finance']) IS NOT NULL;
  v_orders boolean := nova_private.actor_with_role(ARRAY['owner','admin','finance']) IS NOT NULL;
  v_services boolean := nova_private.actor_with_role(ARRAY['owner','admin']) IS NOT NULL;
BEGIN
  IF nova_private.actor_with_role(ARRAY['owner','admin','finance','support']) IS NULL THEN
    RETURN jsonb_build_object('ok',false,'status','forbidden');
  END IF;
  RETURN jsonb_build_object(
    'ok',true,
    'permissions',jsonb_build_object(
      'can_finance_actions',v_finance,
      'can_manage_orders',v_orders,
      'can_manage_services',v_services
    ),
    'payment_requests',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM (
      SELECT pr.id,pr.amount_usd,pr.method,pr.status,pr.reference,pr.created_at,pf.email
      FROM public.payment_requests pr LEFT JOIN public.profiles pf ON pf.id=pr.user_id
      WHERE pr.status IN ('pending','under_review') ORDER BY pr.created_at LIMIT v_limit
    ) x),'[]'::jsonb),
    'withdrawals',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM (
      SELECT w.id,w.amount_usd,w.network,w.destination,w.status,w.created_at,pf.email,
        CASE WHEN v_finance THEN w.payout_nonce ELSE NULL END AS payout_nonce
      FROM public.withdrawals w LEFT JOIN public.profiles pf ON pf.id=w.user_id
      WHERE w.status IN ('pending','processing') ORDER BY w.created_at LIMIT v_limit
    ) x),'[]'::jsonb),
    'orders',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM (
      SELECT o.id,o.amount_usd,o.status,o.created_at,o.metadata->'target' AS target,
        s.code AS service_code,s.name AS service_name,s.category AS service_category,pf.email
      FROM public.orders o LEFT JOIN public.services s ON s.id=o.service_id
      LEFT JOIN public.profiles pf ON pf.id=o.user_id
      WHERE o.status IN ('pending','processing') ORDER BY o.created_at LIMIT v_limit
    ) x),'[]'::jsonb),
    'services',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.display_order,x.name) FROM (
      SELECT s.code,s.name,s.category,s.is_active,s.display_order FROM public.services s
    ) x),'[]'::jsonb)
  );
END
$function$;