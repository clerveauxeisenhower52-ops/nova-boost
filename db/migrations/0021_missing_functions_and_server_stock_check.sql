-- 0021: fonctions SQL appelees par api.js et absentes de la base staging,
-- plus controle de stock cote serveur dans nova_wallet_purchase_pack.
-- Deja applique sur la branche Neon br-sparkling-hat-bbxvtni8 (base nova_boost).
-- Idempotent : peut etre rejoue sans effet de bord.

BEGIN;

-- ===== Tables =====
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_.-]{1,100}$'),
  value text NOT NULL CHECK (length(value) <= 2000),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.assistant_requests (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_requests_user_idx ON public.assistant_requests (user_id, created_at);

CREATE TABLE IF NOT EXISTS public.crypto_deposit_addresses (
  user_id uuid PRIMARY KEY,
  network text NOT NULL,
  address text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crypto_deposits (
  network text NOT NULL,
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  user_id uuid NOT NULL,
  from_address text NOT NULL,
  to_address text NOT NULL,
  amount_usdt numeric NOT NULL CHECK (amount_usdt > 0),
  rate_htg numeric NOT NULL CHECK (rate_htg > 0),
  amount_htg numeric NOT NULL CHECK (amount_htg > 0),
  status text NOT NULL DEFAULT 'recorded',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network, tx_hash, log_index)
);

CREATE TABLE IF NOT EXISTS public.game_player_checks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  game text NOT NULL,
  player_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('valid','invalid','unavailable')),
  region text,
  player_name text,
  trusted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_player_checks_idx ON public.game_player_checks (user_id, game, player_id, created_at);

