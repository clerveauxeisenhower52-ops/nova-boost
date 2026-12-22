-- 0052 Meru : recharge manuelle d'un compte Meru (identifié par son e-mail), tarifs copiés de Plasma One.
BEGIN;
ALTER TABLE public.crypto_payout_config DROP CONSTRAINT IF EXISTS crypto_payout_config_network_check;
ALTER TABLE public.crypto_payout_config ADD CONSTRAINT crypto_payout_config_network_check CHECK (network IN ('bsc','meru'));

-- Inactif tant que le site n'affiche pas la page Meru.
INSERT INTO public.services(code, name, category, description, is_active, display_order)
SELECT 'meru', 'Meru', 'finance', 'Recharge ton compte Meru', false, 35
WHERE NOT EXISTS (SELECT 1 FROM public.services WHERE code = 'meru');

INSERT INTO public.crypto_payout_config(service_code, network, rate_htg, fee_pct, min_fee_usdt, tier_from_usdt, tier_fee_pct,
  tier2_from_usdt, tier2_fee_pct, min_usdt, max_usdt, daily_max_usdt, auto_send)
SELECT 'meru', 'meru', rate_htg, fee_pct, min_fee_usdt, tier_from_usdt, tier_fee_pct,
  tier2_from_usdt, tier2_fee_pct, min_usdt, max_usdt, daily_max_usdt, false
FROM public.crypto_payout_config WHERE service_code = 'plasma_one'
ON CONFLICT (service_code) DO NOTHING;

-- Pour Meru, la destination est un e-mail au lieu d'une adresse 0x.
-- Les parenthèses autour du CASE sont obligatoires : sinon PL/pgSQL coupe la condition au premier THEN.
DO $do$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'nova_wallet_purchase';
  IF position('v_cfg.network = ''meru''' IN d) > 0 THEN RETURN; END IF;
  n := replace(d,
    $a$IF v_addr !~ '^0x[0-9a-fA-F]{40}$' OR lower(v_addr) = '0x0000000000000000000000000000000000000000' THEN$a$,
    $b$IF (CASE WHEN v_cfg.network = 'meru' THEN length(v_addr) > 120 OR v_addr !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
     ELSE v_addr !~ '^0x[0-9a-fA-F]{40}$' OR lower(v_addr) = '0x0000000000000000000000000000000000000000' END) THEN$b$);
  IF n = d THEN RAISE EXCEPTION 'nova_wallet_purchase a changé : migration Meru annulée'; END IF;
  EXECUTE n;
END $do$;
COMMIT;
