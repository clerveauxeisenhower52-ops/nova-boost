-- 0035 Plasma One : de 1 à 500 USDT par commande (demande du propriétaire), toujours sans plafond journalier.
UPDATE public.crypto_payout_config SET min_usdt = 1, max_usdt = 500, updated_at = now() WHERE service_code = 'plasma_one';
