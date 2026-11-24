-- 0033 Plasma One : plus de limite par commande ni par jour (demande du propriétaire).
-- Les colonnes restent obligatoires : on met des valeurs très hautes. Minimum : 1 USDT.
-- Si le wallet n'a pas assez d'USDT ou de BNB, l'envoi attend et réessaie (nova_payout_hold), rien n'est perdu.
UPDATE public.crypto_payout_config SET max_usdt = 9999.99, daily_max_usdt = 9999999, updated_at = now() WHERE service_code = 'plasma_one';
