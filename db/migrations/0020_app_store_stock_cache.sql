-- Nova Boost 0020 : cache de disponibilité des packs Apple App Store.
-- Les identifiants d'offres FazerCards restent NULL jusqu'à vérification du catalogue fournisseur.
-- Aucun achat, débit ou appel fournisseur n'est effectué par cette migration.

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_store_pack_costs (
  pack_id text PRIMARY KEY,
  service_code text NOT NULL DEFAULT 'apple_gift_card',
  fazer_offer_id text UNIQUE,
  provider_stock integer CHECK (provider_stock IS NULL OR provider_stock >= 0),
  stock_checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_store_pack_costs_pack_fk
    FOREIGN KEY (service_code, pack_id) REFERENCES public.service_packs(service_code, code)
    DEFERRABLE INITIALLY DEFERRED
);

-- Remplit uniquement les références de packs déjà présentes dans le catalogue.
-- Les IDs d'offres fournisseur ne sont volontairement pas devinés.
INSERT INTO public.app_store_pack_costs (pack_id, service_code)
SELECT code, service_code
FROM public.service_packs
WHERE service_code = 'apple_gift_card'
ON CONFLICT (pack_id) DO NOTHING;

ALTER TABLE public.app_store_pack_costs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_store_pack_costs_backend ON public.app_store_pack_costs;
CREATE POLICY app_store_pack_costs_backend
  ON public.app_store_pack_costs
  FOR ALL TO nova_boost_backend
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.app_store_pack_costs FROM PUBLIC, nova_boost_api, nova_boost_app, nova_boost_webhook;
GRANT SELECT, UPDATE ON public.app_store_pack_costs TO nova_boost_backend;

COMMIT;
