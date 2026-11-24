-- 0034 Pocket Option : même parcours que Plasma One (USDT BEP20 envoyés automatiquement depuis le wallet partagé).
-- Prix comme Cash Boost : 142 HTG par USDT + 10,56 % de frais (≈ 157 HTG par USDT). De 10 à 500 USDT par commande, pas de plafond journalier.
INSERT INTO public.crypto_payout_config(service_code, network, rate_htg, fee_pct, min_usdt, max_usdt, daily_max_usdt)
VALUES ('pocket_option', 'bsc', 142, 10.56, 10, 500, 9999999)
ON CONFLICT (service_code) DO UPDATE SET rate_htg = EXCLUDED.rate_htg, fee_pct = EXCLUDED.fee_pct, min_usdt = EXCLUDED.min_usdt,
  max_usdt = EXCLUDED.max_usdt, daily_max_usdt = EXCLUDED.daily_max_usdt, updated_at = now();
UPDATE public.services SET is_active = true WHERE code = 'pocket_option';
