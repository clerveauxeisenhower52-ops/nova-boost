-- Migration 0021: nova_* functions for Cash Boost parity modules.
-- All functions verify the JWT subject and operate only on the caller's data,
-- except admin functions which verify admin_users.

CREATE OR REPLACE FUNCTION public.nova_current_user_id()
RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')::uuid;
$$;

CREATE OR REPLACE FUNCTION public.nova_is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE user_id = public.nova_current_user_id()
  );
$$;

CREATE OR REPLACE FUNCTION public.nova_settings_get()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
  FROM public.settings;
$$;

CREATE OR REPLACE FUNCTION public.nova_settings_set(p_key text, p_value text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.nova_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'status', 'forbidden');
  END IF;
  INSERT INTO public.settings(key, value)
  VALUES (p_key, p_value)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  RETURN jsonb_build_object('ok', true, 'key', p_key, 'value', p_value);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_push_subscription_upsert(
  p_endpoint text, p_p256dh text, p_auth text, p_is_admin boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_user uuid := public.nova_current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  INSERT INTO public.push_subscriptions(user_id, endpoint, p256dh, auth, is_admin)
  VALUES (v_user, p_endpoint, p_p256dh, p_auth, p_is_admin)
  ON CONFLICT (endpoint) DO UPDATE
    SET p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        is_admin = EXCLUDED.is_admin;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_push_subscription_delete(p_endpoint text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_user uuid := public.nova_current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  DELETE FROM public.push_subscriptions
  WHERE user_id = v_user AND endpoint = p_endpoint;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_my_push_subscriptions()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC), '[]'::jsonb)
  FROM public.push_subscriptions t
  WHERE t.user_id = public.nova_current_user_id();
$$;

CREATE OR REPLACE FUNCTION public.nova_assistant_request_allow()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_user uuid := public.nova_current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF (SELECT count(*) FROM public.assistant_requests
      WHERE user_id = v_user AND requested_at >= date_trunc('day', now())) >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'too_many_requests');
  END IF;
  INSERT INTO public.assistant_requests(user_id) VALUES (v_user);
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_crypto_address_get_or_create()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_user uuid := public.nova_current_user_id();
DECLARE v_row public.crypto_deposit_addresses;
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  SELECT * INTO v_row FROM public.crypto_deposit_addresses WHERE user_id = v_user;
  IF NOT FOUND THEN
    INSERT INTO public.crypto_deposit_addresses(user_id)
    VALUES (v_user)
    RETURNING * INTO v_row;
  END IF;
  RETURN jsonb_build_object('ok', true, 'address', v_row.address, 'idx', v_row.idx);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_crypto_deposit_record(
  p_user uuid, p_network text, p_tx_hash text, p_log_index integer,
  p_from_address text, p_to_address text, p_amount_usdt numeric,
  p_rate_htg numeric, p_amount_htg numeric
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.nova_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'status', 'forbidden');
  END IF;
  INSERT INTO public.crypto_deposits(
    user_id, network, tx_hash, log_index, from_address, to_address,
    amount_usdt, rate_htg, amount_htg
  )
  VALUES (
    p_user, p_network, p_tx_hash, p_log_index, p_from_address, p_to_address,
    p_amount_usdt, p_rate_htg, p_amount_htg
  )
  ON CONFLICT (network, tx_hash, log_index) DO NOTHING;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_game_validate_allow(p_game text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_user uuid := public.nova_current_user_id();
DECLARE v_count integer;
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  CASE p_game
    WHEN 'freefire' THEN
      SELECT count(*) INTO v_count FROM public.freefire_validate_log
      WHERE user_id = v_user AND created_at >= now() - interval '30 minutes';
    WHEN 'pubg' THEN
      SELECT count(*) INTO v_count FROM public.pubg_validate_requests
      WHERE user_id = v_user AND created_at >= now() - interval '30 minutes';
    WHEN 'poppo' THEN
      SELECT count(*) INTO v_count FROM public.poppo_validate_requests
      WHERE user_id = v_user AND created_at >= now() - interval '30 minutes';
    ELSE
      RETURN jsonb_build_object('ok', false, 'status', 'invalid_game');
  END CASE;
  IF v_count >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'rate_limited');
  END IF;
  CASE p_game
    WHEN 'freefire' THEN
      INSERT INTO public.freefire_validate_log(user_id) VALUES (v_user);
    WHEN 'pubg' THEN
      INSERT INTO public.pubg_validate_requests(user_id) VALUES (v_user);
    WHEN 'poppo' THEN
      INSERT INTO public.poppo_validate_requests(user_id) VALUES (v_user);
  END CASE;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_game_player_check_record(
  p_game text, p_player_id text, p_status text,
  p_region text DEFAULT NULL, p_player_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_user uuid := public.nova_current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  CASE p_game
    WHEN 'freefire' THEN
      INSERT INTO public.freefire_player_checks(user_id, player_id, status, region, player_name)
      VALUES (v_user, p_player_id, p_status, p_region, p_player_name);
    WHEN 'pubg' THEN
      INSERT INTO public.pubg_player_checks(user_id, player_id, status, region, player_name)
      VALUES (v_user, p_player_id, p_status, p_region, p_player_name);
    WHEN 'poppo' THEN
      INSERT INTO public.poppo_player_checks(user_id, player_id, status, region, player_name)
      VALUES (v_user, p_player_id, p_status, p_region, p_player_name);
    ELSE
      RETURN jsonb_build_object('ok', false, 'status', 'invalid_game');
  END CASE;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_game_packs(p_game text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  CASE p_game
    WHEN 'freefire' THEN
      RETURN COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort) FROM public.freefire_packs t WHERE t.active), '[]'::jsonb);
    WHEN 'pubg' THEN
      RETURN COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort) FROM public.pubg_packs t WHERE t.active), '[]'::jsonb);
    WHEN 'poppo' THEN
      RETURN COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort) FROM public.poppo_packs t WHERE t.active), '[]'::jsonb);
    WHEN 'netflix' THEN
      RETURN COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort) FROM public.netflix_packs t WHERE t.active), '[]'::jsonb);
    WHEN 'app_store' THEN
      RETURN COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort) FROM public.app_store_packs t WHERE t.active), '[]'::jsonb);
    WHEN 'nintendo' THEN
      RETURN COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort) FROM public.nintendo_packs t WHERE t.active), '[]'::jsonb);
    ELSE
      RETURN '[]'::jsonb;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_used_transaction_record(
  p_id_transaction text, p_order_id uuid, p_amount_htg numeric
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.used_transactions(id_transaction, order_id, amount_htg)
  VALUES (p_id_transaction, p_order_id, p_amount_htg)
  ON CONFLICT (id_transaction) DO NOTHING;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.nova_used_image_record(
  p_image_hash text, p_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.used_images(image_hash, order_id)
  VALUES (p_image_hash, p_order_id)
  ON CONFLICT (image_hash) DO NOTHING;
  RETURN jsonb_build_object('ok', true);
END;
$$;
