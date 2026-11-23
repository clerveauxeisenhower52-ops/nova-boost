-- Nova Boost: enforce authenticated identity inside SECURITY DEFINER financial functions.
-- Apply only to Neon staging after review. Never run against production.
BEGIN;

CREATE OR REPLACE FUNCTION public.nova_pin_set(p_user uuid, p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  BEGIN
    INSERT INTO public.wallet_pin_credentials(user_id, pin_hash)
    VALUES (p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 12)));
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'status', 'pin_already_set');
  END;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id)
  VALUES (p_user, 'pin.set', 'profile', p_user::text);
  RETURN jsonb_build_object('ok', true, 'status', 'pin_set');
END
$function$;

CREATE OR REPLACE FUNCTION public.nova_pin_status(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'configured', EXISTS (
      SELECT 1 FROM public.wallet_pin_credentials WHERE user_id = p_user
    )
  );
END
$function$;

CREATE OR REPLACE FUNCTION public.nova_pin_verify(p_user uuid, p_pin text, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_row public.wallet_pin_credentials%ROWTYPE;
  v_auth uuid;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('purchase', 'transfer', 'withdraw', 'unlock') THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_action');
  END IF;
  SELECT * INTO v_row FROM public.wallet_pin_credentials WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_not_set'); END IF;
  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 'locked', 'until', v_row.locked_until);
  END IF;
  IF v_row.locked_until IS NOT NULL THEN
    UPDATE public.wallet_pin_credentials
      SET failed_attempts = 0, locked_until = NULL, updated_at = now()
      WHERE user_id = p_user;
    v_row.failed_attempts := 0;
  END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$'
     OR extensions.crypt(p_pin, v_row.pin_hash) <> v_row.pin_hash THEN
    UPDATE public.wallet_pin_credentials
      SET failed_attempts = least(failed_attempts + 1, 5),
          locked_until = CASE WHEN failed_attempts >= 4 THEN now() + interval '15 minutes' ELSE locked_until END,
          updated_at = now()
      WHERE user_id = p_user;
    INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
      VALUES (p_user, 'pin.failed', 'profile', p_user::text, jsonb_build_object('action', p_action));
    RETURN jsonb_build_object('ok', false, 'status',
      CASE WHEN v_row.failed_attempts >= 4 THEN 'locked' ELSE 'invalid_pin' END);
  END IF;
  UPDATE public.wallet_pin_credentials
    SET failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE user_id = p_user;
  IF p_action = 'unlock' THEN RETURN jsonb_build_object('ok', true, 'status', 'verified'); END IF;
  DELETE FROM public.wallet_pin_authorizations
    WHERE user_id = p_user AND (expires_at < now() OR used_at IS NOT NULL);
  INSERT INTO public.wallet_pin_authorizations(user_id, action)
    VALUES (p_user, p_action) RETURNING id INTO v_auth;
  RETURN jsonb_build_object('ok', true, 'status', 'verified', 'authorization', v_auth);
END
$function$;

CREATE OR REPLACE FUNCTION public.nova_pin_change(p_user uuid, p_old_pin text, p_new_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_row public.wallet_pin_credentials%ROWTYPE;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF p_new_pin IS NULL OR p_new_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin');
  END IF;
  SELECT * INTO v_row FROM public.wallet_pin_credentials WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_not_set'); END IF;
  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 'locked');
  END IF;
  IF v_row.locked_until IS NOT NULL THEN
    UPDATE public.wallet_pin_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now()
      WHERE user_id = p_user;
    v_row.failed_attempts := 0;
  END IF;
  IF p_old_pin IS NULL OR p_old_pin !~ '^[0-9]{4}$'
     OR extensions.crypt(p_old_pin, v_row.pin_hash) <> v_row.pin_hash THEN
    UPDATE public.wallet_pin_credentials
      SET failed_attempts = least(failed_attempts + 1, 5),
          locked_until = CASE WHEN failed_attempts >= 4 THEN now() + interval '15 minutes' ELSE locked_until END,
          updated_at = now()
      WHERE user_id = p_user;
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin');
  END IF;
  UPDATE public.wallet_pin_credentials
    SET pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf', 12)),
        failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE user_id = p_user;
  DELETE FROM public.wallet_pin_authorizations WHERE user_id = p_user;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id)
    VALUES (p_user, 'pin.changed', 'profile', p_user::text);
  RETURN jsonb_build_object('ok', true, 'status', 'pin_changed');
END
$function$;

