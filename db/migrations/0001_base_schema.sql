-- Nova Boost base schema, exported from Neon staging (branch nova-auth-rls-test).
-- Staging only. Never run on production without review.
-- Idempotent: safe to replay. Run BEFORE 0002 and the later migrations.
-- Requires Neon Auth to be provisioned first (table neon_auth."user").
-- Order: 0001 -> 0002 -> 0003 -> 0004 -> migrations/20261120_harden_financial_functions.sql -> 0005 -> 0006.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS nova_private;
REVOKE ALL ON SCHEMA nova_private FROM PUBLIC;

-- Roles without login (the login role is created separately and made a member of these).
DO $r$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_api') THEN CREATE ROLE nova_boost_api NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_app') THEN CREATE ROLE nova_boost_app NOLOGIN; END IF;
END $r$;

-- ---- Tables ----
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES neon_auth."user"(id) ON DELETE RESTRICT,
  email text NOT NULL,
  display_name text,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS profiles_email_idx ON public.profiles (email);

CREATE TABLE IF NOT EXISTS public.admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject uuid NOT NULL UNIQUE REFERENCES neon_auth."user"(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role = ANY (ARRAY['owner','admin','support','finance'])),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON public.audit_logs (actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  category text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 0,
  min_amount_usd numeric CHECK (min_amount_usd IS NULL OR min_amount_usd > 0),
  max_amount_usd numeric,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (max_amount_usd IS NULL OR max_amount_usd >= min_amount_usd)
);

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  service_id uuid REFERENCES public.services(id) ON DELETE RESTRICT,
  provider_id uuid REFERENCES public.providers(id) ON DELETE RESTRICT,
  amount_usd numeric NOT NULL CHECK (amount_usd > 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status = ANY (ARRAY['pending','processing','completed','failed','cancelled','refunded'])),
  provider_reference text,
  request_id uuid NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON public.orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON public.orders (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.order_refund_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status = ANY (ARRAY['pending','processing','refunded','failed'])),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gift_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  codes jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount_usd numeric NOT NULL CHECK (amount_usd > 0),
  method text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status = ANY (ARRAY['pending','under_review','approved','rejected','cancelled'])),
  reference text,
  proof_object_key text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid
);
CREATE INDEX IF NOT EXISTS payment_requests_user_created_idx ON public.payment_requests (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS payment_requests_user_request_uidx
  ON public.payment_requests (user_id, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE RESTRICT,
  balance_usd numeric NOT NULL DEFAULT 0 CHECK (balance_usd >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  is_frozen boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  public_code text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS wallets_public_code_uidx ON public.wallets (public_code);

CREATE TABLE IF NOT EXISTS public.wallet_operation_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  operation_type text NOT NULL
    CHECK (operation_type = ANY (ARRAY['purchase','credit','debit','refund','transfer','withdraw','withdraw_release'])),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_id, operation_type)
);

CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.wallets(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  order_id uuid REFERENCES public.orders(id) ON DELETE RESTRICT,
  operation_key_id uuid REFERENCES public.wallet_operation_keys(id) ON DELETE RESTRICT,
  type text NOT NULL
    CHECK (type = ANY (ARRAY['credit','debit','refund','adjustment','transfer_in','transfer_out','withdrawal_hold','withdrawal_release'])),
  amount_usd numeric NOT NULL CHECK (amount_usd > 0),
  balance_before numeric NOT NULL CHECK (balance_before >= 0),
  balance_after numeric NOT NULL CHECK (balance_after >= 0),
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_transactions_user_created_idx ON public.wallet_transactions (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_one_debit_per_order
  ON public.wallet_transactions (order_id) WHERE type = 'debit' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_one_refund_per_order
  ON public.wallet_transactions (order_id) WHERE type = 'refund' AND order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wallet_pin_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  pin_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0 AND failed_attempts <= 5),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.wallet_pin_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action = ANY (ARRAY['purchase','transfer','withdraw'])),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '2 minutes'),
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_pin_auth_user_idx ON public.wallet_pin_authorizations (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.wallet_xfer_attempts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind = ANY (ARRAY['lookup','transfer'])),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_xfer_attempts_idx ON public.wallet_xfer_attempts (user_id, kind, created_at DESC);

