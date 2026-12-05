-- 0050 Prix des packs (Free Fire, PUBG Mobile, Blood Strike, Poppo Live, Apple, Netflix, Nintendo) modifiables depuis
-- l'espace admin, comme les prix USDT (migration 0049). Le prix payé reste celui de service_packs.price_htg, lu par le
-- serveur au moment de l'achat (nova_wallet_purchase_pack) : un changement s'applique tout de suite aux nouvelles commandes.
-- Réservé aux rôles owner et admin. Chaque changement est noté dans audit_logs (avant / après).
-- Garde-fou : un prix ne peut pas descendre sous 120 HTG par dollar de coût fournisseur (faute de frappe = vente à perte).

-- Coût fournisseur (USD) d'un pack, selon le service.
CREATE OR REPLACE FUNCTION nova_private.pack_cost_usd(p_service text, p_code text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE p_service
    WHEN 'free_fire' THEN (SELECT cost_usd FROM public.freefire_pack_costs WHERE pack_code = p_code)
    WHEN 'pubg_mobile' THEN (SELECT cost_usd FROM public.pubg_pack_costs WHERE pack_code = p_code)
    WHEN 'blood_strike' THEN (SELECT cost_usd FROM public.bloodstrike_pack_costs WHERE pack_code = p_code)
    WHEN 'poppo_live' THEN (SELECT cost_usd FROM public.poppo_pack_costs WHERE pack_code = p_code)
    ELSE (SELECT cost_usd FROM public.gift_pack_costs WHERE service_code = p_service AND pack_code = p_code)
  END
$function$;
REVOKE ALL ON FUNCTION nova_private.pack_cost_usd(text, text) FROM PUBLIC;

-- Liste des services qui ont des packs, puis les packs d'un service (avec le coût fournisseur pour comparer).
CREATE OR REPLACE FUNCTION public.nova_admin_packs(p_service text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF nova_private.actor_with_role(ARRAY['owner','admin']) IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  RETURN jsonb_build_object('ok', true,
    'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.service_code, 'name', t.name, 'count', t.n) ORDER BY t.name), '[]'::jsonb)
      FROM (SELECT p.service_code, coalesce(max(s.name), p.service_code) AS name, count(*) AS n
              FROM public.service_packs p LEFT JOIN public.services s ON s.code = p.service_code GROUP BY p.service_code) t),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'label', p.label, 'kind', p.kind, 'quantity', p.quantity,
        'price_htg', p.price_htg, 'active', p.active, 'cost_usd', nova_private.pack_cost_usd(p.service_code, p.code), 'updated_at', p.updated_at)
        ORDER BY p.sort, p.price_htg), '[]'::jsonb)
      FROM public.service_packs p WHERE p.service_code = p_service));
END $function$;

-- Change le prix et / ou l'état (affiché ou caché) d'un pack.
CREATE OR REPLACE FUNCTION public.nova_admin_pack_set(p_service text, p_code text, p_price_htg numeric, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin']); v_old public.service_packs%ROWTYPE; v_cost numeric;
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  IF p_service IS NULL OR p_code IS NULL OR p_price_htg IS NULL OR p_active IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input', 'field', 'required'); END IF;
  IF p_price_htg <= 0 OR p_price_htg > 1000000 OR p_price_htg <> round(p_price_htg, 2) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input', 'field', 'price_htg');
  END IF;
  SELECT * INTO v_old FROM public.service_packs WHERE service_code = p_service AND code = p_code FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  v_cost := nova_private.pack_cost_usd(p_service, p_code);
  IF v_cost IS NOT NULL AND v_cost > 0 AND p_price_htg < v_cost * 120 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input', 'field', 'below_cost', 'min_htg', ceil(v_cost * 120));
  END IF;
  IF v_old.price_htg = p_price_htg AND v_old.active = p_active THEN RETURN jsonb_build_object('ok', true, 'status', 'unchanged'); END IF;
  UPDATE public.service_packs SET price_htg = p_price_htg, active = p_active, updated_at = now() WHERE service_code = p_service AND code = p_code;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (v_actor, 'pack.update', 'service_pack', p_service || '/' || p_code, jsonb_build_object(
    'before', jsonb_build_object('price_htg', v_old.price_htg, 'active', v_old.active),
    'after', jsonb_build_object('price_htg', p_price_htg, 'active', p_active)));
  RETURN jsonb_build_object('ok', true, 'status', 'updated');
END $function$;

-- Augmente ou baisse d'un pourcentage tous les packs d'un service (arrondi aux 5 HTG supérieurs).
-- Tout ou rien : si un seul pack passerait sous le garde-fou du coût, rien n'est changé.
CREATE OR REPLACE FUNCTION public.nova_admin_packs_adjust(p_service text, p_pct numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin']); r record; v_new numeric; v_cost numeric; v_n integer := 0; v_changes jsonb := '[]'::jsonb;
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  IF p_service IS NULL OR p_pct IS NULL OR p_pct = 0 OR p_pct < -50 OR p_pct > 100 OR p_pct <> round(p_pct, 2) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input', 'field', 'pct');
  END IF;
  FOR r IN SELECT * FROM public.service_packs WHERE service_code = p_service ORDER BY sort, code FOR UPDATE LOOP
    v_new := greatest(5, ceil(r.price_htg * (100 + p_pct) / 100 / 5) * 5);
    v_cost := nova_private.pack_cost_usd(p_service, r.code);
    IF v_cost IS NOT NULL AND v_cost > 0 AND v_new < v_cost * 120 THEN
      RETURN jsonb_build_object('ok', false, 'status', 'invalid_input', 'field', 'below_cost', 'pack', r.label, 'min_htg', ceil(v_cost * 120));
    END IF;
    IF v_new > 1000000 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input', 'field', 'price_htg', 'pack', r.label); END IF;
    v_changes := v_changes || jsonb_build_object('code', r.code, 'before', r.price_htg, 'after', v_new);
  END LOOP;
  IF jsonb_array_length(v_changes) = 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  UPDATE public.service_packs p SET price_htg = (c->>'after')::numeric, updated_at = now()
    FROM jsonb_array_elements(v_changes) c WHERE p.service_code = p_service AND p.code = c->>'code' AND p.price_htg <> (c->>'after')::numeric;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (v_actor, 'packs.adjust', 'service', p_service, jsonb_build_object('pct', p_pct, 'changes', v_changes));
  RETURN jsonb_build_object('ok', true, 'status', 'updated', 'changed', v_n);
END $function$;

REVOKE ALL ON FUNCTION public.nova_admin_packs(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_admin_pack_set(text, text, numeric, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_admin_packs_adjust(text, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_admin_packs(text) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_admin_pack_set(text, text, numeric, boolean) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_admin_packs_adjust(text, numeric) TO nova_boost_api;
