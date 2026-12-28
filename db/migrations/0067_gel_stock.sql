-- Gel des packs en rupture : le relevé des coûts note si un fournisseur peut livrer chaque pack.
-- Un relevé de plus de 3 heures ne bloque plus rien (un relevé en panne ne gèle pas la boutique).
CREATE TABLE IF NOT EXISTS public.pack_availability (
  service_code text NOT NULL,
  pack_code text NOT NULL,
  available boolean NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (service_code, pack_code)
);
ALTER TABLE public.pack_availability OWNER TO nova_boost_owner;
ALTER TABLE public.pack_availability ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_availability FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nova_sync_availability(p_service text, p_code text, p_available boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  INSERT INTO public.pack_availability(service_code, pack_code, available)
  SELECT p_service, p_code, p_available WHERE p_available IS NOT NULL
  ON CONFLICT (service_code, pack_code) DO UPDATE SET available = EXCLUDED.available, checked_at = now()
$$;
ALTER FUNCTION public.nova_sync_availability(text, text, boolean) OWNER TO nova_boost_owner;
REVOKE ALL ON FUNCTION public.nova_sync_availability(text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_sync_availability(text, text, boolean) TO nova_boost_backend;

CREATE OR REPLACE FUNCTION public.nova_pack_out(p_service text, p_code text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.pack_availability WHERE service_code = p_service AND pack_code = p_code
    AND NOT available AND checked_at > now() - interval '3 hours')
$$;
ALTER FUNCTION public.nova_pack_out(text, text) OWNER TO nova_boost_owner;
REVOKE ALL ON FUNCTION public.nova_pack_out(text, text) FROM PUBLIC;

-- Affichage : ajoute « unavailable » à chaque pack (le reste est inchangé).
CREATE OR REPLACE FUNCTION public.nova_service_packs(p_service_code text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$ BEGIN IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_service_code IS NULL OR length(p_service_code) > 64 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; RETURN jsonb_build_object('ok', true, 'service_code', p_service_code, 'packs', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', sp.code, 'label', sp.label, 'kind', sp.kind, 'quantity', sp.quantity, 'price_htg', sp.price_htg, 'stock', COALESCE(c.provider_stock, ps.provider_stock), 'stock_checked_at', COALESCE(c.stock_checked_at, ps.stock_checked_at), 'unavailable', public.nova_pack_out(sp.service_code, sp.code)) ORDER BY sp.sort, sp.code) FROM public.service_packs sp LEFT JOIN public.app_store_pack_costs c ON c.pack_id = sp.code AND c.service_code = sp.service_code LEFT JOIN public.provider_pack_stock ps ON ps.pack_code = sp.code AND ps.service_code = sp.service_code WHERE sp.service_code = p_service_code AND sp.active), '[]'::jsonb)); END $function$;

-- Achat : un pack gelé est refusé avant tout débit. L'ancienne fonction est gardée telle quelle derrière.
ALTER FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) RENAME TO nova_wallet_purchase_pack_core;
REVOKE ALL ON FUNCTION public.nova_wallet_purchase_pack_core(uuid, uuid, text, text, jsonb, uuid) FROM PUBLIC, nova_boost_api;

CREATE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN
  -- Une demande déjà enregistrée passe : la fonction d'origine renvoie le même résultat.
  IF p_user IS NOT NULL AND public.current_auth_user_id() IS NOT DISTINCT FROM p_user
     AND public.nova_pack_out(p_service_code, p_pack_code)
     AND NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = p_user AND request_id = p_request_id) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable');
  END IF;
  RETURN public.nova_wallet_purchase_pack_core(p_user, p_request_id, p_service_code, p_pack_code, p_target, p_pin_authorization);
END $$;
ALTER FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) OWNER TO nova_boost_owner;
REVOKE ALL ON FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) TO nova_boost_api;

-- Netflix et Nintendo : livrés par FowGame ou lvlkey, l'ancien stock FazerCards ne bloque plus l'achat.
-- Apple reste livré par FazerCards : sa vérification ne change pas.
DO $do$
DECLARE d text; ancien text := $a$IN ('apple_gift_card','netflix_card_usd','nintendo_eshop_usa')$a$;
BEGIN
  SELECT pg_get_functiondef('public.nova_wallet_purchase_pack_core(uuid,uuid,text,text,jsonb,uuid)'::regprocedure) INTO d;
  IF position(ancien in d) = 0 THEN RAISE EXCEPTION 'Contrôle de stock FazerCards introuvable'; END IF;
  EXECUTE replace(d, ancien, $b$IN ('apple_gift_card')$b$);
END $do$;