CREATE TABLE IF NOT EXISTS public.game_validate_log (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  game text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_validate_log_idx ON public.game_validate_log (user_id, game, created_at);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE CHECK (length(endpoint) <= 500),
  p256dh text NOT NULL CHECK (length(p256dh) <= 500),
  auth text NOT NULL CHECK (length(auth) <= 500),
  is_admin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS public.used_images (
  image_hash text PRIMARY KEY CHECK (length(image_hash) <= 200),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.used_transactions (
  id_transaction text PRIMARY KEY CHECK (length(id_transaction) <= 200),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  amount_htg numeric NOT NULL CHECK (amount_htg > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crypto_deposit_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crypto_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_player_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_validate_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.used_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.used_transactions ENABLE ROW LEVEL SECURITY;

-- ===== Fonctions =====
CREATE OR REPLACE FUNCTION public.nova_settings_get()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ BEGIN IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; RETURN jsonb_build_object('ok', true, 'settings', COALESCE((SELECT jsonb_object_agg(key, value) FROM public.app_settings WHERE key !~ '^(private|secret)[._]'), '{}'::jsonb)); END $function$;

CREATE OR REPLACE FUNCTION public.nova_settings_set(p_key text, p_value text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE auth_subject = v_user AND is_active AND role IN ('owner','admin')) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF; IF p_key IS NULL OR p_key !~ '^[a-z0-9_.-]{1,100}$' OR p_value IS NULL OR length(p_value) > 2000 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; INSERT INTO public.app_settings (key, value, updated_by) VALUES (p_key, p_value, v_user) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = v_user, updated_at = now(); INSERT INTO public.audit_logs (actor_user_id, action, target_type, target_id, details) VALUES (v_user, 'settings.set', 'setting', p_key, jsonb_build_object('value_length', length(p_value))); RETURN jsonb_build_object('ok', true); END $function$;

CREATE OR REPLACE FUNCTION public.nova_push_subscription_upsert(p_endpoint text, p_p256dh text, p_auth text, p_is_admin boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); v_admin boolean; BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_endpoint IS NULL OR p_endpoint !~ '^https://' OR length(p_endpoint) > 500 OR coalesce(length(p_p256dh),0) NOT BETWEEN 1 AND 500 OR coalesce(length(p_auth),0) NOT BETWEEN 1 AND 500 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; v_admin := coalesce(p_is_admin, false) AND EXISTS (SELECT 1 FROM public.admin_users WHERE auth_subject = v_user AND is_active); IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = v_user) AND (SELECT count(*) FROM public.push_subscriptions WHERE user_id = v_user) >= 20 THEN RETURN jsonb_build_object('ok', false, 'status', 'too_many_attempts'); END IF; INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, is_admin) VALUES (v_user, p_endpoint, p_p256dh, p_auth, v_admin) ON CONFLICT (endpoint) DO UPDATE SET user_id = v_user, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, is_admin = v_admin, updated_at = now(); RETURN jsonb_build_object('ok', true, 'is_admin', v_admin); END $function$;

CREATE OR REPLACE FUNCTION public.nova_push_subscription_delete(p_endpoint text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = v_user; RETURN jsonb_build_object('ok', true); END $function$;

CREATE OR REPLACE FUNCTION public.nova_my_push_subscriptions()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; RETURN jsonb_build_object('ok', true, 'subscriptions', COALESCE((SELECT jsonb_agg(jsonb_build_object('endpoint', endpoint, 'is_admin', is_admin, 'created_at', created_at) ORDER BY created_at DESC) FROM public.push_subscriptions WHERE user_id = v_user), '[]'::jsonb)); END $function$;

CREATE OR REPLACE FUNCTION public.nova_crypto_address_get_or_create()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); v_row public.crypto_deposit_addresses%ROWTYPE; BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; SELECT * INTO v_row FROM public.crypto_deposit_addresses WHERE user_id = v_user; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF; RETURN jsonb_build_object('ok', true, 'network', v_row.network, 'address', v_row.address); END $function$;

CREATE OR REPLACE FUNCTION public.nova_crypto_deposit_record(p_user uuid, p_network text, p_tx_hash text, p_log_index integer, p_from text, p_to text, p_amount_usdt numeric, p_rate_htg numeric, p_amount_htg numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_actor uuid := public.current_auth_user_id(); v_n integer; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE auth_subject = v_actor AND is_active AND role IN ('owner','admin','finance')) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF; IF p_user IS NULL OR p_network IS NULL OR p_network !~ '^[a-z0-9_-]{1,30}$' OR p_tx_hash IS NULL OR length(p_tx_hash) NOT BETWEEN 1 AND 200 OR p_log_index IS NULL OR p_log_index < 0 OR p_from IS NULL OR length(p_from) > 200 OR p_to IS NULL OR length(p_to) > 200 OR coalesce(p_amount_usdt,0) <= 0 OR coalesce(p_rate_htg,0) <= 0 OR coalesce(p_amount_htg,0) <= 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; IF NOT EXISTS (SELECT 1 FROM public.crypto_deposit_addresses WHERE user_id = p_user AND address = p_to) THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; INSERT INTO public.crypto_deposits (network, tx_hash, log_index, user_id, from_address, to_address, amount_usdt, rate_htg, amount_htg) VALUES (p_network, p_tx_hash, p_log_index, p_user, p_from, p_to, p_amount_usdt, p_rate_htg, p_amount_htg) ON CONFLICT DO NOTHING; GET DIAGNOSTICS v_n = ROW_COUNT; INSERT INTO public.audit_logs (actor_user_id, action, target_type, target_id, details) VALUES (v_actor, 'crypto_deposit.record', 'crypto_deposit', p_tx_hash, jsonb_build_object('network', p_network, 'duplicate', v_n = 0)); RETURN jsonb_build_object('ok', true, 'duplicate', v_n = 0, 'credited', false); END $function$;

CREATE OR REPLACE FUNCTION public.nova_game_player_check_record(p_game text, p_player_id text, p_status text, p_region text, p_player_name text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF nova_private.game_service(p_game) IS NULL OR p_player_id IS NULL OR p_player_id !~ '^[A-Za-z0-9_-]{3,64}$' OR p_status NOT IN ('valid','invalid','unavailable') OR coalesce(length(p_region),0) > 50 OR coalesce(length(p_player_name),0) > 100 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; IF (SELECT count(*) FROM public.game_player_checks WHERE user_id = v_user AND created_at > now() - interval '10 minutes') >= 30 THEN RETURN jsonb_build_object('ok', false, 'status', 'too_many_attempts'); END IF; INSERT INTO public.game_player_checks (user_id, game, player_id, status, region, player_name, trusted) VALUES (v_user, p_game, p_player_id, p_status, p_region, p_player_name, false); RETURN jsonb_build_object('ok', true, 'trusted', false); END $function$;

CREATE OR REPLACE FUNCTION public.nova_game_validate_allow(p_game text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF nova_private.game_service(p_game) IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; DELETE FROM public.game_validate_log WHERE created_at < now() - interval '1 day'; IF (SELECT count(*) FROM public.game_validate_log WHERE user_id = v_user AND game = p_game AND created_at > now() - interval '10 minutes') >= 10 THEN RETURN jsonb_build_object('ok', false, 'status', 'too_many_attempts'); END IF; INSERT INTO public.game_validate_log (user_id, game) VALUES (v_user, p_game); RETURN jsonb_build_object('ok', true); END $function$;

CREATE OR REPLACE FUNCTION public.nova_assistant_request_allow()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; DELETE FROM public.assistant_requests WHERE created_at < now() - interval '7 days'; IF (SELECT count(*) FROM public.assistant_requests WHERE user_id = v_user AND created_at > now() - interval '1 hour') >= 20 THEN RETURN jsonb_build_object('ok', false, 'status', 'too_many_attempts'); END IF; INSERT INTO public.assistant_requests (user_id) VALUES (v_user); RETURN jsonb_build_object('ok', true); END $function$;

CREATE OR REPLACE FUNCTION public.nova_used_image_record(p_image_hash text, p_order uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); v_n integer; BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE auth_subject = v_user AND is_active AND role IN ('owner','admin','finance')) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF; IF p_image_hash IS NULL OR length(p_image_hash) NOT BETWEEN 1 AND 200 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order) THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF; INSERT INTO public.used_images (image_hash, order_id) VALUES (p_image_hash, p_order) ON CONFLICT (image_hash) DO NOTHING; GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'already_used'); END IF; RETURN jsonb_build_object('ok', true); END $function$;

CREATE OR REPLACE FUNCTION public.nova_used_transaction_record(p_id_transaction text, p_order uuid, p_amount numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_user uuid := public.current_auth_user_id(); v_n integer; BEGIN IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE auth_subject = v_user AND is_active AND role IN ('owner','admin','finance')) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF; IF p_id_transaction IS NULL OR length(p_id_transaction) NOT BETWEEN 1 AND 200 OR p_amount IS NULL OR p_amount <= 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order) THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF; INSERT INTO public.used_transactions (id_transaction, order_id, amount_htg) VALUES (p_id_transaction, p_order, p_amount) ON CONFLICT (id_transaction) DO NOTHING; GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'already_used'); END IF; RETURN jsonb_build_object('ok', true); END $function$;

