CREATE TABLE IF NOT EXISTS public.lvlkey_refills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amount numeric NOT NULL CHECK (amount > 0 AND amount <= 90),
  balance_before numeric NOT NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','completed','failed')),
  reviewed boolean NOT NULL DEFAULT false,
  nonce bigint,
  tx_hash text,
  raw_tx text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lvlkey_refills_one_active ON public.lvlkey_refills ((true))
  WHERE status IN ('sending','sent') OR (status = 'failed' AND NOT reviewed);
GRANT SELECT, INSERT, UPDATE ON public.lvlkey_refills TO nova_boost_backend;
CREATE OR REPLACE FUNCTION public.nova_lvl_needed() RETURNS numeric
  LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
  AS $$ SELECT coalesce(sum(c.cost_usd * 1.15), 0) FROM public.orders o
    JOIN public.services s ON s.id = o.service_id AND s.code = 'blood_strike'
    JOIN public.bloodstrike_pack_costs c ON c.pack_code = o.metadata #>> '{pack,code}'
    WHERE c.pack_code = 'bs-season' AND o.status IN ('pending','processing')
    AND o.provider_reference IS NULL AND o.created_at > now() - interval '3 days' $$;
REVOKE ALL ON FUNCTION public.nova_lvl_needed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_needed() TO nova_boost_backend;
