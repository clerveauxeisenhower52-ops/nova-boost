-- Codes de parrainage : les nouveaux commencent par CASH ; les anciens codes NOVA restent valables.
-- À exécuter avec le rôle nova_boost_owner. Le déploiement du site ne l'exécute pas tout seul.
BEGIN;

ALTER TABLE public.referral_codes DROP CONSTRAINT IF EXISTS referral_codes_code_check;
ALTER TABLE public.referral_codes ADD CONSTRAINT referral_codes_code_check CHECK (code ~ '^(NOVA|CASH)[A-HJ-NP-Z2-9]{6}$');

-- Anciens codes d'un membre qui a changé de code : les liens déjà partagés continuent de marcher.
CREATE TABLE IF NOT EXISTS public.referral_code_aliases (
  code text PRIMARY KEY CHECK (code ~ '^(NOVA|CASH)[A-HJ-NP-Z2-9]{6}$'),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.referral_code_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_code_aliases FROM PUBLIC, nova_boost_app, nova_boost_api;

DO $mig$
DECLARE r record; d text;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname, p.proname) IN (('nova_private','referral_code_for'), ('public','nova_referral_apply'))
  LOOP
    d := pg_get_functiondef(r.oid);
    IF r.proname = 'referral_code_for' THEN
      d := replace(d, 'v_code := ''NOVA'';', 'v_code := ''CASH'';');
    ELSE
      d := replace(d, '''^NOVA[A-HJ-NP-Z2-9]{6}$''', '''^(NOVA|CASH)[A-HJ-NP-Z2-9]{6}$''');
      d := replace(d, E'  IF v_ref IS NULL THEN RETURN', E'  IF v_ref IS NULL THEN SELECT user_id INTO v_ref FROM public.referral_code_aliases WHERE code = v_code; END IF;\n  IF v_ref IS NULL THEN RETURN');
      d := replace(d, 'rejoint Nova Boost avec', 'rejoint Cash Boost avec');
    END IF;
    EXECUTE d;
  END LOOP;
END $mig$;

-- Demande du propriétaire : son code passe en CASH, l'ancien reste valable.
INSERT INTO public.referral_code_aliases(code, user_id)
  SELECT code, user_id FROM public.referral_codes WHERE code = 'NOVA4WDX4C' ON CONFLICT (code) DO NOTHING;
UPDATE public.referral_codes SET code = 'CASH4WDX4C' WHERE code = 'NOVA4WDX4C';

COMMIT;
