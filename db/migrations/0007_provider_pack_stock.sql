-- Stock fournisseur (lecture seule) pour Netflix et Nintendo, sur le modele d'Apple.
-- Aucun identifiant d'offre ni cout copie depuis Cash Boost : l'association se fait par montant lors de la synchronisation.
CREATE TABLE IF NOT EXISTS public.provider_pack_stock (
  service_code text NOT NULL,
  pack_code text NOT NULL,
  provider_category text NOT NULL,
  usd_amount numeric NOT NULL CHECK (usd_amount > 0),
  provider_offer_id text,
  provider_stock integer CHECK (provider_stock IS NULL OR provider_stock >= 0),
  stock_checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (service_code, pack_code),
  FOREIGN KEY (service_code, pack_code) REFERENCES public.service_packs(service_code, code) ON DELETE CASCADE
);
ALTER TABLE public.provider_pack_stock ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS provider_pack_stock_backend ON public.provider_pack_stock;
CREATE POLICY provider_pack_stock_backend ON public.provider_pack_stock FOR ALL TO nova_boost_backend USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS provider_pack_stock_api_admin ON public.provider_pack_stock;
CREATE POLICY provider_pack_stock_api_admin ON public.provider_pack_stock FOR ALL TO nova_boost_api USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());
REVOKE ALL ON public.provider_pack_stock FROM PUBLIC;
GRANT SELECT, UPDATE ON public.provider_pack_stock TO nova_boost_api, nova_boost_backend;

INSERT INTO public.provider_pack_stock (service_code, pack_code, provider_category, usd_amount)
SELECT p.service_code, p.code, CASE p.service_code WHEN 'netflix_card_usd' THEN 'netflix_us' ELSE 'nintendo_us' END, p.quantity
FROM public.service_packs p WHERE p.service_code IN ('netflix_card_usd','nintendo_eshop_usa')
ON CONFLICT (service_code, pack_code) DO NOTHING;

-- Lecture publique : uniquement stock, date de controle et indicateur 'mapped' (jamais l'identifiant d'offre).
CREATE OR REPLACE FUNCTION public.nova_provider_stock(p_service text)
RETURNS TABLE(pack_code text, provider_stock integer, stock_checked_at timestamptz, mapped boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.pack_code, s.provider_stock, s.stock_checked_at, (s.provider_offer_id IS NOT NULL)
  FROM public.provider_pack_stock s WHERE s.service_code = p_service ORDER BY s.usd_amount
$$;
REVOKE ALL ON FUNCTION public.nova_provider_stock(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_provider_stock(text)
  TO nova_boost_webhook, nova_boost_api, nova_boost_backend, nova_boost_staging_api;
