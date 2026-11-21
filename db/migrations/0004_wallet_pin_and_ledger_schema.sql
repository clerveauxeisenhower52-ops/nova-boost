-- Nova Boost staging only (Neon branch nova-auth-rls-test). Never run on production.
-- Applied BEFORE migrations/20261120_harden_financial_functions.sql, which defines
-- the nova_* functions (CREATE OR REPLACE) with the authenticated-identity guard.
-- Order: 0004 (this file) -> migrations/20261120_harden_financial_functions.sql -> 0005.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS nova_private;
REVOKE ALL ON SCHEMA nova_private FROM PUBLIC;

DO $f$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_api') THEN
    CREATE ROLE nova_boost_api NOLOGIN;
  END IF;
END $f$;
GRANT USAGE ON SCHEMA public TO nova_boost_api;

-- PIN: bcrypt hash, lock after 5 failures (15 min), single-use 2-minute authorizations.
CREATE TABLE IF NOT EXISTS public.wallet_pin_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  pin_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.wallet_pin_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('purchase','transfer','withdraw')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '2 minutes'),
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_pin_auth_user_idx
  ON public.wallet_pin_authorizations (user_id, created_at DESC);
ALTER TABLE public.wallet_pin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_pin_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_pin_credentials, public.wallet_pin_authorizations
  FROM PUBLIC, nova_boost_app, nova_boost_webhook, nova_boost_api;

-- Database-level idempotence: one debit and one refund per order.
CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_one_debit_per_order
  ON public.wallet_transactions (order_id) WHERE type = 'debit' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_one_refund_per_order
  ON public.wallet_transactions (order_id) WHERE type = 'refund' AND order_id IS NOT NULL;

-- Atomic single-use consumption of a PIN authorization (row_count must be 1).
CREATE OR REPLACE FUNCTION nova_private.consume_pin_authorization(p_auth uuid, p_user uuid, p_action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
DECLARE n integer;
BEGIN
  IF p_auth IS NULL OR p_user IS NULL THEN RETURN false; END IF;
  UPDATE public.wallet_pin_authorizations SET used_at = now()
   WHERE id = p_auth AND user_id = p_user AND action = p_action
     AND used_at IS NULL AND expires_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $f$;
REVOKE ALL ON FUNCTION nova_private.consume_pin_authorization(uuid,uuid,text) FROM PUBLIC;
