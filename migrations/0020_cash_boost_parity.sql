-- Migration 0020: Cash Boost parity modules (additive).
-- Adds settings, push subscriptions, crypto deposits, anti-fraud, assistant
-- requests, additional game/service packs, provider costs, player validation
-- and guest rate-limit logs. No existing table is altered or dropped.

CREATE TABLE IF NOT EXISTS public.settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  is_admin boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.used_transactions (
  id_transaction text PRIMARY KEY,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  amount_htg numeric,
  used_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.used_images (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  image_hash text NOT NULL UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.assistant_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crypto_deposit_addresses (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  idx integer NOT NULL UNIQUE DEFAULT nextval('crypto_addr_idx_seq'::regclass),
  address text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crypto_deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  network text NOT NULL CHECK (network IN ('plasma','bsc')),
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  from_address text,
  to_address text NOT NULL,
  amount_usdt numeric NOT NULL CHECK (amount_usdt > 0),
  rate_htg numeric NOT NULL,
  amount_htg numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'credited' CHECK (status IN ('credited','below_min')),
  swept_tx text,
  swept_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network, tx_hash, log_index)
);

CREATE TABLE IF NOT EXISTS public.crypto_scan_state (
  network text PRIMARY KEY CHECK (network IN ('plasma','bsc')),
  last_block bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crypto_sweep_status (
  network text PRIMARY KEY CHECK (network IN ('plasma','bsc')),
  treasury_address text,
  native_symbol text,
  native_balance numeric,
  sweeps_left integer,
  low_gas boolean NOT NULL DEFAULT false,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  alert_key text,
  alerted_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.crypto_unrecognized (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  address text NOT NULL,
  network text NOT NULL,
  token_symbol text NOT NULL,
  token_contract text NOT NULL,
  amount numeric NOT NULL,
  status text NOT NULL DEFAULT 'open',
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.fazercards_refills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id text UNIQUE,
  amount_usd numeric NOT NULL,
  send_amount text,
  address text,
  status text NOT NULL DEFAULT 'creating' CHECK (status IN ('creating','created','sending','sent','completed','failed','expired')),
  tx_hash text,
  error text,
  orders_count integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  completed_at timestamptz,
  alerted_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.fazercards_one_time_test_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id text NOT NULL UNIQUE,
  amount_usd numeric NOT NULL CHECK (amount_usd = 1),
  send_amount text NOT NULL,
  address text NOT NULL,
  network text NOT NULL CHECK (lower(network) IN ('bep20','bsc','bep-20')),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','sending','sent','failed','expired')),
  tx_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.freefire_packs (
  id text PRIMARY KEY,
  label text NOT NULL,
  kind text NOT NULL DEFAULT 'diamonds' CHECK (kind IN ('diamonds','subscription','pass')),
  diamonds integer,
  price_htg numeric NOT NULL CHECK (price_htg > 0),
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.freefire_pack_costs (
  pack_id text PRIMARY KEY REFERENCES public.freefire_packs(id) ON DELETE CASCADE,
  fazer_product text NOT NULL,
  fazer_offer_id text,
  cost_usd numeric NOT NULL CHECK (cost_usd > 0)
);

CREATE TABLE IF NOT EXISTS public.freefire_state (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.freefire_player_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  player_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('valid','invalid','not_recognized','unavailable','wrong_region')),
  region text,
  player_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.freefire_validate_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.freefire_validate_guest_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip_hash text NOT NULL CHECK (ip_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pubg_packs (
  id text PRIMARY KEY,
  label text NOT NULL,
  uc integer NOT NULL CHECK (uc > 0),
  price_htg numeric NOT NULL CHECK (price_htg > 0),
  active boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.pubg_pack_costs (
  pack_id text PRIMARY KEY REFERENCES public.pubg_packs(id) ON DELETE CASCADE,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric CHECK (cost_usd IS NULL OR cost_usd > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pubg_validate_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pubg_player_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  player_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('valid','invalid','wrong_region','unavailable')),
  region text,
  player_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.poppo_packs (
  id text PRIMARY KEY,
  label text NOT NULL,
  coins integer NOT NULL,
  price_htg numeric NOT NULL,
  active boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.poppo_pack_costs (
  pack_id text PRIMARY KEY REFERENCES public.poppo_packs(id) ON DELETE CASCADE,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.poppo_player_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  player_id text NOT NULL,
  status text NOT NULL,
  region text,
  player_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.poppo_validate_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.netflix_packs (
  id text PRIMARY KEY,
  label text NOT NULL,
  usd integer NOT NULL CHECK (usd > 0),
  price_htg numeric NOT NULL CHECK (price_htg > 0),
  active boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.netflix_pack_costs (
  pack_id text PRIMARY KEY REFERENCES public.netflix_packs(id) ON DELETE CASCADE,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric CHECK (cost_usd IS NULL OR cost_usd > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  provider_stock integer,
  stock_checked_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.netflix_codes (
  order_id text PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  codes jsonb NOT NULL,
  provider_order_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_store_packs (
  id text PRIMARY KEY,
  label text NOT NULL,
  usd integer NOT NULL CHECK (usd > 0),
  price_htg numeric NOT NULL CHECK (price_htg > 0),
  active boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.app_store_pack_costs (
  pack_id text PRIMARY KEY REFERENCES public.app_store_packs(id) ON DELETE CASCADE,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  provider_stock integer,
  stock_checked_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.app_store_codes (
  order_id text PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  codes jsonb NOT NULL,
  provider_order_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.nintendo_packs (
  id text PRIMARY KEY,
  label text NOT NULL,
  usd integer NOT NULL CHECK (usd > 0),
  price_htg numeric NOT NULL CHECK (price_htg > 0),
  active boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.nintendo_pack_costs (
  pack_id text PRIMARY KEY REFERENCES public.nintendo_packs(id) ON DELETE CASCADE,
  fazer_product text,
  fazer_offer_id text,
  cost_usd numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  provider_stock integer,
  stock_checked_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.nintendo_codes (
  order_id text PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  codes jsonb NOT NULL,
  provider_order_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.game_id_guest_validate_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  game text NOT NULL CHECK (game IN ('pubg','bloodstrike')),
  ip_hash text NOT NULL CHECK (ip_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS crypto_addr_idx_seq;

-- Enable RLS on user-facing tables; SECURITY DEFINER functions remain authoritative.
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crypto_deposit_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crypto_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crypto_unrecognized ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS push_subscriptions_self ON public.push_subscriptions
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY IF NOT EXISTS assistant_requests_self ON public.assistant_requests
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY IF NOT EXISTS crypto_addresses_self ON public.crypto_deposit_addresses
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY IF NOT EXISTS crypto_deposits_self ON public.crypto_deposits
  FOR SELECT USING (user_id = auth.uid());
CREATE POLICY IF NOT EXISTS crypto_unrecognized_self ON public.crypto_unrecognized
  FOR SELECT USING (user_id = auth.uid());
CREATE POLICY IF NOT EXISTS order_reviews_self ON public.order_reviews
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