CREATE OR REPLACE FUNCTION public.nova_wallet_purchase(
  p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric,
  p_target jsonb, p_pin_authorization uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_wallet public.wallets%ROWTYPE;
  v_service public.services%ROWTYPE;
  v_existing jsonb;
  v_key uuid;
  v_order uuid;
  v_after numeric;
  v_res jsonb;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF p_request_id IS NULL OR p_service_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  IF p_amount_usd IS NULL OR p_amount_usd <= 0 OR p_amount_usd <> round(p_amount_usd, 2)
     OR p_amount_usd > 100000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_amount');
  END IF;
  IF p_target IS NOT NULL AND (jsonb_typeof(p_target) <> 'object' OR length(p_target::text) > 2000) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  SELECT result INTO v_existing FROM public.wallet_operation_keys
    WHERE user_id = p_user AND request_id = p_request_id AND operation_type = 'purchase';
  IF FOUND THEN RETURN COALESCE(v_existing, '{}'::jsonb) || jsonb_build_object('duplicate', true); END IF;
  IF v_wallet.is_frozen THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_frozen'); END IF;
  SELECT * INTO v_service FROM public.services WHERE code = p_service_code;
  IF NOT FOUND OR NOT v_service.is_active THEN
    RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable');
  END IF;
  IF (v_service.min_amount_usd IS NOT NULL AND p_amount_usd < v_service.min_amount_usd)
     OR (v_service.max_amount_usd IS NOT NULL AND p_amount_usd > v_service.max_amount_usd) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'amount_out_of_range');
  END IF;
  IF v_wallet.balance_usd < p_amount_usd THEN
    RETURN jsonb_build_object('ok', false, 'status', 'insufficient_funds');
  END IF;
  IF NOT nova_private.consume_pin_authorization(p_pin_authorization, p_user, 'purchase') THEN
    RETURN jsonb_build_object('ok', false, 'status', 'pin_required');
  END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type)
    VALUES (p_user, p_request_id, 'purchase') RETURNING id INTO v_key;
  INSERT INTO public.orders(user_id, service_id, amount_usd, status, request_id, metadata)
    VALUES (p_user, v_service.id, p_amount_usd, 'pending', p_request_id,
            jsonb_build_object('target', COALESCE(p_target, '{}'::jsonb)))
    RETURNING id INTO v_order;
  UPDATE public.wallets SET balance_usd = balance_usd - p_amount_usd, updated_at = now()
    WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, order_id, operation_key_id,
    type, amount_usd, balance_before, balance_after, description)
    VALUES (v_wallet.id, p_user, v_order, v_key, 'debit', p_amount_usd,
            v_wallet.balance_usd, v_after, 'Achat ' || v_service.code);
  v_res := jsonb_build_object('ok', true, 'status', 'paid', 'order_id', v_order, 'balance_usd', v_after);
  UPDATE public.wallet_operation_keys SET result = v_res WHERE id = v_key;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (p_user, 'wallet.purchase', 'order', v_order::text,
            jsonb_build_object('service', v_service.code, 'amount_usd', p_amount_usd));
  RETURN v_res;
END
$function$;

CREATE OR REPLACE FUNCTION public.nova_payment_request_approve(p_actor uuid, p_payment_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_pr public.payment_requests%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_key uuid;
  v_after numeric;
  v_res jsonb;
BEGIN
  IF p_actor IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_actor
     OR p_payment_request_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE auth_subject = p_actor AND is_active = true AND role IN ('owner', 'finance')
  ) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  SELECT * INTO v_pr FROM public.payment_requests WHERE id = p_payment_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  IF v_pr.status = 'approved' THEN
    RETURN jsonb_build_object('ok', true, 'status', 'already_approved', 'duplicate', true);
  END IF;
  IF v_pr.status NOT IN ('pending', 'under_review') THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_state');
  END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_pr.user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  IF v_wallet.is_frozen THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_frozen'); END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type)
    VALUES (v_pr.user_id, v_pr.id, 'credit') RETURNING id INTO v_key;
  UPDATE public.wallets SET balance_usd = balance_usd + v_pr.amount_usd, updated_at = now()
    WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, operation_key_id, type,
    amount_usd, balance_before, balance_after, description)
    VALUES (v_wallet.id, v_pr.user_id, v_key, 'credit', v_pr.amount_usd,
            v_wallet.balance_usd, v_after, 'Depot ' || v_pr.method);
  UPDATE public.payment_requests SET status = 'approved', reviewed_by = p_actor,
    reviewed_at = now(), updated_at = now() WHERE id = v_pr.id;
  v_res := jsonb_build_object('ok', true, 'status', 'approved', 'balance_usd', v_after);
  UPDATE public.wallet_operation_keys SET result = v_res WHERE id = v_key;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (p_actor, 'payment_request.approved', 'payment_request', v_pr.id::text,
            jsonb_build_object('user_id', v_pr.user_id, 'amount_usd', v_pr.amount_usd));
  RETURN v_res;
END
$function$;

CREATE OR REPLACE FUNCTION public.nova_order_refund(p_order_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor uuid := public.current_auth_user_id();
  v_order public.orders%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_debit public.wallet_transactions%ROWTYPE;
  v_key uuid;
  v_after numeric;
  n integer;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE auth_subject = v_actor AND is_active = true AND role IN ('owner', 'finance')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'forbidden');
  END IF;
  IF p_order_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF;
  IF v_order.status = 'refunded' THEN
    RETURN jsonb_build_object('ok', true, 'status', 'already_refunded', 'duplicate', true);
  END IF;
  IF v_order.status NOT IN ('failed', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'status', 'order_not_refundable');
  END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_order.user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  SELECT * INTO v_debit FROM public.wallet_transactions
    WHERE order_id = p_order_id AND type = 'debit';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'no_debit'); END IF;
  INSERT INTO public.order_refund_claims(order_id, user_id, status)
    VALUES (p_order_id, v_order.user_id, 'refunded') ON CONFLICT (order_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', true, 'status', 'already_refunded', 'duplicate', true); END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type)
    VALUES (v_order.user_id, p_order_id, 'refund') RETURNING id INTO v_key;
  UPDATE public.wallets SET balance_usd = balance_usd + v_debit.amount_usd, updated_at = now()
    WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, order_id, operation_key_id,
    type, amount_usd, balance_before, balance_after, description)
    VALUES (v_wallet.id, v_order.user_id, p_order_id, v_key, 'refund', v_debit.amount_usd,
            v_wallet.balance_usd, v_after, 'Remboursement commande');
  UPDATE public.orders SET status = 'refunded', updated_at = now() WHERE id = p_order_id;
  UPDATE public.wallet_operation_keys
    SET result = jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after)
    WHERE id = v_key;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (v_actor, 'order.refunded', 'order', p_order_id::text,
            jsonb_build_object('reason', left(COALESCE(p_reason, ''), 200),
                               'amount_usd', v_debit.amount_usd, 'user_id', v_order.user_id));
  RETURN jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after);
END
$function$;

COMMIT;