CREATE TABLE IF NOT EXISTS public.withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount_usd numeric NOT NULL CHECK (amount_usd > 0),
  destination text NOT NULL,
  network text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status = ANY (ARRAY['pending','processing','completed','failed','cancelled'])),
  payout_locked_at timestamptz,
  payout_nonce uuid,
  provider_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid
);
CREATE INDEX IF NOT EXISTS withdrawals_user_created_idx ON public.withdrawals (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS withdrawals_user_request_uidx
  ON public.withdrawals (user_id, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_notifications_user_idx ON public.user_notifications (user_id, created_at DESC);

-- ---- Identity helpers used by RLS and by the SECURITY DEFINER functions ----
CREATE OR REPLACE FUNCTION public.current_auth_user_id()
RETURNS uuid LANGUAGE sql STABLE
AS $function$
  SELECT NULLIF((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$function$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users a
    WHERE a.auth_subject = public.current_auth_user_id() AND a.is_active = true
  )
$function$;

-- ---- Row level security (all tables) ----
ALTER TABLE public.admin_users               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_codes                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_refund_claims       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_requests          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.providers                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_operation_keys     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_pin_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_pin_credentials    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_xfer_attempts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.withdrawals               ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_users_admin_only ON public.admin_users;
CREATE POLICY admin_users_admin_only ON public.admin_users FOR ALL USING (is_active_admin()) WITH CHECK (is_active_admin());
DROP POLICY IF EXISTS audit_logs_admin_only ON public.audit_logs;
CREATE POLICY audit_logs_admin_only ON public.audit_logs FOR SELECT USING (is_active_admin());
DROP POLICY IF EXISTS gift_codes_select_self ON public.gift_codes;
CREATE POLICY gift_codes_select_self ON public.gift_codes FOR SELECT USING (user_id = current_auth_user_id());
DROP POLICY IF EXISTS order_refund_claims_admin_only ON public.order_refund_claims;
CREATE POLICY order_refund_claims_admin_only ON public.order_refund_claims FOR ALL USING (is_active_admin()) WITH CHECK (is_active_admin());
DROP POLICY IF EXISTS orders_select_self_or_admin ON public.orders;
CREATE POLICY orders_select_self_or_admin ON public.orders FOR SELECT USING (user_id = current_auth_user_id() OR is_active_admin());
DROP POLICY IF EXISTS payment_requests_select_self_or_admin ON public.payment_requests;
CREATE POLICY payment_requests_select_self_or_admin ON public.payment_requests FOR SELECT USING (user_id = current_auth_user_id() OR is_active_admin());
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles FOR SELECT USING (id = current_auth_user_id() OR is_active_admin());
DROP POLICY IF EXISTS providers_admin_only ON public.providers;
CREATE POLICY providers_admin_only ON public.providers FOR ALL USING (is_active_admin()) WITH CHECK (is_active_admin());
DROP POLICY IF EXISTS services_select_active_or_admin ON public.services;
CREATE POLICY services_select_active_or_admin ON public.services FOR SELECT USING (is_active = true OR is_active_admin());
DROP POLICY IF EXISTS user_notifications_select_self ON public.user_notifications;
CREATE POLICY user_notifications_select_self ON public.user_notifications FOR SELECT USING (user_id = current_auth_user_id());
DROP POLICY IF EXISTS wallet_operation_keys_admin_only ON public.wallet_operation_keys;
CREATE POLICY wallet_operation_keys_admin_only ON public.wallet_operation_keys FOR ALL USING (is_active_admin()) WITH CHECK (is_active_admin());
DROP POLICY IF EXISTS wallet_transactions_select_self_or_admin ON public.wallet_transactions;
CREATE POLICY wallet_transactions_select_self_or_admin ON public.wallet_transactions FOR SELECT USING (user_id = current_auth_user_id() OR is_active_admin());
DROP POLICY IF EXISTS wallets_select_self_or_admin ON public.wallets;
CREATE POLICY wallets_select_self_or_admin ON public.wallets FOR SELECT USING (user_id = current_auth_user_id() OR is_active_admin());
DROP POLICY IF EXISTS withdrawals_select_self_or_admin ON public.withdrawals;
CREATE POLICY withdrawals_select_self_or_admin ON public.withdrawals FOR SELECT USING (user_id = current_auth_user_id() OR is_active_admin());
-- wallet_pin_authorizations, wallet_pin_credentials and wallet_xfer_attempts: RLS on, no policy
-- (reachable only through the SECURITY DEFINER functions).

COMMIT;
