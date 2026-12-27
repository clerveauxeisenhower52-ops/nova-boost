-- Relevé automatique des coûts (src/fowgame-costs.js). À appliquer AVANT de fusionner le code.
-- price_sync_config.enabled = false : seuls les coûts changent, jamais les prix de vente.
BEGIN;
CREATE TABLE IF NOT EXISTS public.price_sync_config (id boolean PRIMARY KEY DEFAULT true CHECK (id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO public.price_sync_config DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.price_sync_ref (service_code text NOT NULL, pack_code text NOT NULL, ref_price numeric NOT NULL, ref_cost numeric NOT NULL, last_price numeric NOT NULL, PRIMARY KEY (service_code, pack_code));
REVOKE ALL ON public.price_sync_config, public.price_sync_ref FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nova_sync_packs(p_service text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'kind', p.kind, 'quantity', p.quantity, 'label', p.label, 'cost', nova_private.pack_cost_usd(p.service_code, p.code))), '[]'::jsonb)
  FROM public.service_packs p WHERE p.service_code = p_service AND p.active AND nova_private.pack_cost_usd(p.service_code, p.code) > 0 $$;

CREATE OR REPLACE FUNCTION public.nova_sync_cost(p_service text, p_code text, p_cost numeric) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE v_old numeric; v_price numeric; v_new numeric; r public.price_sync_ref%ROWTYPE;
BEGIN
  IF p_cost IS NULL OR p_cost <= 0 OR p_cost > 1000 THEN RETURN jsonb_build_object('status','invalid'); END IF;
  IF p_service = 'free_fire' THEN SELECT cost_usd INTO v_old FROM public.freefire_pack_costs WHERE pack_code = p_code FOR UPDATE;
  ELSIF p_service = 'pubg_mobile' THEN SELECT cost_usd INTO v_old FROM public.pubg_pack_costs WHERE pack_code = p_code FOR UPDATE;
  ELSIF p_service IN ('netflix_card_usd','roblox_global') THEN SELECT cost_usd INTO v_old FROM public.gift_pack_costs WHERE service_code = p_service AND pack_code = p_code FOR UPDATE;
  END IF;
  IF v_old IS NULL OR v_old <= 0 THEN RETURN jsonb_build_object('status','unknown'); END IF;
  IF abs(p_cost - v_old) > v_old * 0.15 THEN RETURN jsonb_build_object('status','blocked','old',v_old); END IF;
  IF p_cost <> v_old THEN
    IF p_service = 'free_fire' THEN UPDATE public.freefire_pack_costs SET cost_usd = p_cost, updated_at = now() WHERE pack_code = p_code;
    ELSIF p_service = 'pubg_mobile' THEN UPDATE public.pubg_pack_costs SET cost_usd = p_cost, updated_at = now() WHERE pack_code = p_code;
    ELSE UPDATE public.gift_pack_costs SET cost_usd = p_cost, updated_at = now() WHERE service_code = p_service AND pack_code = p_code;
    END IF;
  END IF;
  IF NOT coalesce((SELECT enabled FROM public.price_sync_config), false) THEN
    DELETE FROM public.price_sync_ref WHERE service_code = p_service AND pack_code = p_code;
    RETURN jsonb_build_object('status','cost_only','old',v_old);
  END IF;
  SELECT price_htg INTO v_price FROM public.service_packs WHERE service_code = p_service AND code = p_code FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','cost_only','old',v_old); END IF;
  SELECT * INTO r FROM public.price_sync_ref WHERE service_code = p_service AND pack_code = p_code;
  IF NOT FOUND OR r.last_price <> v_price THEN r.ref_price := v_price; r.ref_cost := v_old; END IF;
  IF p_cost = r.ref_cost THEN v_new := r.ref_price;
  ELSE v_new := greatest(5, ceil(round(r.ref_price * p_cost / r.ref_cost / 5, 6)) * 5, ceil(round(p_cost * 120 / 5, 6)) * 5);
  END IF;
  INSERT INTO public.price_sync_ref VALUES (p_service, p_code, r.ref_price, r.ref_cost, v_new)
    ON CONFLICT (service_code, pack_code) DO UPDATE SET ref_price = EXCLUDED.ref_price, ref_cost = EXCLUDED.ref_cost, last_price = EXCLUDED.last_price;
  IF v_new <> v_price THEN UPDATE public.service_packs SET price_htg = v_new, updated_at = now() WHERE service_code = p_service AND code = p_code; END IF;
  RETURN jsonb_build_object('status','updated','old',v_old,'price_old',v_price,'price_new',v_new);
END $$;

REVOKE ALL ON FUNCTION public.nova_sync_packs(text), public.nova_sync_cost(text,text,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_sync_packs(text), public.nova_sync_cost(text,text,numeric) TO nova_boost_backend;
COMMIT;
