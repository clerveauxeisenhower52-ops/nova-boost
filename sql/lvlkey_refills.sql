CREATE TABLE IF NOT EXISTS public.lvlkey_refills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amount numeric NOT NULL CHECK (amount > 0 AND amount <= 20),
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