-- Controle de stock serveur : refuse l'achat si le stock fournisseur est a 0 ou inconnu
-- (Apple, Netflix, Nintendo), uniquement pour une nouvelle commande (pas un rejeu idempotent).
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE v_pack public.service_packs%ROWTYPE; v_res jsonb; v_order uuid; v_pid text; v_chk text; v_target jsonb := p_target; v_stock integer; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_request_id IS NULL OR p_service_code IS NULL OR p_pack_code IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; SELECT * INTO v_pack FROM public.service_packs WHERE service_code = p_service_code AND code = p_pack_code AND active; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF; IF p_service_code IN ('apple_gift_card','netflix_card_usd','nintendo_eshop_usa') AND NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = p_user AND request_id = p_request_id) THEN SELECT COALESCE(c.provider_stock, ps.provider_stock) INTO v_stock FROM public.service_packs sp LEFT JOIN public.app_store_pack_costs c ON c.pack_id = sp.code AND c.service_code = sp.service_code LEFT JOIN public.provider_pack_stock ps ON ps.pack_code = sp.code AND ps.service_code = sp.service_code WHERE sp.service_code = p_service_code AND sp.code = p_pack_code; IF v_stock IS NULL OR v_stock < 1 THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF; END IF; IF p_service_code = 'blood_strike' THEN v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\\s', '', 'g'); IF v_pid !~ '^[0-9]{5,20}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; SELECT status INTO v_chk FROM public.bloodstrike_player_checks WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC, id DESC LIMIT 1; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF; IF v_chk <> 'valid' THEN IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF; RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF; IF NOT EXISTS (SELECT 1 FROM public.bloodstrike_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF; v_target := jsonb_build_object('player_id', v_pid); END IF; v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_pack.price_htg, v_target, p_pin_authorization, true); IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN v_order := (v_res->>'order_id')::uuid; UPDATE public.orders SET metadata = metadata || jsonb_build_object('pack', jsonb_build_object('code', v_pack.code, 'label', v_pack.label, 'kind', v_pack.kind, 'quantity', v_pack.quantity, 'price_htg', v_pack.price_htg)), updated_at = now() WHERE id = v_order AND user_id = p_user; END IF; RETURN v_res; END $function$;

-- ===== Droits =====
REVOKE ALL ON FUNCTION public.nova_settings_get() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_settings_set(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_push_subscription_upsert(text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_push_subscription_delete(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_my_push_subscriptions() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_crypto_address_get_or_create() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_crypto_deposit_record(uuid, text, text, integer, text, text, numeric, numeric, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_game_player_check_record(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_game_validate_allow(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_assistant_request_allow() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_used_image_record(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_used_transaction_record(text, uuid, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.nova_settings_get() TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_settings_set(text, text) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_push_subscription_upsert(text, text, text, boolean) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_push_subscription_delete(text) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_my_push_subscriptions() TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_crypto_address_get_or_create() TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_crypto_deposit_record(uuid, text, text, integer, text, text, numeric, numeric, numeric) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_game_player_check_record(text, text, text, text, text) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_game_validate_allow(text) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_assistant_request_allow() TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_used_image_record(text, uuid) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_used_transaction_record(text, uuid, numeric) TO nova_boost_api, nova_boost_staging_api;
GRANT EXECUTE ON FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) TO nova_boost_api;

COMMIT;
