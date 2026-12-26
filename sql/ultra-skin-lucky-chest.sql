-- À exécuter à la publication, après le déploiement du Worker.
UPDATE public.service_packs SET label = 'Ultra Skin Lucky Chest', updated_at = now()
  WHERE service_code = 'blood_strike' AND code = 'bs-lucky';
-- Coût FowGame, et plus aucune offre « Lucky Bag Week » chez FazerCards.
UPDATE public.bloodstrike_pack_costs SET cost_usd = 0.40, fazer_product = NULL, fazer_offer_id = NULL, updated_at = now()
  WHERE pack_code = 'bs-lucky';
