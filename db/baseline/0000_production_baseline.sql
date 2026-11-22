-- Nova Boost : schéma de référence pour une base vide (production).
-- Généré depuis la branche Neon staging validée (migrations 0001 à 0018 incluses).
-- Prérequis : Neon Auth provisionné sur la branche (schéma neon_auth) et rôles de
-- connexion nova_boost_webhook / nova_boost_backend créés avec un mot de passe
-- (voir db/baseline/README.md et roles_production.sql). Ne contient aucune donnée utilisateur.
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_api') THEN CREATE ROLE nova_boost_api NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_app') THEN CREATE ROLE nova_boost_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_webhook') THEN RAISE EXCEPTION 'Créer d''abord le rôle de connexion nova_boost_webhook'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_backend') THEN RAISE EXCEPTION 'Créer d''abord le rôle de connexion nova_boost_backend'; END IF;
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public') THEN RAISE EXCEPTION 'La base n''est pas vide : schéma de référence réservé à une base neuve'; END IF;
END $$;
-- nova_boost_backend ne reçoit que des droits EXECUTE explicites (moindre privilège).
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (4d8000a)
-- Dumped by pg_dump version 18.6 (Ubuntu 18.6-0ubuntu0.26.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: nova_private; Type: SCHEMA; Schema: -; Owner: nova_boost_owner
--

CREATE SCHEMA nova_private;


ALTER SCHEMA nova_private OWNER TO nova_boost_owner;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: pg_database_owner
--


--
-- Name: actor_with_role(text[]); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.actor_with_role(p_roles text[]) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ SELECT a.auth_subject FROM public.admin_users a WHERE a.auth_subject = public.current_auth_user_id() AND a.is_active AND a.role = ANY (p_roles) $$;


ALTER FUNCTION nova_private.actor_with_role(p_roles text[]) OWNER TO nova_boost_owner;

--
-- Name: consume_pin_authorization(uuid, uuid, text); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.consume_pin_authorization(p_auth uuid, p_user uuid, p_action text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE n integer; BEGIN IF p_auth IS NULL OR p_user IS NULL THEN RETURN false; END IF; UPDATE public.wallet_pin_authorizations SET used_at = now() WHERE id = p_auth AND user_id = p_user AND action = p_action AND used_at IS NULL AND expires_at > now(); GET DIAGNOSTICS n = ROW_COUNT; RETURN n = 1; END $$;


ALTER FUNCTION nova_private.consume_pin_authorization(p_auth uuid, p_user uuid, p_action text) OWNER TO nova_boost_owner;

--
-- Name: masked_name(text); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.masked_name(p_name text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE
    WHEN nullif(btrim(coalesce(p_name, '')), '') IS NULL THEN 'Client Nova'
    WHEN position(' ' in btrim(p_name)) > 0 THEN split_part(btrim(p_name), ' ', 1) || ' ' || upper(left(btrim(substr(btrim(p_name), position(' ' in btrim(p_name)) + 1)), 1)) || '.'
    ELSE left(btrim(p_name), 24) END
$$;


ALTER FUNCTION nova_private.masked_name(p_name text) OWNER TO nova_boost_owner;

--
-- Name: referral_code_for(uuid); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.referral_code_for(p_user uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_code text; i int; v_try int := 0;
BEGIN
  SELECT code INTO v_code FROM public.referral_codes WHERE user_id = p_user;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;
  LOOP
    v_try := v_try + 1;
    v_code := 'NOVA';
    FOR i IN 1..6 LOOP v_code := v_code || substr(v_alphabet, 1 + floor(random() * 32)::int, 1); END LOOP;
    BEGIN
      INSERT INTO public.referral_codes(user_id, code) VALUES (p_user, v_code);
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      SELECT code INTO v_code FROM public.referral_codes WHERE user_id = p_user;
      IF v_code IS NOT NULL THEN RETURN v_code; END IF;
      IF v_try >= 10 THEN RAISE EXCEPTION 'referral_code_generation_failed'; END IF;
    END;
  END LOOP;
END $$;


ALTER FUNCTION nova_private.referral_code_for(p_user uuid) OWNER TO nova_boost_owner;

--
-- Name: referral_pay_bonus(); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.referral_pay_bonus() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_ref uuid; v_bonus numeric; v_wallet public.wallets%ROWTYPE; v_key uuid; v_after numeric;
BEGIN
  IF NEW.type <> 'credit' OR NEW.amount_usd <= 0 THEN RETURN NEW; END IF;
  SELECT referrer_id INTO v_ref FROM public.referrals WHERE referred_id = NEW.user_id;
  IF v_ref IS NULL THEN RETURN NEW; END IF;
  v_bonus := round(NEW.amount_usd * 0.005, 2);
  IF v_bonus < 0.01 THEN RETURN NEW; END IF;
  BEGIN
    SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_ref FOR UPDATE;
    IF NOT FOUND OR v_wallet.is_frozen THEN RETURN NEW; END IF;
    INSERT INTO public.referral_bonuses(referrer_id, referred_id, source_tx, deposit_htg, bonus_htg)
    VALUES (v_ref, NEW.user_id, NEW.id, NEW.amount_usd, v_bonus) ON CONFLICT (source_tx) DO NOTHING;
    IF NOT FOUND THEN RETURN NEW; END IF;
    INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (v_ref, NEW.id, 'referral_bonus') RETURNING id INTO v_key;
    UPDATE public.wallets SET balance_usd = balance_usd + v_bonus, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
    INSERT INTO public.wallet_transactions(wallet_id, user_id, operation_key_id, type, amount_usd, balance_before, balance_after, description)
    VALUES (v_wallet.id, v_ref, v_key, 'adjustment', v_bonus, v_wallet.balance_usd, v_after, 'Bonus parrainage');
    UPDATE public.wallet_operation_keys SET result = jsonb_build_object('ok', true, 'status', 'credited', 'amount', v_bonus) WHERE id = v_key;
    INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (NULL, 'referral.bonus', 'wallet_transaction', NEW.id::text, jsonb_build_object('referrer', v_ref, 'bonus_htg', v_bonus));
  EXCEPTION WHEN others THEN
    RAISE WARNING 'referral_pay_bonus: %', SQLERRM;
  END;
  RETURN NEW;
END $$;


ALTER FUNCTION nova_private.referral_pay_bonus() OWNER TO nova_boost_owner;

--
-- Name: refund_order_core(uuid, uuid, text, text); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.refund_order_core(p_order uuid, p_actor uuid, p_reason text, p_action text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_order public.orders%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_debit public.wallet_transactions%ROWTYPE; v_key uuid; v_after numeric; n integer;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF;
  IF v_order.status = 'refunded' THEN RETURN jsonb_build_object('ok', true, 'status', 'already_refunded', 'duplicate', true); END IF;
  IF v_order.status NOT IN ('failed', 'cancelled') THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_refundable'); END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_order.user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  SELECT * INTO v_debit FROM public.wallet_transactions WHERE order_id = p_order AND type = 'debit';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'no_debit'); END IF;
  INSERT INTO public.order_refund_claims(order_id, user_id, status) VALUES (p_order, v_order.user_id, 'refunded') ON CONFLICT (order_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', true, 'status', 'already_refunded', 'duplicate', true); END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (v_order.user_id, p_order, 'refund') RETURNING id INTO v_key;
  UPDATE public.wallets SET balance_usd = balance_usd + v_debit.amount_usd, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, order_id, operation_key_id, type, amount_usd, balance_before, balance_after, description)
  VALUES (v_wallet.id, v_order.user_id, p_order, v_key, 'refund', v_debit.amount_usd, v_wallet.balance_usd, v_after, 'Remboursement commande');
  UPDATE public.orders SET status = 'refunded', updated_at = now(),
         metadata = metadata || jsonb_build_object('refund', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 200), 'from_status', v_order.status, 'at', now()))
   WHERE id = p_order;
  UPDATE public.wallet_operation_keys SET result = jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after) WHERE id = v_key;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (p_actor, p_action, 'order', p_order::text, jsonb_build_object('reason', left(COALESCE(p_reason, ''), 200), 'amount_usd', v_debit.amount_usd, 'user_id', v_order.user_id));
  RETURN jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after, 'amount', v_debit.amount_usd);
END $$;


ALTER FUNCTION nova_private.refund_order_core(p_order uuid, p_actor uuid, p_reason text, p_action text) OWNER TO nova_boost_owner;

--
-- Name: wallet_purchase_core(uuid, uuid, text, numeric, jsonb, uuid, boolean); Type: FUNCTION; Schema: nova_private; Owner: nova_boost_owner
--

CREATE FUNCTION nova_private.wallet_purchase_core(p_user uuid, p_request_id uuid, p_service_code text, p_amount numeric, p_target jsonb, p_pin_authorization uuid, p_from_pack boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_wallet public.wallets%ROWTYPE; v_service public.services%ROWTYPE; v_existing jsonb; v_key uuid; v_order uuid; v_after numeric; v_res jsonb;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_request_id IS NULL OR p_service_code IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) OR (p_amount > 100000 AND NOT p_from_pack) THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_amount'); END IF;
  IF p_target IS NOT NULL AND (jsonb_typeof(p_target) <> 'object' OR length(p_target::text) > 2000) THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  SELECT result INTO v_existing FROM public.wallet_operation_keys WHERE user_id = p_user AND request_id = p_request_id AND operation_type = 'purchase';
  IF FOUND THEN RETURN COALESCE(v_existing, '{}'::jsonb) || jsonb_build_object('duplicate', true); END IF;
  IF v_wallet.is_frozen THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_frozen'); END IF;
  SELECT * INTO v_service FROM public.services WHERE code = p_service_code;
  IF NOT FOUND OR NOT v_service.is_active THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
  IF NOT p_from_pack AND EXISTS (SELECT 1 FROM public.service_packs sp WHERE sp.service_code = v_service.code AND sp.active) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'pack_required');
  END IF;
  IF (v_service.min_amount_usd IS NOT NULL AND p_amount < v_service.min_amount_usd) OR (v_service.max_amount_usd IS NOT NULL AND p_amount > v_service.max_amount_usd) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'amount_out_of_range');
  END IF;
  IF v_wallet.balance_usd < p_amount THEN RETURN jsonb_build_object('ok', false, 'status', 'insufficient_funds'); END IF;
  IF NOT nova_private.consume_pin_authorization(p_pin_authorization, p_user, 'purchase') THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_required'); END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (p_user, p_request_id, 'purchase') RETURNING id INTO v_key;
  INSERT INTO public.orders(user_id, service_id, amount_usd, status, request_id, metadata)
  VALUES (p_user, v_service.id, p_amount, 'pending', p_request_id, jsonb_build_object('target', COALESCE(p_target, '{}'::jsonb))) RETURNING id INTO v_order;
  UPDATE public.wallets SET balance_usd = balance_usd - p_amount, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, order_id, operation_key_id, type, amount_usd, balance_before, balance_after, description)
  VALUES (v_wallet.id, p_user, v_order, v_key, 'debit', p_amount, v_wallet.balance_usd, v_after, 'Achat ' || v_service.code);
  v_res := jsonb_build_object('ok', true, 'status', 'paid', 'order_id', v_order, 'balance_usd', v_after);
  UPDATE public.wallet_operation_keys SET result = v_res WHERE id = v_key;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (p_user, 'wallet.purchase', 'order', v_order::text, jsonb_build_object('service', v_service.code, 'amount_usd', p_amount, 'pack', p_from_pack));
  RETURN v_res;
END $$;


ALTER FUNCTION nova_private.wallet_purchase_core(p_user uuid, p_request_id uuid, p_service_code text, p_amount numeric, p_target jsonb, p_pin_authorization uuid, p_from_pack boolean) OWNER TO nova_boost_owner;

--
-- Name: bootstrap_nova_user_profile(uuid, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.bootstrap_nova_user_profile(p_user_id uuid, p_email text, p_display_name text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF p_user_id IS NULL OR p_email IS NULL OR btrim(p_email) = '' THEN
    RAISE EXCEPTION 'Invalid user profile data';
  END IF;

  INSERT INTO public.profiles (id, email, display_name)
  VALUES (p_user_id, lower(btrim(p_email)), nullif(btrim(p_display_name), ''))
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = COALESCE(EXCLUDED.display_name, public.profiles.display_name),
        updated_at = now();

  INSERT INTO public.wallets (user_id, balance_usd, currency)
  VALUES (p_user_id, 0, 'HTG')
  ON CONFLICT (user_id) DO NOTHING;
END;
$$;


ALTER FUNCTION public.bootstrap_nova_user_profile(p_user_id uuid, p_email text, p_display_name text) OWNER TO nova_boost_owner;

--
-- Name: current_auth_user_id(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.current_auth_user_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  SELECT NULLIF((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$$;


ALTER FUNCTION public.current_auth_user_id() OWNER TO nova_boost_owner;

--
-- Name: is_active_admin(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.is_active_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users a
    WHERE a.auth_subject = public.current_auth_user_id()
      AND a.is_active = true
  )
$$;


ALTER FUNCTION public.is_active_admin() OWNER TO nova_boost_owner;

--
-- Name: list_active_services(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.list_active_services() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.display_order, s.name), '[]'::jsonb) FROM (SELECT code, name, category, description, is_active, display_order, min_amount_usd, max_amount_usd FROM public.services WHERE is_active = true) s $$;


ALTER FUNCTION public.list_active_services() OWNER TO nova_boost_owner;

--
-- Name: nova_admin_deliver_gift_codes(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_deliver_gift_codes(p_order_id uuid, p_codes jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin','finance']); v_order public.orders%ROWTYPE; n integer; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; IF p_codes IS NULL OR jsonb_typeof(p_codes) <> 'array' OR jsonb_array_length(p_codes) NOT BETWEEN 1 AND 20 OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_codes) e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') NOT BETWEEN 1 AND 200) THEN RETURN jsonb_build_object('ok',false,'status','invalid_codes'); END IF; SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','order_not_found'); END IF; IF v_order.status NOT IN ('pending','processing','completed') THEN RETURN jsonb_build_object('ok',false,'status','invalid_state','current',v_order.status); END IF; INSERT INTO public.gift_codes(order_id, user_id, codes) VALUES (v_order.id, v_order.user_id, p_codes) ON CONFLICT (order_id) DO NOTHING; GET DIAGNOSTICS n = ROW_COUNT; IF n = 0 THEN RETURN jsonb_build_object('ok',true,'status','already_delivered','duplicate',true); END IF; UPDATE public.orders SET status = 'completed', updated_at = now() WHERE id = v_order.id; INSERT INTO public.user_notifications(user_id, kind, title, body) VALUES (v_order.user_id, 'gift_code', 'Gift Code disponible', 'Ta commande est livree.'); INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (v_actor, 'gift_codes.delivered', 'order', v_order.id::text, jsonb_build_object('count', jsonb_array_length(p_codes))); RETURN jsonb_build_object('ok',true,'status','delivered'); END $$;


ALTER FUNCTION public.nova_admin_deliver_gift_codes(p_order_id uuid, p_codes jsonb) OWNER TO nova_boost_owner;

--
-- Name: nova_admin_order_status(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_order_status(p_order_id uuid, p_status text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin','finance']); v_order public.orders%ROWTYPE; v_refund jsonb;
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF;
  IF p_status IS NULL OR p_status NOT IN ('processing','completed','failed','cancelled') THEN RETURN jsonb_build_object('ok',false,'status','invalid_status'); END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','order_not_found'); END IF;
  IF v_order.status = p_status THEN RETURN jsonb_build_object('ok',true,'status','unchanged','duplicate',true); END IF;
  IF NOT ((v_order.status = 'pending' AND p_status IN ('processing','failed','cancelled'))
       OR (v_order.status = 'processing' AND p_status IN ('completed','failed','cancelled'))) THEN
    RETURN jsonb_build_object('ok',false,'status','invalid_transition','current',v_order.status);
  END IF;
  UPDATE public.orders SET status = p_status, updated_at = now() WHERE id = v_order.id;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (v_actor, 'order.status', 'order', v_order.id::text, jsonb_build_object('from', v_order.status, 'to', p_status));
  IF p_status IN ('failed','cancelled') THEN
    v_refund := nova_private.refund_order_core(v_order.id, v_actor, 'Remboursement automatique : commande ' || p_status, 'order.auto_refunded');
    IF NOT COALESCE((v_refund->>'ok')::boolean, false) AND v_refund->>'status' <> 'no_debit' THEN
      RAISE EXCEPTION 'auto_refund_failed: %', v_refund->>'status';
    END IF;
    RETURN jsonb_build_object('ok',true,'status','updated','order_status', CASE WHEN v_refund->>'status' IN ('refunded','already_refunded') THEN 'refunded' ELSE p_status END, 'refund', v_refund);
  END IF;
  IF p_status = 'completed' THEN
    INSERT INTO public.user_notifications(user_id, kind, title, body) VALUES (v_order.user_id, 'order_completed', 'Commande livrée', 'Ta commande est terminée. Tu peux laisser un avis.');
  END IF;
  RETURN jsonb_build_object('ok',true,'status','updated','order_status',p_status);
END $$;


ALTER FUNCTION public.nova_admin_order_status(p_order_id uuid, p_status text) OWNER TO nova_boost_owner;

--
-- Name: nova_admin_overview(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_overview() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ BEGIN IF nova_private.actor_with_role(ARRAY['owner','admin','finance','support']) IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; RETURN jsonb_build_object('ok',true,'users',(SELECT count(*) FROM public.profiles),'wallet_total_usd',(SELECT coalesce(sum(balance_usd),0) FROM public.wallets),'pending_payment_requests',(SELECT count(*) FROM public.payment_requests WHERE status IN ('pending','under_review')),'pending_withdrawals',(SELECT count(*) FROM public.withdrawals WHERE status IN ('pending','processing')),'orders_by_status',(SELECT coalesce(jsonb_object_agg(status, c),'{}'::jsonb) FROM (SELECT status, count(*) c FROM public.orders GROUP BY status) s),'active_services',(SELECT count(*) FROM public.services WHERE is_active)); END $$;


ALTER FUNCTION public.nova_admin_overview() OWNER TO nova_boost_owner;

--
-- Name: nova_admin_queue(integer); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_queue(p_limit integer DEFAULT 50) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit,50),1),100);
  v_finance boolean := nova_private.actor_with_role(ARRAY['owner','finance']) IS NOT NULL;
  v_orders boolean := nova_private.actor_with_role(ARRAY['owner','admin','finance']) IS NOT NULL;
  v_services boolean := nova_private.actor_with_role(ARRAY['owner','admin']) IS NOT NULL;
BEGIN
  IF nova_private.actor_with_role(ARRAY['owner','admin','finance','support']) IS NULL THEN
    RETURN jsonb_build_object('ok',false,'status','forbidden');
  END IF;
  RETURN jsonb_build_object(
    'ok',true,
    'permissions',jsonb_build_object(
      'can_finance_actions',v_finance,
      'can_manage_orders',v_orders,
      'can_manage_services',v_services
    ),
    'payment_requests',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM (
      SELECT pr.id,pr.amount_usd,pr.method,pr.status,pr.reference,pr.created_at,pf.email
      FROM public.payment_requests pr LEFT JOIN public.profiles pf ON pf.id=pr.user_id
      WHERE pr.status IN ('pending','under_review') ORDER BY pr.created_at LIMIT v_limit
    ) x),'[]'::jsonb),
    'withdrawals',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM (
      SELECT w.id,w.amount_usd,w.network,w.destination,w.status,w.created_at,pf.email,
        CASE WHEN v_finance THEN w.payout_nonce ELSE NULL END AS payout_nonce
      FROM public.withdrawals w LEFT JOIN public.profiles pf ON pf.id=w.user_id
      WHERE w.status IN ('pending','processing') ORDER BY w.created_at LIMIT v_limit
    ) x),'[]'::jsonb),
    'orders',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM (
      SELECT o.id,o.amount_usd,o.status,o.created_at,o.metadata->'target' AS target,
        s.code AS service_code,s.name AS service_name,s.category AS service_category,pf.email
      FROM public.orders o LEFT JOIN public.services s ON s.id=o.service_id
      LEFT JOIN public.profiles pf ON pf.id=o.user_id
      WHERE o.status IN ('pending','processing') ORDER BY o.created_at LIMIT v_limit
    ) x),'[]'::jsonb),
    'services',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.display_order,x.name) FROM (
      SELECT s.code,s.name,s.category,s.is_active,s.display_order FROM public.services s
    ) x),'[]'::jsonb)
  );
END
$$;


ALTER FUNCTION public.nova_admin_queue(p_limit integer) OWNER TO nova_boost_owner;

--
-- Name: nova_admin_set_service_active(text, boolean); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_set_service_active(p_service_code text, p_active boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin']); n integer; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; IF p_service_code IS NULL OR p_active IS NULL THEN RETURN jsonb_build_object('ok',false,'status','invalid_input'); END IF; UPDATE public.services SET is_active = p_active, updated_at = now() WHERE code = p_service_code; GET DIAGNOSTICS n = ROW_COUNT; IF n = 0 THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (v_actor, 'service.set_active', 'service', p_service_code, jsonb_build_object('active', p_active)); RETURN jsonb_build_object('ok',true,'status','updated','is_active',p_active); END $$;


ALTER FUNCTION public.nova_admin_set_service_active(p_service_code text, p_active boolean) OWNER TO nova_boost_owner;

--
-- Name: nova_admin_withdrawal_complete(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_withdrawal_complete(p_withdrawal_id uuid, p_provider_reference text, p_payout_nonce uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','finance']); v_wd public.withdrawals%ROWTYPE; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; IF p_provider_reference IS NULL OR length(btrim(p_provider_reference)) NOT BETWEEN 3 AND 200 OR p_payout_nonce IS NULL THEN RETURN jsonb_build_object('ok',false,'status','invalid_input'); END IF; SELECT * INTO v_wd FROM public.withdrawals WHERE id=p_withdrawal_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; IF v_wd.status='completed' THEN RETURN jsonb_build_object('ok',true,'status','already_completed','duplicate',true); END IF; IF v_wd.status<>'processing' THEN RETURN jsonb_build_object('ok',false,'status','invalid_state','current',v_wd.status); END IF; IF v_wd.payout_nonce IS NULL OR v_wd.payout_nonce<>p_payout_nonce THEN RETURN jsonb_build_object('ok',false,'status','invalid_payout_nonce'); END IF; UPDATE public.withdrawals SET status='completed',provider_reference=btrim(p_provider_reference),payout_nonce=NULL,payout_locked_at=NULL,updated_at=now() WHERE id=v_wd.id; INSERT INTO public.audit_logs(actor_user_id,action,target_type,target_id,details) VALUES (v_actor,'withdrawal.completed','withdrawal',v_wd.id::text,jsonb_build_object('amount_usd',v_wd.amount_usd)); RETURN jsonb_build_object('ok',true,'status','completed'); END $$;


ALTER FUNCTION public.nova_admin_withdrawal_complete(p_withdrawal_id uuid, p_provider_reference text, p_payout_nonce uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_admin_withdrawal_fail(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_withdrawal_fail(p_withdrawal_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','finance']); v_wd public.withdrawals%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_key uuid; v_after numeric; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; SELECT * INTO v_wd FROM public.withdrawals WHERE id=p_withdrawal_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; IF v_wd.status IN ('failed','cancelled') THEN RETURN jsonb_build_object('ok',true,'status','already_released','duplicate',true); END IF; IF v_wd.status NOT IN ('pending','processing') THEN RETURN jsonb_build_object('ok',false,'status','invalid_state','current',v_wd.status); END IF; SELECT * INTO v_wallet FROM public.wallets WHERE user_id=v_wd.user_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','wallet_missing'); END IF; INSERT INTO public.wallet_operation_keys(user_id,request_id,operation_type) VALUES (v_wd.user_id,v_wd.id,'withdraw_release') RETURNING id INTO v_key; UPDATE public.wallets SET balance_usd=balance_usd+v_wd.amount_usd,updated_at=now() WHERE id=v_wallet.id RETURNING balance_usd INTO v_after; INSERT INTO public.wallet_transactions(wallet_id,user_id,operation_key_id,type,amount_usd,balance_before,balance_after,description) VALUES (v_wallet.id,v_wd.user_id,v_key,'withdrawal_release',v_wd.amount_usd,v_wallet.balance_usd,v_after,'Retrait annule'); UPDATE public.withdrawals SET status='failed',payout_nonce=NULL,payout_locked_at=NULL,updated_at=now() WHERE id=v_wd.id; INSERT INTO public.audit_logs(actor_user_id,action,target_type,target_id,details) VALUES (v_actor,'withdrawal.failed','withdrawal',v_wd.id::text,jsonb_build_object('reason',left(coalesce(p_reason,''),200),'amount_usd',v_wd.amount_usd)); RETURN jsonb_build_object('ok',true,'status','released','balance_usd',v_after); END $$;


ALTER FUNCTION public.nova_admin_withdrawal_fail(p_withdrawal_id uuid, p_reason text) OWNER TO nova_boost_owner;

--
-- Name: nova_admin_withdrawal_lock(uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_admin_withdrawal_lock(p_withdrawal_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','finance']); v_wd public.withdrawals%ROWTYPE; v_nonce uuid; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; SELECT * INTO v_wd FROM public.withdrawals WHERE id = p_withdrawal_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; IF v_wd.status <> 'pending' THEN RETURN jsonb_build_object('ok',false,'status','invalid_state','current',v_wd.status); END IF; v_nonce := gen_random_uuid(); UPDATE public.withdrawals SET status = 'processing', payout_locked_at = now(), payout_nonce = v_nonce, updated_at = now() WHERE id = v_wd.id; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id) VALUES (v_actor, 'withdrawal.locked', 'withdrawal', v_wd.id::text); RETURN jsonb_build_object('ok',true,'status','processing','payout_nonce',v_nonce); END $$;


ALTER FUNCTION public.nova_admin_withdrawal_lock(p_withdrawal_id uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_bloodstrike_allow_request(uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bloodstrike_allow_request(p_user uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE n10 integer; n24 integer; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF; PERFORM pg_advisory_xact_lock(hashtextextended('bs:' || p_user::text, 0)); DELETE FROM public.bloodstrike_validate_log WHERE user_id = p_user AND created_at < now() - interval '2 days'; SELECT count(*) INTO n10 FROM public.bloodstrike_validate_log WHERE user_id = p_user AND created_at > now() - interval '10 minutes'; SELECT count(*) INTO n24 FROM public.bloodstrike_validate_log WHERE user_id = p_user AND created_at > now() - interval '24 hours'; IF n10 >= 10 OR n24 >= 60 THEN RETURN false; END IF; INSERT INTO public.bloodstrike_validate_log(user_id) VALUES (p_user); RETURN true; END $$;


ALTER FUNCTION public.nova_bloodstrike_allow_request(p_user uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_bloodstrike_record_check(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bloodstrike_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN false; END IF; IF p_player_id IS NULL OR p_player_id !~ '^[0-9]{5,20}$' OR p_status IS NULL OR p_status NOT IN ('valid','invalid','not_recognized','unavailable') THEN RETURN false; END IF; DELETE FROM public.bloodstrike_player_checks WHERE user_id = p_user AND created_at < now() - interval '7 days'; INSERT INTO public.bloodstrike_player_checks(user_id, player_id, status, player_name) VALUES (p_user, p_player_id, p_status, left(p_player_name, 40)); RETURN true; END $_$;


ALTER FUNCTION public.nova_bloodstrike_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text) OWNER TO nova_boost_owner;

--
-- Name: nova_bs_complete(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bs_complete(p_order uuid, p_ref text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ BEGIN UPDATE public.orders SET status = 'completed', provider_reference = COALESCE(provider_reference, left(p_ref, 100)), updated_at = now() WHERE id = p_order AND status = 'processing'; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.bs_delivered', 'order', p_order::text, jsonb_build_object('provider_reference', left(p_ref, 100))); RETURN jsonb_build_object('ok', true); END $$;


ALTER FUNCTION public.nova_bs_complete(p_order uuid, p_ref text) OWNER TO nova_boost_owner;

--
-- Name: nova_bs_fail(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bs_fail(p_order uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_order public.orders%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_debit public.wallet_transactions%ROWTYPE; v_key uuid; v_after numeric; n integer; BEGIN SELECT * INTO v_order FROM public.orders WHERE id = p_order FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'order_not_found'); END IF; IF v_order.status NOT IN ('pending', 'processing') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state', 'current', v_order.status); END IF; SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_order.user_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF; SELECT * INTO v_debit FROM public.wallet_transactions WHERE order_id = p_order AND type = 'debit'; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'no_debit'); END IF; INSERT INTO public.order_refund_claims(order_id, user_id, status) VALUES (p_order, v_order.user_id, 'refunded') ON CONFLICT (order_id) DO NOTHING; GET DIAGNOSTICS n = ROW_COUNT; IF n = 0 THEN RETURN jsonb_build_object('ok', true, 'status', 'already_refunded', 'duplicate', true); END IF; INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (v_order.user_id, p_order, 'refund') RETURNING id INTO v_key; UPDATE public.wallets SET balance_usd = balance_usd + v_debit.amount_usd, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after; INSERT INTO public.wallet_transactions(wallet_id, user_id, order_id, operation_key_id, type, amount_usd, balance_before, balance_after, description) VALUES (v_wallet.id, v_order.user_id, p_order, v_key, 'refund', v_debit.amount_usd, v_wallet.balance_usd, v_after, 'Remboursement commande'); UPDATE public.orders SET status = 'refunded', updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300), 'failed_at', now())) WHERE id = p_order; UPDATE public.wallet_operation_keys SET result = jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after) WHERE id = v_key; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.bs_failed_refunded', 'order', p_order::text, jsonb_build_object('reason', left(COALESCE(p_reason, ''), 200), 'amount_usd', v_debit.amount_usd, 'user_id', v_order.user_id)); RETURN jsonb_build_object('ok', true, 'status', 'refunded', 'balance_usd', v_after); END $$;


ALTER FUNCTION public.nova_bs_fail(p_order uuid, p_reason text) OWNER TO nova_boost_owner;

--
-- Name: nova_bs_hold(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bs_hold(p_order uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ BEGIN UPDATE public.orders SET status = 'pending', updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', left(COALESCE(p_reason, ''), 300), 'held_at', now())) WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL; RETURN jsonb_build_object('ok', FOUND); END $$;


ALTER FUNCTION public.nova_bs_hold(p_order uuid, p_reason text) OWNER TO nova_boost_owner;

--
-- Name: nova_bs_set_ref(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bs_set_ref(p_order uuid, p_ref text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ BEGIN IF p_ref IS NULL OR length(p_ref) = 0 OR length(p_ref) > 100 THEN RETURN jsonb_build_object('ok', false); END IF; UPDATE public.orders SET provider_reference = p_ref, updated_at = now() WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL; RETURN jsonb_build_object('ok', FOUND); END $$;


ALTER FUNCTION public.nova_bs_set_ref(p_order uuid, p_ref text) OWNER TO nova_boost_owner;

--
-- Name: nova_bs_work(integer); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_bs_work(p_limit integer DEFAULT 5) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_svc uuid; v_new jsonb; v_track jsonb; BEGIN SELECT id INTO v_svc FROM public.services WHERE code = 'blood_strike'; IF v_svc IS NULL THEN RETURN jsonb_build_object('new', '[]'::jsonb, 'track', '[]'::jsonb); END IF; WITH picked AS (SELECT o.id FROM public.orders o WHERE o.service_id = v_svc AND o.created_at > now() - interval '3 days' AND (o.status = 'pending' OR (o.status = 'processing' AND o.provider_reference IS NULL AND (o.metadata #>> '{fulfil,locked_at}') IS NOT NULL AND (o.metadata #>> '{fulfil,locked_at}')::timestamptz < now() - interval '3 minutes')) ORDER BY o.created_at LIMIT greatest(1, least(coalesce(p_limit, 5), 20)) FOR UPDATE SKIP LOCKED), upd AS (UPDATE public.orders o SET status = 'processing', updated_at = now(), metadata = o.metadata || jsonb_build_object('fulfil', jsonb_build_object('locked_at', now())) FROM picked WHERE o.id = picked.id RETURNING o.id, o.created_at, o.metadata) SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', upd.id, 'created_at', upd.created_at, 'player_id', upd.metadata #>> '{target,player_id}', 'pack_code', upd.metadata #>> '{pack,code}', 'pack_label', upd.metadata #>> '{pack,label}', 'pack_kind', upd.metadata #>> '{pack,kind}', 'fazer_product', c.fazer_product, 'fazer_offer_id', c.fazer_offer_id, 'cost_usd', c.cost_usd)), '[]'::jsonb) INTO v_new FROM upd LEFT JOIN public.bloodstrike_pack_costs c ON c.pack_code = upd.metadata #>> '{pack,code}'; SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.id, 'created_at', t.created_at, 'provider_reference', t.provider_reference)), '[]'::jsonb) INTO v_track FROM (SELECT id, created_at, provider_reference FROM public.orders WHERE service_id = v_svc AND status = 'processing' AND provider_reference IS NOT NULL AND created_at > now() - interval '3 days' ORDER BY created_at LIMIT 10) t; RETURN jsonb_build_object('new', v_new, 'track', v_track); END $$;


ALTER FUNCTION public.nova_bs_work(p_limit integer) OWNER TO nova_boost_owner;

--
-- Name: nova_my_gift_codes(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_gift_codes() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (SELECT g.order_id, g.codes, g.created_at, s.name AS service_name FROM public.gift_codes g JOIN public.orders o ON o.id = g.order_id LEFT JOIN public.services s ON s.id = o.service_id WHERE g.user_id = v_uid ORDER BY g.created_at DESC LIMIT 100) t)); END $$;


ALTER FUNCTION public.nova_my_gift_codes() OWNER TO nova_boost_owner;

--
-- Name: nova_my_notifications(integer); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_notifications(p_limit integer DEFAULT 30) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (SELECT id, kind, title, body, read_at, created_at FROM public.user_notifications WHERE user_id = v_uid ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit,30),1),100)) t)); END $$;


ALTER FUNCTION public.nova_my_notifications(p_limit integer) OWNER TO nova_boost_owner;

--
-- Name: nova_my_orders(integer, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_orders(p_limit integer DEFAULT 50, p_status text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_uid uuid := public.current_auth_user_id();
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF;
  RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (
    SELECT o.id, o.status, o.amount_usd, o.created_at, o.updated_at, s.code AS service_code, s.name AS service_name,
           o.metadata->'pack'->>'label' AS pack_label,
           CASE WHEN o.metadata->'target'->>'player_id' IS NOT NULL THEN o.metadata->'target'->>'player_id' END AS player_id,
           (r.order_id IS NOT NULL) AS reviewed, r.rating AS review_rating
      FROM public.orders o
      LEFT JOIN public.services s ON s.id = o.service_id
      LEFT JOIN public.order_reviews r ON r.order_id = o.id
     WHERE o.user_id = v_uid AND (p_status IS NULL OR o.status = p_status)
     ORDER BY o.created_at DESC LIMIT least(greatest(coalesce(p_limit,50),1),200)) t));
END $$;


ALTER FUNCTION public.nova_my_orders(p_limit integer, p_status text) OWNER TO nova_boost_owner;

--
-- Name: nova_my_payment_requests(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_payment_requests() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (SELECT id, amount_usd, method, status, created_at FROM public.payment_requests WHERE user_id = v_uid ORDER BY created_at DESC LIMIT 50) t)); END $$;


ALTER FUNCTION public.nova_my_payment_requests() OWNER TO nova_boost_owner;

--
-- Name: nova_my_transactions(integer, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_transactions(p_limit integer DEFAULT 50, p_type text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (SELECT id, type, amount_usd, balance_after, description, order_id, created_at FROM public.wallet_transactions WHERE user_id = v_uid AND (p_type IS NULL OR type = p_type) ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit,50),1),200)) t)); END $$;


ALTER FUNCTION public.nova_my_transactions(p_limit integer, p_type text) OWNER TO nova_boost_owner;

--
-- Name: nova_my_wallet(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_wallet() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); r jsonb; BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; SELECT jsonb_build_object('ok',true,'balance_usd',w.balance_usd,'currency',w.currency,'is_frozen',w.is_frozen,'wallet_id','NB-' || w.public_code,'member_since',p.created_at,'pin_configured',EXISTS (SELECT 1 FROM public.wallet_pin_credentials c WHERE c.user_id = v_uid),'unread_notifications',(SELECT count(*) FROM public.user_notifications n WHERE n.user_id = v_uid AND n.read_at IS NULL)) INTO r FROM public.wallets w JOIN public.profiles p ON p.id = w.user_id WHERE w.user_id = v_uid; IF r IS NULL THEN RETURN jsonb_build_object('ok',false,'status','wallet_missing'); END IF; RETURN r; END $$;


ALTER FUNCTION public.nova_my_wallet() OWNER TO nova_boost_owner;

--
-- Name: nova_my_withdrawals(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_my_withdrawals() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; RETURN jsonb_build_object('ok',true,'items',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC),'[]'::jsonb) FROM (SELECT id, amount_usd, network, status, created_at, updated_at FROM public.withdrawals WHERE user_id = v_uid ORDER BY created_at DESC LIMIT 50) t)); END $$;


ALTER FUNCTION public.nova_my_withdrawals() OWNER TO nova_boost_owner;

--
-- Name: nova_notifications_mark_read(uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_notifications_mark_read(p_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_uid uuid := public.current_auth_user_id(); n integer; BEGIN IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; UPDATE public.user_notifications SET read_at = now() WHERE user_id = v_uid AND read_at IS NULL AND (p_id IS NULL OR id = p_id); GET DIAGNOSTICS n = ROW_COUNT; RETURN jsonb_build_object('ok',true,'updated',n); END $$;


ALTER FUNCTION public.nova_notifications_mark_read(p_id uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_order_refund(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_order_refund(p_order_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','finance']);
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  IF p_order_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  RETURN nova_private.refund_order_core(p_order_id, v_actor, p_reason, 'order.refunded');
END $$;


ALTER FUNCTION public.nova_order_refund(p_order_id uuid, p_reason text) OWNER TO nova_boost_owner;

--
-- Name: nova_payment_request_approve(uuid, uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_payment_request_approve(p_actor uuid, p_payment_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_pr public.payment_requests%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_key uuid; v_after numeric; v_res jsonb; BEGIN IF p_actor IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_actor OR p_payment_request_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE auth_subject = p_actor AND is_active = true AND role IN ('owner', 'finance')) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF; SELECT * INTO v_pr FROM public.payment_requests WHERE id = p_payment_request_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF; IF v_pr.status = 'approved' THEN RETURN jsonb_build_object('ok', true, 'status', 'already_approved', 'duplicate', true); END IF; IF v_pr.status NOT IN ('pending', 'under_review') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state'); END IF; SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_pr.user_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF; IF v_wallet.is_frozen THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_frozen'); END IF; INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (v_pr.user_id, v_pr.id, 'credit') RETURNING id INTO v_key; UPDATE public.wallets SET balance_usd = balance_usd + v_pr.amount_usd, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after; INSERT INTO public.wallet_transactions(wallet_id, user_id, operation_key_id, type, amount_usd, balance_before, balance_after, description) VALUES (v_wallet.id, v_pr.user_id, v_key, 'credit', v_pr.amount_usd, v_wallet.balance_usd, v_after, 'Depot ' || v_pr.method); UPDATE public.payment_requests SET status = 'approved', reviewed_by = p_actor, reviewed_at = now(), updated_at = now() WHERE id = v_pr.id; v_res := jsonb_build_object('ok', true, 'status', 'approved', 'balance_usd', v_after); UPDATE public.wallet_operation_keys SET result = v_res WHERE id = v_key; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (p_actor, 'payment_request.approved', 'payment_request', v_pr.id::text, jsonb_build_object('user_id', v_pr.user_id, 'amount_usd', v_pr.amount_usd)); RETURN v_res; END $$;


ALTER FUNCTION public.nova_payment_request_approve(p_actor uuid, p_payment_request_id uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_payment_request_create(uuid, uuid, numeric, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_payment_request_create(p_user uuid, p_request_id uuid, p_amount numeric, p_method text, p_reference text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_id uuid; v_existing uuid; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; IF p_request_id IS NULL THEN RETURN jsonb_build_object('ok',false,'status','invalid_input'); END IF; IF p_amount IS NULL OR p_amount < 1 OR p_amount > 100000 OR p_amount <> round(p_amount,2) THEN RETURN jsonb_build_object('ok',false,'status','invalid_amount'); END IF; IF p_method IS NULL OR p_method !~ '^[a-z0-9_]{2,20}$' OR (p_reference IS NOT NULL AND length(p_reference) > 120) THEN RETURN jsonb_build_object('ok',false,'status','invalid_input'); END IF; PERFORM 1 FROM public.profiles WHERE id = p_user FOR UPDATE; SELECT id INTO v_existing FROM public.payment_requests WHERE user_id = p_user AND request_id = p_request_id; IF FOUND THEN RETURN jsonb_build_object('ok',true,'status','created','payment_request_id',v_existing,'duplicate',true); END IF; IF (SELECT count(*) FROM public.payment_requests WHERE user_id = p_user AND status IN ('pending','under_review')) >= 5 THEN RETURN jsonb_build_object('ok',false,'status','too_many_pending'); END IF; INSERT INTO public.payment_requests(user_id, amount_usd, method, reference, request_id) VALUES (p_user, p_amount, p_method, nullif(btrim(p_reference),''), p_request_id) RETURNING id INTO v_id; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (p_user, 'payment_request.created', 'payment_request', v_id::text, jsonb_build_object('amount_usd', p_amount, 'method', p_method)); RETURN jsonb_build_object('ok',true,'status','created','payment_request_id',v_id); END $_$;


ALTER FUNCTION public.nova_payment_request_create(p_user uuid, p_request_id uuid, p_amount numeric, p_method text, p_reference text) OWNER TO nova_boost_owner;

--
-- Name: nova_payment_request_reject(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_payment_request_reject(p_payment_request_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','finance']); v_pr public.payment_requests%ROWTYPE; BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'status','forbidden'); END IF; SELECT * INTO v_pr FROM public.payment_requests WHERE id = p_payment_request_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; IF v_pr.status = 'rejected' THEN RETURN jsonb_build_object('ok',true,'status','already_rejected','duplicate',true); END IF; IF v_pr.status NOT IN ('pending','under_review') THEN RETURN jsonb_build_object('ok',false,'status','invalid_state'); END IF; UPDATE public.payment_requests SET status = 'rejected', reviewed_by = v_actor, reviewed_at = now(), updated_at = now() WHERE id = v_pr.id; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (v_actor, 'payment_request.rejected', 'payment_request', v_pr.id::text, jsonb_build_object('reason', left(coalesce(p_reason,''),200))); RETURN jsonb_build_object('ok',true,'status','rejected'); END $$;


ALTER FUNCTION public.nova_payment_request_reject(p_payment_request_id uuid, p_reason text) OWNER TO nova_boost_owner;

--
-- Name: nova_pin_change(uuid, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_pin_change(p_user uuid, p_old_pin text, p_new_pin text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_row public.wallet_pin_credentials%ROWTYPE; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_new_pin IS NULL OR p_new_pin !~ '^[0-9]{4}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin'); END IF; SELECT * INTO v_row FROM public.wallet_pin_credentials WHERE user_id = p_user FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_not_set'); END IF; IF v_row.locked_until IS NOT NULL AND v_row.locked_until > now() THEN RETURN jsonb_build_object('ok', false, 'status', 'locked'); END IF; IF v_row.locked_until IS NOT NULL THEN UPDATE public.wallet_pin_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE user_id = p_user; v_row.failed_attempts := 0; END IF; IF p_old_pin IS NULL OR p_old_pin !~ '^[0-9]{4}$' OR extensions.crypt(p_old_pin, v_row.pin_hash) <> v_row.pin_hash THEN UPDATE public.wallet_pin_credentials SET failed_attempts = least(failed_attempts + 1, 5), locked_until = CASE WHEN failed_attempts >= 4 THEN now() + interval '15 minutes' ELSE locked_until END, updated_at = now() WHERE user_id = p_user; RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin'); END IF; UPDATE public.wallet_pin_credentials SET pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf', 12)), failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE user_id = p_user; DELETE FROM public.wallet_pin_authorizations WHERE user_id = p_user; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id) VALUES (p_user, 'pin.changed', 'profile', p_user::text); RETURN jsonb_build_object('ok', true, 'status', 'pin_changed'); END $_$;


ALTER FUNCTION public.nova_pin_change(p_user uuid, p_old_pin text, p_new_pin text) OWNER TO nova_boost_owner;

--
-- Name: nova_pin_set(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_pin_set(p_user uuid, p_pin text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_pin'); END IF; IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; BEGIN INSERT INTO public.wallet_pin_credentials(user_id, pin_hash) VALUES (p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 12))); EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_already_set'); END; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id) VALUES (p_user, 'pin.set', 'profile', p_user::text); RETURN jsonb_build_object('ok', true, 'status', 'pin_set'); END $_$;


ALTER FUNCTION public.nova_pin_set(p_user uuid, p_pin text) OWNER TO nova_boost_owner;

--
-- Name: nova_pin_status(uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_pin_status(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; RETURN jsonb_build_object('ok', true, 'configured', EXISTS (SELECT 1 FROM public.wallet_pin_credentials WHERE user_id = p_user)); END $$;


ALTER FUNCTION public.nova_pin_status(p_user uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_pin_verify(uuid, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_pin_verify(p_user uuid, p_pin text, p_action text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_row public.wallet_pin_credentials%ROWTYPE; v_auth uuid; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_action IS NULL OR p_action NOT IN ('purchase', 'transfer', 'withdraw', 'unlock') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_action'); END IF; SELECT * INTO v_row FROM public.wallet_pin_credentials WHERE user_id = p_user FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pin_not_set'); END IF; IF v_row.locked_until IS NOT NULL AND v_row.locked_until > now() THEN RETURN jsonb_build_object('ok', false, 'status', 'locked', 'until', v_row.locked_until); END IF; IF v_row.locked_until IS NOT NULL THEN UPDATE public.wallet_pin_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE user_id = p_user; v_row.failed_attempts := 0; END IF; IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' OR extensions.crypt(p_pin, v_row.pin_hash) <> v_row.pin_hash THEN UPDATE public.wallet_pin_credentials SET failed_attempts = least(failed_attempts + 1, 5), locked_until = CASE WHEN failed_attempts >= 4 THEN now() + interval '15 minutes' ELSE locked_until END, updated_at = now() WHERE user_id = p_user; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (p_user, 'pin.failed', 'profile', p_user::text, jsonb_build_object('action', p_action)); RETURN jsonb_build_object('ok', false, 'status', CASE WHEN v_row.failed_attempts >= 4 THEN 'locked' ELSE 'invalid_pin' END); END IF; UPDATE public.wallet_pin_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE user_id = p_user; IF p_action = 'unlock' THEN RETURN jsonb_build_object('ok', true, 'status', 'verified'); END IF; DELETE FROM public.wallet_pin_authorizations WHERE user_id = p_user AND (expires_at < now() OR used_at IS NOT NULL); INSERT INTO public.wallet_pin_authorizations(user_id, action) VALUES (p_user, p_action) RETURNING id INTO v_auth; RETURN jsonb_build_object('ok', true, 'status', 'verified', 'authorization', v_auth); END $_$;


ALTER FUNCTION public.nova_pin_verify(p_user uuid, p_pin text, p_action text) OWNER TO nova_boost_owner;

--
-- Name: nova_public_stats(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_public_stats() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  SELECT jsonb_build_object(
    'delivered_count', (SELECT count(*) FROM public.orders WHERE status = 'completed'),
    'reviews_count', (SELECT count(*) FROM public.order_reviews WHERE is_published),
    'average_rating', (SELECT round(avg(rating)::numeric, 1) FROM public.order_reviews WHERE is_published),
    'median_delivery_minutes', (SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (updated_at - created_at)) / 60))::numeric, 0)
                                  FROM (SELECT created_at, updated_at FROM public.orders WHERE status = 'completed' ORDER BY updated_at DESC LIMIT 200) d),
    'recent_reviews', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT jsonb_build_object('rating', r.rating, 'comment', r.comment,
               'name', CASE WHEN r.show_name THEN nova_private.masked_name(p.display_name) ELSE 'Client Nova' END,
               'service', s.name, 'created_at', r.created_at) AS x
          FROM public.order_reviews r
          JOIN public.orders o ON o.id = r.order_id
          LEFT JOIN public.services s ON s.id = o.service_id
          LEFT JOIN public.profiles p ON p.id = r.user_id
         WHERE r.is_published AND r.comment IS NOT NULL
         ORDER BY r.created_at DESC LIMIT 12) t), '[]'::jsonb))
$$;


ALTER FUNCTION public.nova_public_stats() OWNER TO nova_boost_owner;

--
-- Name: nova_referral_apply(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_referral_apply(p_user uuid, p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$
DECLARE v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')); v_ref uuid;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF v_code !~ '^NOVA[A-HJ-NP-Z2-9]{6}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_code'); END IF;
  PERFORM 1 FROM public.profiles WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  IF EXISTS (SELECT 1 FROM public.referrals WHERE referred_id = p_user) THEN RETURN jsonb_build_object('ok', false, 'status', 'already_referred'); END IF;
  SELECT user_id INTO v_ref FROM public.referral_codes WHERE code = v_code;
  IF v_ref IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_code'); END IF;
  IF v_ref = p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'self'); END IF;
  IF EXISTS (SELECT 1 FROM public.referrals WHERE referred_id = v_ref AND referrer_id = p_user) THEN RETURN jsonb_build_object('ok', false, 'status', 'circular'); END IF;
  IF EXISTS (SELECT 1 FROM public.wallet_transactions WHERE user_id = p_user AND type = 'credit') THEN RETURN jsonb_build_object('ok', false, 'status', 'too_late'); END IF;
  INSERT INTO public.referrals(referred_id, referrer_id, code) VALUES (p_user, v_ref, v_code) ON CONFLICT (referred_id) DO NOTHING;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (p_user, 'referral.applied', 'profile', v_ref::text, jsonb_build_object('code', v_code));
  INSERT INTO public.user_notifications(user_id, kind, title, body) VALUES (v_ref, 'referral', 'Nouveau filleul', 'Un ami a rejoint Nova Boost avec ton code de parrainage.');
  RETURN jsonb_build_object('ok', true, 'status', 'applied');
END $_$;


ALTER FUNCTION public.nova_referral_apply(p_user uuid, p_code text) OWNER TO nova_boost_owner;

--
-- Name: nova_referral_summary(uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_referral_summary(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  RETURN jsonb_build_object('ok', true, 'status', 'ok',
    'code', nova_private.referral_code_for(p_user),
    'rate', 0.005,
    'referred_by', (SELECT r.code FROM public.referrals r WHERE r.referred_id = p_user),
    'can_apply', NOT EXISTS (SELECT 1 FROM public.referrals r WHERE r.referred_id = p_user)
                 AND NOT EXISTS (SELECT 1 FROM public.wallet_transactions t WHERE t.user_id = p_user AND t.type = 'credit'),
    'count', (SELECT count(*) FROM public.referrals WHERE referrer_id = p_user),
    'total_bonus', COALESCE((SELECT sum(bonus_htg) FROM public.referral_bonuses WHERE referrer_id = p_user), 0),
    'invited', COALESCE((SELECT jsonb_agg(x ORDER BY joined DESC) FROM (
        SELECT r.created_at AS joined, jsonb_build_object('name', nova_private.masked_name(p.display_name), 'joined_at', r.created_at,
               'bonus_htg', COALESCE((SELECT sum(b.bonus_htg) FROM public.referral_bonuses b WHERE b.referrer_id = p_user AND b.referred_id = r.referred_id), 0)) AS x
          FROM public.referrals r LEFT JOIN public.profiles p ON p.id = r.referred_id
         WHERE r.referrer_id = p_user ORDER BY r.created_at DESC LIMIT 50) s), '[]'::jsonb));
END $$;


ALTER FUNCTION public.nova_referral_summary(p_user uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_service_packs(text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_service_packs(p_service_code text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$ BEGIN IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF; IF p_service_code IS NULL OR length(p_service_code) > 64 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF; RETURN jsonb_build_object('ok', true, 'service_code', p_service_code, 'packs', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', sp.code, 'label', sp.label, 'kind', sp.kind, 'quantity', sp.quantity, 'price_htg', sp.price_htg) ORDER BY sp.sort, sp.code) FROM public.service_packs sp WHERE sp.service_code = p_service_code AND sp.active), '[]'::jsonb)); END $$;


ALTER FUNCTION public.nova_service_packs(p_service_code text) OWNER TO nova_boost_owner;

--
-- Name: nova_sms_ingest(text, text, numeric, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_prov text; v_code text; n integer;
BEGIN
  v_prov := CASE lower(regexp_replace(coalesce(p_provider, ''), '[^a-zA-Z]', '', 'g')) WHEN 'moncash' THEN 'MonCash' WHEN 'natcash' THEN 'NatCash' END;
  v_code := regexp_replace(coalesce(p_transcode, ''), '\D', '', 'g');
  IF v_prov IS NULL OR length(v_code) <> (CASE v_prov WHEN 'NatCash' THEN 14 ELSE 12 END)
     OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 500000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid');
  END IF;
  INSERT INTO public.sms_receipts(provider, transcode, amount_htg, raw_sms, sender_number)
  VALUES (v_prov, v_code, p_amount, left(p_raw, 1000), left(p_sender, 40))
  ON CONFLICT (provider, transcode) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'status', CASE WHEN n = 1 THEN 'stored' ELSE 'duplicate' END);
END $$;


ALTER FUNCTION public.nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text) OWNER TO nova_boost_owner;

--
-- Name: nova_submit_order_review(uuid, uuid, integer, text, boolean); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_submit_order_review(p_user uuid, p_order_id uuid, p_rating integer, p_comment text, p_show_name boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_comment text;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_rating'); END IF;
  v_comment := nullif(btrim(regexp_replace(coalesce(p_comment, ''), '[\r\n\t]+', ' ', 'g')), '');
  IF v_comment IS NOT NULL AND char_length(v_comment) > 300 THEN RETURN jsonb_build_object('ok', false, 'status', 'comment_too_long'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id AND user_id = p_user AND status = 'completed') THEN
    RETURN jsonb_build_object('ok', false, 'status', 'order_not_eligible');
  END IF;
  INSERT INTO public.order_reviews(order_id, user_id, rating, comment, show_name)
  VALUES (p_order_id, p_user, p_rating::smallint, v_comment, COALESCE(p_show_name, true)) ON CONFLICT (order_id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'already_reviewed'); END IF;
  RETURN jsonb_build_object('ok', true, 'status', 'saved');
END $$;


ALTER FUNCTION public.nova_submit_order_review(p_user uuid, p_order_id uuid, p_rating integer, p_comment text, p_show_name boolean) OWNER TO nova_boost_owner;

--
-- Name: nova_wallet_deposit_sms(uuid, text, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_wallet_deposit_sms(p_user uuid, p_provider text, p_transcode text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_code text; v_prov text; v_fails integer; v_sms public.sms_receipts%ROWTYPE; v_wallet public.wallets%ROWTYPE; v_key uuid; v_after numeric;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  v_code := regexp_replace(coalesce(p_transcode, ''), '\D', '', 'g');
  v_prov := CASE lower(regexp_replace(coalesce(p_provider, ''), '[^a-zA-Z]', '', 'g')) WHEN 'moncash' THEN 'MonCash' WHEN 'natcash' THEN 'NatCash' END;
  IF v_prov IS NULL OR length(v_code) <> (CASE v_prov WHEN 'NatCash' THEN 14 ELSE 12 END) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_code');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('dep:' || p_user::text, 0));
  DELETE FROM public.wallet_deposit_attempts WHERE user_id = p_user AND created_at < now() - interval '2 days';
  SELECT count(*) INTO v_fails FROM public.wallet_deposit_attempts WHERE user_id = p_user AND ok = false AND created_at > now() - interval '15 minutes';
  IF v_fails >= 20 THEN RETURN jsonb_build_object('ok', false, 'status', 'too_many_attempts'); END IF;
  SELECT * INTO v_sms FROM public.sms_receipts WHERE provider = v_prov AND transcode = v_code FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.wallet_deposit_attempts(user_id, ok) VALUES (p_user, false);
    RETURN jsonb_build_object('ok', false, 'status', 'not_found');
  END IF;
  IF v_sms.claimed_by IS NOT NULL THEN
    INSERT INTO public.wallet_deposit_attempts(user_id, ok) VALUES (p_user, false);
    RETURN jsonb_build_object('ok', false, 'status', 'already_used');
  END IF;
  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_missing'); END IF;
  IF v_wallet.is_frozen THEN RETURN jsonb_build_object('ok', false, 'status', 'wallet_frozen'); END IF;
  INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type)
  VALUES (p_user, v_sms.id, 'credit') ON CONFLICT (user_id, request_id, operation_type) DO NOTHING
  RETURNING id INTO v_key;
  IF v_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'already_used'); END IF;
  UPDATE public.sms_receipts SET claimed_by = p_user, claimed_at = now() WHERE id = v_sms.id;
  UPDATE public.wallets SET balance_usd = balance_usd + v_sms.amount_htg, updated_at = now()
   WHERE id = v_wallet.id RETURNING balance_usd INTO v_after;
  INSERT INTO public.wallet_transactions(wallet_id, user_id, operation_key_id, type, amount_usd, balance_before, balance_after, description)
  VALUES (v_wallet.id, p_user, v_key, 'credit', v_sms.amount_htg, v_wallet.balance_usd, v_after, 'Dépôt ' || v_prov || ' ' || v_code);
  UPDATE public.wallet_operation_keys SET result = jsonb_build_object('ok', true, 'status', 'credited', 'amount', v_sms.amount_htg, 'balance', v_after) WHERE id = v_key;
  INSERT INTO public.wallet_deposit_attempts(user_id, ok) VALUES (p_user, true);
  INSERT INTO public.user_notifications(user_id, kind, title, body)
  VALUES (p_user, 'deposit', 'Dépôt crédité', v_sms.amount_htg::text || ' HTG ajoutés à ton portefeuille (' || v_prov || ').');
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (p_user, 'wallet.deposit_sms', 'sms_receipt', v_sms.id::text, jsonb_build_object('provider', v_prov, 'amount_htg', v_sms.amount_htg));
  RETURN jsonb_build_object('ok', true, 'status', 'credited', 'amount', v_sms.amount_htg, 'balance', v_after);
END $$;


ALTER FUNCTION public.nova_wallet_deposit_sms(p_user uuid, p_provider text, p_transcode text) OWNER TO nova_boost_owner;

--
-- Name: nova_wallet_lookup(uuid, text); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_wallet_lookup(p_user uuid, p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_code text; v_to uuid; v_name text; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; DELETE FROM public.wallet_xfer_attempts WHERE user_id = p_user AND created_at < now() - interval '1 day'; IF (SELECT count(*) FROM public.wallet_xfer_attempts WHERE user_id = p_user AND kind = 'lookup' AND created_at > now() - interval '15 minutes') >= 20 THEN RETURN jsonb_build_object('ok',false,'status','too_many_attempts'); END IF; INSERT INTO public.wallet_xfer_attempts(user_id, kind) VALUES (p_user,'lookup'); v_code := upper(regexp_replace(btrim(coalesce(p_code,'')), '^NB-', '', 'i')); IF v_code !~ '^[A-HJ-NP-Z2-9]{4}$' THEN RETURN jsonb_build_object('ok',false,'status','invalid_code'); END IF; SELECT w.user_id INTO v_to FROM public.wallets w WHERE w.public_code = v_code; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; IF v_to = p_user THEN RETURN jsonb_build_object('ok',false,'status','self'); END IF; SELECT p.display_name INTO v_name FROM public.profiles p WHERE p.id = v_to; RETURN jsonb_build_object('ok',true,'status','found','display', CASE WHEN v_name IS NULL OR btrim(v_name) = '' THEN 'Utilisateur Nova Boost' ELSE left(btrim(v_name),1) || '****' END); END $_$;


ALTER FUNCTION public.nova_wallet_lookup(p_user uuid, p_code text) OWNER TO nova_boost_owner;

--
-- Name: nova_wallet_purchase(uuid, uuid, text, numeric, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  SELECT nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, p_amount_usd, p_target, p_pin_authorization, false)
$$;


ALTER FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$
DECLARE v_pack public.service_packs%ROWTYPE; v_res jsonb; v_order uuid; v_pid text; v_chk text; v_target jsonb := p_target;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_request_id IS NULL OR p_service_code IS NULL OR p_pack_code IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  SELECT * INTO v_pack FROM public.service_packs WHERE service_code = p_service_code AND code = p_pack_code AND active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF;
  IF p_service_code = 'blood_strike' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,20}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
    SELECT status INTO v_chk FROM public.bloodstrike_player_checks
     WHERE user_id = p_user AND player_id = v_pid AND created_at > now() - interval '30 minutes'
     ORDER BY created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified'); END IF;
    IF v_chk <> 'valid' THEN
      IF v_chk = 'invalid' THEN RETURN jsonb_build_object('ok', false, 'status', 'player_not_found'); END IF;
      RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bloodstrike_pack_costs WHERE pack_code = v_pack.code) THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
    v_target := jsonb_build_object('player_id', v_pid);
  END IF;
  v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_pack.price_htg, v_target, p_pin_authorization, true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('pack', jsonb_build_object(
      'code', v_pack.code, 'label', v_pack.label, 'kind', v_pack.kind, 'quantity', v_pack.quantity, 'price_htg', v_pack.price_htg)), updated_at = now()
     WHERE id = v_order AND user_id = p_user;
  END IF;
  RETURN v_res;
END $_$;


ALTER FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_wallet_transfer(uuid, text, numeric, uuid, uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_wallet_transfer(p_user uuid, p_to_code text, p_amount numeric, p_request_id uuid, p_pin_authorization uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_code text; v_to uuid; v_from public.wallets%ROWTYPE; v_dest public.wallets%ROWTYPE; v_existing jsonb; v_key uuid; v_from_after numeric; v_to_after numeric; v_res jsonb; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; IF p_request_id IS NULL OR p_to_code IS NULL THEN RETURN jsonb_build_object('ok',false,'status','invalid_input'); END IF; IF p_amount IS NULL OR p_amount < 0.5 OR p_amount > 10000 OR p_amount <> round(p_amount,2) THEN RETURN jsonb_build_object('ok',false,'status','invalid_amount'); END IF; v_code := upper(regexp_replace(btrim(p_to_code), '^NB-', '', 'i')); IF v_code !~ '^[A-HJ-NP-Z2-9]{4}$' THEN RETURN jsonb_build_object('ok',false,'status','invalid_code'); END IF; SELECT w.user_id INTO v_to FROM public.wallets w WHERE w.public_code = v_code; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','not_found'); END IF; IF v_to = p_user THEN RETURN jsonb_build_object('ok',false,'status','self'); END IF; DELETE FROM public.wallet_xfer_attempts WHERE user_id = p_user AND created_at < now() - interval '1 day'; IF (SELECT count(*) FROM public.wallet_xfer_attempts WHERE user_id = p_user AND kind = 'transfer' AND created_at > now() - interval '15 minutes') >= 10 THEN RETURN jsonb_build_object('ok',false,'status','too_many_attempts'); END IF; INSERT INTO public.wallet_xfer_attempts(user_id, kind) VALUES (p_user,'transfer'); PERFORM 1 FROM public.wallets WHERE user_id IN (p_user, v_to) ORDER BY user_id FOR UPDATE; SELECT * INTO v_from FROM public.wallets WHERE user_id = p_user; SELECT * INTO v_dest FROM public.wallets WHERE user_id = v_to; SELECT result INTO v_existing FROM public.wallet_operation_keys WHERE user_id = p_user AND request_id = p_request_id AND operation_type = 'transfer'; IF FOUND THEN RETURN COALESCE(v_existing,'{}'::jsonb) || jsonb_build_object('duplicate',true); END IF; IF v_from.is_frozen OR v_dest.is_frozen THEN RETURN jsonb_build_object('ok',false,'status','wallet_frozen'); END IF; IF v_from.balance_usd < p_amount THEN RETURN jsonb_build_object('ok',false,'status','insufficient_funds'); END IF; IF NOT nova_private.consume_pin_authorization(p_pin_authorization, p_user, 'transfer') THEN RETURN jsonb_build_object('ok',false,'status','pin_required'); END IF; INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (p_user, p_request_id, 'transfer') RETURNING id INTO v_key; UPDATE public.wallets SET balance_usd = balance_usd - p_amount, updated_at = now() WHERE id = v_from.id RETURNING balance_usd INTO v_from_after; UPDATE public.wallets SET balance_usd = balance_usd + p_amount, updated_at = now() WHERE id = v_dest.id RETURNING balance_usd INTO v_to_after; INSERT INTO public.wallet_transactions(wallet_id, user_id, operation_key_id, type, amount_usd, balance_before, balance_after, description) VALUES (v_from.id, p_user, v_key, 'transfer_out', p_amount, v_from.balance_usd, v_from_after, 'Transfert vers NB-' || v_code), (v_dest.id, v_to, v_key, 'transfer_in', p_amount, v_dest.balance_usd, v_to_after, 'Transfert de NB-' || v_from.public_code); v_res := jsonb_build_object('ok',true,'status','sent','balance_usd',v_from_after); UPDATE public.wallet_operation_keys SET result = v_res WHERE id = v_key; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (p_user, 'wallet.transfer', 'wallet', v_from.id::text, jsonb_build_object('to_user', v_to, 'amount_usd', p_amount)); RETURN v_res; END $_$;


ALTER FUNCTION public.nova_wallet_transfer(p_user uuid, p_to_code text, p_amount numeric, p_request_id uuid, p_pin_authorization uuid) OWNER TO nova_boost_owner;

--
-- Name: nova_withdrawal_request(uuid, uuid, numeric, text, text, uuid); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.nova_withdrawal_request(p_user uuid, p_request_id uuid, p_amount numeric, p_destination text, p_network text, p_pin_authorization uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_wallet public.wallets%ROWTYPE; v_existing jsonb; v_key uuid; v_wd uuid; v_after numeric; v_res jsonb; BEGIN IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok',false,'status','unauthenticated'); END IF; IF p_request_id IS NULL THEN RETURN jsonb_build_object('ok',false,'status','invalid_input'); END IF; IF p_amount IS NULL OR p_amount < 1 OR p_amount > 100000 OR p_amount <> round(p_amount,2) THEN RETURN jsonb_build_object('ok',false,'status','invalid_amount'); END IF; IF p_destination IS NULL OR p_destination !~ '^[A-Za-z0-9._:@+ -]{4,120}$' OR p_network IS NULL OR p_network !~ '^[a-z0-9_]{2,20}$' THEN RETURN jsonb_build_object('ok',false,'status','invalid_destination'); END IF; SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'status','wallet_missing'); END IF; SELECT result INTO v_existing FROM public.wallet_operation_keys WHERE user_id = p_user AND request_id = p_request_id AND operation_type = 'withdraw'; IF FOUND THEN RETURN COALESCE(v_existing,'{}'::jsonb) || jsonb_build_object('duplicate',true); END IF; IF v_wallet.is_frozen THEN RETURN jsonb_build_object('ok',false,'status','wallet_frozen'); END IF; IF v_wallet.balance_usd < p_amount THEN RETURN jsonb_build_object('ok',false,'status','insufficient_funds'); END IF; IF NOT nova_private.consume_pin_authorization(p_pin_authorization, p_user, 'withdraw') THEN RETURN jsonb_build_object('ok',false,'status','pin_required'); END IF; INSERT INTO public.wallet_operation_keys(user_id, request_id, operation_type) VALUES (p_user, p_request_id, 'withdraw') RETURNING id INTO v_key; UPDATE public.wallets SET balance_usd = balance_usd - p_amount, updated_at = now() WHERE id = v_wallet.id RETURNING balance_usd INTO v_after; INSERT INTO public.withdrawals(user_id, amount_usd, destination, network, status, request_id) VALUES (p_user, p_amount, btrim(p_destination), p_network, 'pending', p_request_id) RETURNING id INTO v_wd; INSERT INTO public.wallet_transactions(wallet_id, user_id, operation_key_id, type, amount_usd, balance_before, balance_after, description) VALUES (v_wallet.id, p_user, v_key, 'withdrawal_hold', p_amount, v_wallet.balance_usd, v_after, 'Retrait ' || p_network); v_res := jsonb_build_object('ok',true,'status','pending','withdrawal_id',v_wd,'balance_usd',v_after); UPDATE public.wallet_operation_keys SET result = v_res WHERE id = v_key; INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (p_user, 'withdrawal.requested', 'withdrawal', v_wd::text, jsonb_build_object('amount_usd', p_amount, 'network', p_network)); RETURN v_res; END $_$;


ALTER FUNCTION public.nova_withdrawal_request(p_user uuid, p_request_id uuid, p_amount numeric, p_destination text, p_network text, p_pin_authorization uuid) OWNER TO nova_boost_owner;

--
-- Name: wallet_assign_public_code(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.wallet_assign_public_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$ DECLARE v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_candidate text; i integer; BEGIN IF nullif(btrim(new.public_code),'') IS NOT NULL THEN new.public_code := upper(btrim(new.public_code)); IF new.public_code !~ '^[A-HJ-NP-Z2-9]{4}$' THEN RAISE EXCEPTION 'invalid_wallet_public_code'; END IF; RETURN new; END IF; LOOP v_candidate := ''; FOR i IN 1..4 LOOP v_candidate := v_candidate || substr(v_alphabet, floor(random() * length(v_alphabet))::integer + 1, 1); END LOOP; PERFORM pg_advisory_xact_lock(hashtext('wallet-public-code:' || v_candidate)); EXIT WHEN NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.public_code = v_candidate); END LOOP; new.public_code := v_candidate; RETURN new; END $_$;


ALTER FUNCTION public.wallet_assign_public_code() OWNER TO nova_boost_owner;

--
-- Name: wallet_tx_notify(); Type: FUNCTION; Schema: public; Owner: nova_boost_owner
--

CREATE FUNCTION public.wallet_tx_notify() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE t text;
BEGIN
  t := CASE new.type WHEN 'credit' THEN 'Dépôt crédité' WHEN 'debit' THEN 'Achat effectué' WHEN 'refund' THEN 'Remboursement reçu'
    WHEN 'transfer_in' THEN 'Transfert reçu' WHEN 'transfer_out' THEN 'Transfert envoyé' WHEN 'withdrawal_hold' THEN 'Retrait demandé'
    WHEN 'withdrawal_release' THEN 'Retrait annulé, fonds restitués'
    WHEN 'adjustment' THEN CASE WHEN new.description = 'Bonus parrainage' THEN 'Bonus de parrainage reçu' ELSE 'Ajustement du solde' END
    ELSE 'Mouvement de portefeuille' END;
  INSERT INTO public.user_notifications(user_id, kind, title, body) VALUES (new.user_id, 'wallet_' || new.type, t, new.amount_usd::text || ' HTG');
  RETURN new;
END $$;


ALTER FUNCTION public.wallet_tx_notify() OWNER TO nova_boost_owner;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: admin_users; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.admin_users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auth_subject uuid NOT NULL,
    role text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_users_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'support'::text, 'finance'::text])))
);


ALTER TABLE public.admin_users OWNER TO nova_boost_owner;

--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_user_id uuid,
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.audit_logs OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_pack_costs; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.bloodstrike_pack_costs (
    pack_code text NOT NULL,
    fazer_product text,
    fazer_offer_id text,
    cost_usd numeric NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bloodstrike_pack_costs_cost_usd_check CHECK ((cost_usd > (0)::numeric))
);


ALTER TABLE public.bloodstrike_pack_costs OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_player_checks; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.bloodstrike_player_checks (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    player_id text NOT NULL,
    status text NOT NULL,
    player_name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bloodstrike_player_checks_player_id_check CHECK ((player_id ~ '^[0-9]{5,20}$'::text)),
    CONSTRAINT bloodstrike_player_checks_status_check CHECK ((status = ANY (ARRAY['valid'::text, 'invalid'::text, 'not_recognized'::text, 'unavailable'::text])))
);


ALTER TABLE public.bloodstrike_player_checks OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_player_checks_id_seq; Type: SEQUENCE; Schema: public; Owner: nova_boost_owner
--

CREATE SEQUENCE public.bloodstrike_player_checks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.bloodstrike_player_checks_id_seq OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_player_checks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: nova_boost_owner
--

ALTER SEQUENCE public.bloodstrike_player_checks_id_seq OWNED BY public.bloodstrike_player_checks.id;


--
-- Name: bloodstrike_validate_log; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.bloodstrike_validate_log (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.bloodstrike_validate_log OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_validate_log_id_seq; Type: SEQUENCE; Schema: public; Owner: nova_boost_owner
--

CREATE SEQUENCE public.bloodstrike_validate_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.bloodstrike_validate_log_id_seq OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_validate_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: nova_boost_owner
--

ALTER SEQUENCE public.bloodstrike_validate_log_id_seq OWNED BY public.bloodstrike_validate_log.id;


--
-- Name: gift_codes; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.gift_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    codes jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.gift_codes OWNER TO nova_boost_owner;

--
-- Name: order_refund_claims; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.order_refund_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_refund_claims_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT order_refund_claims_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'refunded'::text, 'failed'::text])))
);


ALTER TABLE public.order_refund_claims OWNER TO nova_boost_owner;

--
-- Name: order_reviews; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.order_reviews (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    rating smallint NOT NULL,
    comment text,
    show_name boolean DEFAULT true NOT NULL,
    is_published boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_reviews_comment_check CHECK (((comment IS NULL) OR (char_length(comment) <= 300))),
    CONSTRAINT order_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.order_reviews OWNER TO nova_boost_owner;

--
-- Name: orders; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    service_id uuid,
    provider_id uuid,
    amount_usd numeric(18,2) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    provider_reference text,
    request_id uuid NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT orders_amount_usd_check CHECK ((amount_usd > (0)::numeric)),
    CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'cancelled'::text, 'refunded'::text])))
);


ALTER TABLE public.orders OWNER TO nova_boost_owner;

--
-- Name: payment_requests; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.payment_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    amount_usd numeric(18,2) NOT NULL,
    method text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reference text,
    proof_object_key text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid,
    CONSTRAINT payment_requests_amount_usd_check CHECK ((amount_usd > (0)::numeric)),
    CONSTRAINT payment_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])))
);


ALTER TABLE public.payment_requests OWNER TO nova_boost_owner;

--
-- Name: profiles; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text NOT NULL,
    display_name text,
    phone text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.profiles OWNER TO nova_boost_owner;

--
-- Name: providers; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.providers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.providers OWNER TO nova_boost_owner;

--
-- Name: referral_bonuses; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.referral_bonuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    referrer_id uuid NOT NULL,
    referred_id uuid NOT NULL,
    source_tx uuid NOT NULL,
    deposit_htg numeric(18,2) NOT NULL,
    bonus_htg numeric(18,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_bonuses_bonus_htg_check CHECK ((bonus_htg > (0)::numeric)),
    CONSTRAINT referral_bonuses_deposit_htg_check CHECK ((deposit_htg > (0)::numeric))
);


ALTER TABLE public.referral_bonuses OWNER TO nova_boost_owner;

--
-- Name: referral_codes; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.referral_codes (
    user_id uuid NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_codes_code_check CHECK ((code ~ '^NOVA[A-HJ-NP-Z2-9]{6}$'::text))
);


ALTER TABLE public.referral_codes OWNER TO nova_boost_owner;

--
-- Name: referrals; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.referrals (
    referred_id uuid NOT NULL,
    referrer_id uuid NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referrals_check CHECK ((referred_id <> referrer_id))
);


ALTER TABLE public.referrals OWNER TO nova_boost_owner;

--
-- Name: service_packs; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.service_packs (
    service_code text NOT NULL,
    code text NOT NULL,
    label text NOT NULL,
    kind text DEFAULT 'pack'::text NOT NULL,
    quantity bigint,
    price_htg numeric NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT service_packs_price_htg_check CHECK (((price_htg > (0)::numeric) AND (price_htg = round(price_htg, 2)))),
    CONSTRAINT service_packs_quantity_check CHECK (((quantity IS NULL) OR (quantity > 0)))
);


ALTER TABLE public.service_packs OWNER TO nova_boost_owner;

--
-- Name: services; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    description text,
    is_active boolean DEFAULT false NOT NULL,
    display_order integer DEFAULT 0 NOT NULL,
    min_amount_usd numeric(18,2),
    max_amount_usd numeric(18,2),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT services_check CHECK (((max_amount_usd IS NULL) OR (max_amount_usd >= min_amount_usd))),
    CONSTRAINT services_min_amount_usd_check CHECK (((min_amount_usd IS NULL) OR (min_amount_usd > (0)::numeric)))
);


ALTER TABLE public.services OWNER TO nova_boost_owner;

--
-- Name: sms_receipts; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.sms_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider text NOT NULL,
    transcode text NOT NULL,
    amount_htg numeric NOT NULL,
    raw_sms text,
    sender_number text,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_by uuid,
    claimed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sms_receipts_amount_htg_check CHECK (((amount_htg > (0)::numeric) AND (amount_htg <= (500000)::numeric))),
    CONSTRAINT sms_receipts_check CHECK (((transcode ~ '^[0-9]+$'::text) AND (length(transcode) =
CASE provider
    WHEN 'NatCash'::text THEN 14
    ELSE 12
END))),
    CONSTRAINT sms_receipts_provider_check CHECK ((provider = ANY (ARRAY['MonCash'::text, 'NatCash'::text])))
);


ALTER TABLE public.sms_receipts OWNER TO nova_boost_owner;

--
-- Name: user_notifications; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.user_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.user_notifications OWNER TO nova_boost_owner;

--
-- Name: wallet_deposit_attempts; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallet_deposit_attempts (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    ok boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.wallet_deposit_attempts OWNER TO nova_boost_owner;

--
-- Name: wallet_deposit_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: nova_boost_owner
--

CREATE SEQUENCE public.wallet_deposit_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.wallet_deposit_attempts_id_seq OWNER TO nova_boost_owner;

--
-- Name: wallet_deposit_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: nova_boost_owner
--

ALTER SEQUENCE public.wallet_deposit_attempts_id_seq OWNED BY public.wallet_deposit_attempts.id;


--
-- Name: wallet_operation_keys; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallet_operation_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    request_id uuid NOT NULL,
    operation_type text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_operation_keys_operation_type_check CHECK ((operation_type = ANY (ARRAY['purchase'::text, 'credit'::text, 'debit'::text, 'refund'::text, 'transfer'::text, 'withdraw'::text, 'withdraw_release'::text, 'referral_bonus'::text])))
);


ALTER TABLE public.wallet_operation_keys OWNER TO nova_boost_owner;

--
-- Name: wallet_pin_authorizations; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallet_pin_authorizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    action text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:02:00'::interval) NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_pin_authorizations_action_check CHECK ((action = ANY (ARRAY['purchase'::text, 'transfer'::text, 'withdraw'::text])))
);


ALTER TABLE public.wallet_pin_authorizations OWNER TO nova_boost_owner;

--
-- Name: wallet_pin_credentials; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallet_pin_credentials (
    user_id uuid NOT NULL,
    pin_hash text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_pin_credentials_failed_attempts_check CHECK (((failed_attempts >= 0) AND (failed_attempts <= 5)))
);


ALTER TABLE public.wallet_pin_credentials OWNER TO nova_boost_owner;

--
-- Name: wallet_transactions; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallet_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    wallet_id uuid NOT NULL,
    user_id uuid NOT NULL,
    order_id uuid,
    operation_key_id uuid,
    type text NOT NULL,
    amount_usd numeric(18,2) NOT NULL,
    balance_before numeric(18,2) NOT NULL,
    balance_after numeric(18,2) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_transactions_amount_usd_check CHECK ((amount_usd > (0)::numeric)),
    CONSTRAINT wallet_transactions_balance_after_check CHECK ((balance_after >= (0)::numeric)),
    CONSTRAINT wallet_transactions_balance_before_check CHECK ((balance_before >= (0)::numeric)),
    CONSTRAINT wallet_transactions_type_check CHECK ((type = ANY (ARRAY['credit'::text, 'debit'::text, 'refund'::text, 'adjustment'::text, 'transfer_in'::text, 'transfer_out'::text, 'withdrawal_hold'::text, 'withdrawal_release'::text])))
);


ALTER TABLE public.wallet_transactions OWNER TO nova_boost_owner;

--
-- Name: wallet_xfer_attempts; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallet_xfer_attempts (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_xfer_attempts_kind_check CHECK ((kind = ANY (ARRAY['lookup'::text, 'transfer'::text])))
);


ALTER TABLE public.wallet_xfer_attempts OWNER TO nova_boost_owner;

--
-- Name: wallet_xfer_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: nova_boost_owner
--

CREATE SEQUENCE public.wallet_xfer_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.wallet_xfer_attempts_id_seq OWNER TO nova_boost_owner;

--
-- Name: wallet_xfer_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: nova_boost_owner
--

ALTER SEQUENCE public.wallet_xfer_attempts_id_seq OWNED BY public.wallet_xfer_attempts.id;


--
-- Name: wallets; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.wallets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    balance_usd numeric(18,2) DEFAULT 0 NOT NULL,
    currency text DEFAULT 'HTG'::text NOT NULL,
    is_frozen boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    public_code text NOT NULL,
    CONSTRAINT wallets_balance_usd_check CHECK ((balance_usd >= (0)::numeric)),
    CONSTRAINT wallets_currency_check CHECK ((currency = 'HTG'::text))
);


ALTER TABLE public.wallets OWNER TO nova_boost_owner;

--
-- Name: withdrawals; Type: TABLE; Schema: public; Owner: nova_boost_owner
--

CREATE TABLE public.withdrawals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    amount_usd numeric(18,2) NOT NULL,
    destination text NOT NULL,
    network text,
    status text DEFAULT 'pending'::text NOT NULL,
    payout_locked_at timestamp with time zone,
    payout_nonce uuid,
    provider_reference text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid,
    CONSTRAINT withdrawals_amount_usd_check CHECK ((amount_usd > (0)::numeric)),
    CONSTRAINT withdrawals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'cancelled'::text])))
);


ALTER TABLE public.withdrawals OWNER TO nova_boost_owner;

--
-- Name: bloodstrike_player_checks id; Type: DEFAULT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.bloodstrike_player_checks ALTER COLUMN id SET DEFAULT nextval('public.bloodstrike_player_checks_id_seq'::regclass);


--
-- Name: bloodstrike_validate_log id; Type: DEFAULT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.bloodstrike_validate_log ALTER COLUMN id SET DEFAULT nextval('public.bloodstrike_validate_log_id_seq'::regclass);


--
-- Name: wallet_deposit_attempts id; Type: DEFAULT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_deposit_attempts ALTER COLUMN id SET DEFAULT nextval('public.wallet_deposit_attempts_id_seq'::regclass);


--
-- Name: wallet_xfer_attempts id; Type: DEFAULT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_xfer_attempts ALTER COLUMN id SET DEFAULT nextval('public.wallet_xfer_attempts_id_seq'::regclass);


--
-- Name: admin_users admin_users_auth_subject_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.admin_users
    ADD CONSTRAINT admin_users_auth_subject_key UNIQUE (auth_subject);


--
-- Name: admin_users admin_users_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.admin_users
    ADD CONSTRAINT admin_users_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: bloodstrike_pack_costs bloodstrike_pack_costs_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.bloodstrike_pack_costs
    ADD CONSTRAINT bloodstrike_pack_costs_pkey PRIMARY KEY (pack_code);


--
-- Name: bloodstrike_player_checks bloodstrike_player_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.bloodstrike_player_checks
    ADD CONSTRAINT bloodstrike_player_checks_pkey PRIMARY KEY (id);


--
-- Name: bloodstrike_validate_log bloodstrike_validate_log_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.bloodstrike_validate_log
    ADD CONSTRAINT bloodstrike_validate_log_pkey PRIMARY KEY (id);


--
-- Name: gift_codes gift_codes_order_id_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.gift_codes
    ADD CONSTRAINT gift_codes_order_id_key UNIQUE (order_id);


--
-- Name: gift_codes gift_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.gift_codes
    ADD CONSTRAINT gift_codes_pkey PRIMARY KEY (id);


--
-- Name: order_refund_claims order_refund_claims_order_id_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_refund_claims
    ADD CONSTRAINT order_refund_claims_order_id_key UNIQUE (order_id);


--
-- Name: order_refund_claims order_refund_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_refund_claims
    ADD CONSTRAINT order_refund_claims_pkey PRIMARY KEY (id);


--
-- Name: order_reviews order_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_reviews
    ADD CONSTRAINT order_reviews_pkey PRIMARY KEY (order_id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: orders orders_user_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_user_id_request_id_key UNIQUE (user_id, request_id);


--
-- Name: payment_requests payment_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.payment_requests
    ADD CONSTRAINT payment_requests_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: providers providers_code_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.providers
    ADD CONSTRAINT providers_code_key UNIQUE (code);


--
-- Name: providers providers_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.providers
    ADD CONSTRAINT providers_pkey PRIMARY KEY (id);


--
-- Name: referral_bonuses referral_bonuses_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_bonuses
    ADD CONSTRAINT referral_bonuses_pkey PRIMARY KEY (id);


--
-- Name: referral_bonuses referral_bonuses_source_tx_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_bonuses
    ADD CONSTRAINT referral_bonuses_source_tx_key UNIQUE (source_tx);


--
-- Name: referral_codes referral_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_codes
    ADD CONSTRAINT referral_codes_code_key UNIQUE (code);


--
-- Name: referral_codes referral_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_codes
    ADD CONSTRAINT referral_codes_pkey PRIMARY KEY (user_id);


--
-- Name: referrals referrals_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_pkey PRIMARY KEY (referred_id);


--
-- Name: service_packs service_packs_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.service_packs
    ADD CONSTRAINT service_packs_pkey PRIMARY KEY (service_code, code);


--
-- Name: services services_code_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_code_key UNIQUE (code);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: sms_receipts sms_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.sms_receipts
    ADD CONSTRAINT sms_receipts_pkey PRIMARY KEY (id);


--
-- Name: sms_receipts sms_receipts_provider_transcode_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.sms_receipts
    ADD CONSTRAINT sms_receipts_provider_transcode_key UNIQUE (provider, transcode);


--
-- Name: user_notifications user_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_pkey PRIMARY KEY (id);


--
-- Name: wallet_deposit_attempts wallet_deposit_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_deposit_attempts
    ADD CONSTRAINT wallet_deposit_attempts_pkey PRIMARY KEY (id);


--
-- Name: wallet_operation_keys wallet_operation_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_operation_keys
    ADD CONSTRAINT wallet_operation_keys_pkey PRIMARY KEY (id);


--
-- Name: wallet_operation_keys wallet_operation_keys_user_id_request_id_operation_type_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_operation_keys
    ADD CONSTRAINT wallet_operation_keys_user_id_request_id_operation_type_key UNIQUE (user_id, request_id, operation_type);


--
-- Name: wallet_pin_authorizations wallet_pin_authorizations_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_pin_authorizations
    ADD CONSTRAINT wallet_pin_authorizations_pkey PRIMARY KEY (id);


--
-- Name: wallet_pin_credentials wallet_pin_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_pin_credentials
    ADD CONSTRAINT wallet_pin_credentials_pkey PRIMARY KEY (user_id);


--
-- Name: wallet_transactions wallet_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_pkey PRIMARY KEY (id);


--
-- Name: wallet_xfer_attempts wallet_xfer_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_xfer_attempts
    ADD CONSTRAINT wallet_xfer_attempts_pkey PRIMARY KEY (id);


--
-- Name: wallets wallets_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallets
    ADD CONSTRAINT wallets_pkey PRIMARY KEY (id);


--
-- Name: wallets wallets_user_id_key; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallets
    ADD CONSTRAINT wallets_user_id_key UNIQUE (user_id);


--
-- Name: withdrawals withdrawals_pkey; Type: CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.withdrawals
    ADD CONSTRAINT withdrawals_pkey PRIMARY KEY (id);


--
-- Name: audit_logs_actor_created_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX audit_logs_actor_created_idx ON public.audit_logs USING btree (actor_user_id, created_at DESC);


--
-- Name: bloodstrike_player_checks_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX bloodstrike_player_checks_idx ON public.bloodstrike_player_checks USING btree (user_id, player_id, created_at DESC);


--
-- Name: bloodstrike_validate_log_user_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX bloodstrike_validate_log_user_idx ON public.bloodstrike_validate_log USING btree (user_id, created_at);


--
-- Name: order_reviews_published_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX order_reviews_published_idx ON public.order_reviews USING btree (created_at DESC) WHERE is_published;


--
-- Name: orders_status_created_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX orders_status_created_idx ON public.orders USING btree (status, created_at DESC);


--
-- Name: orders_user_created_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX orders_user_created_idx ON public.orders USING btree (user_id, created_at DESC);


--
-- Name: payment_requests_user_created_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX payment_requests_user_created_idx ON public.payment_requests USING btree (user_id, created_at DESC);


--
-- Name: payment_requests_user_request_uidx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE UNIQUE INDEX payment_requests_user_request_uidx ON public.payment_requests USING btree (user_id, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: profiles_email_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX profiles_email_idx ON public.profiles USING btree (email);


--
-- Name: referral_bonuses_referrer_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX referral_bonuses_referrer_idx ON public.referral_bonuses USING btree (referrer_id);


--
-- Name: referrals_referrer_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX referrals_referrer_idx ON public.referrals USING btree (referrer_id, created_at DESC);


--
-- Name: user_notifications_user_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX user_notifications_user_idx ON public.user_notifications USING btree (user_id, created_at DESC);


--
-- Name: wallet_deposit_attempts_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX wallet_deposit_attempts_idx ON public.wallet_deposit_attempts USING btree (user_id, created_at DESC);


--
-- Name: wallet_pin_auth_user_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX wallet_pin_auth_user_idx ON public.wallet_pin_authorizations USING btree (user_id, created_at DESC);


--
-- Name: wallet_transactions_user_created_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX wallet_transactions_user_created_idx ON public.wallet_transactions USING btree (user_id, created_at DESC);


--
-- Name: wallet_tx_one_debit_per_order; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE UNIQUE INDEX wallet_tx_one_debit_per_order ON public.wallet_transactions USING btree (order_id) WHERE ((type = 'debit'::text) AND (order_id IS NOT NULL));


--
-- Name: wallet_tx_one_refund_per_order; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE UNIQUE INDEX wallet_tx_one_refund_per_order ON public.wallet_transactions USING btree (order_id) WHERE ((type = 'refund'::text) AND (order_id IS NOT NULL));


--
-- Name: wallet_xfer_attempts_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX wallet_xfer_attempts_idx ON public.wallet_xfer_attempts USING btree (user_id, kind, created_at DESC);


--
-- Name: wallets_public_code_uidx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE UNIQUE INDEX wallets_public_code_uidx ON public.wallets USING btree (public_code);


--
-- Name: withdrawals_user_created_idx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE INDEX withdrawals_user_created_idx ON public.withdrawals USING btree (user_id, created_at DESC);


--
-- Name: withdrawals_user_request_uidx; Type: INDEX; Schema: public; Owner: nova_boost_owner
--

CREATE UNIQUE INDEX withdrawals_user_request_uidx ON public.withdrawals USING btree (user_id, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: wallet_transactions referral_pay_bonus_trg; Type: TRIGGER; Schema: public; Owner: nova_boost_owner
--

CREATE TRIGGER referral_pay_bonus_trg AFTER INSERT ON public.wallet_transactions FOR EACH ROW WHEN ((new.type = 'credit'::text)) EXECUTE FUNCTION nova_private.referral_pay_bonus();


--
-- Name: wallet_transactions wallet_tx_notify_trg; Type: TRIGGER; Schema: public; Owner: nova_boost_owner
--

CREATE TRIGGER wallet_tx_notify_trg AFTER INSERT ON public.wallet_transactions FOR EACH ROW EXECUTE FUNCTION public.wallet_tx_notify();


--
-- Name: wallets wallets_assign_public_code; Type: TRIGGER; Schema: public; Owner: nova_boost_owner
--

CREATE TRIGGER wallets_assign_public_code BEFORE INSERT OR UPDATE OF public_code ON public.wallets FOR EACH ROW EXECUTE FUNCTION public.wallet_assign_public_code();


--
-- Name: admin_users admin_users_auth_subject_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.admin_users
    ADD CONSTRAINT admin_users_auth_subject_fkey FOREIGN KEY (auth_subject) REFERENCES neon_auth."user"(id) ON DELETE RESTRICT;


--
-- Name: audit_logs audit_logs_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: gift_codes gift_codes_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.gift_codes
    ADD CONSTRAINT gift_codes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: gift_codes gift_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.gift_codes
    ADD CONSTRAINT gift_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: order_refund_claims order_refund_claims_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_refund_claims
    ADD CONSTRAINT order_refund_claims_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: order_refund_claims order_refund_claims_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_refund_claims
    ADD CONSTRAINT order_refund_claims_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: order_reviews order_reviews_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_reviews
    ADD CONSTRAINT order_reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_reviews order_reviews_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.order_reviews
    ADD CONSTRAINT order_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: orders orders_provider_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES public.providers(id) ON DELETE RESTRICT;


--
-- Name: orders orders_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE RESTRICT;


--
-- Name: orders orders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: payment_requests payment_requests_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.payment_requests
    ADD CONSTRAINT payment_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: payment_requests payment_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.payment_requests
    ADD CONSTRAINT payment_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES neon_auth."user"(id) ON DELETE RESTRICT;


--
-- Name: referral_bonuses referral_bonuses_referred_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_bonuses
    ADD CONSTRAINT referral_bonuses_referred_id_fkey FOREIGN KEY (referred_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: referral_bonuses referral_bonuses_referrer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_bonuses
    ADD CONSTRAINT referral_bonuses_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: referral_codes referral_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referral_codes
    ADD CONSTRAINT referral_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: referrals referrals_referred_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_referred_id_fkey FOREIGN KEY (referred_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: referrals referrals_referrer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: service_packs service_packs_service_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.service_packs
    ADD CONSTRAINT service_packs_service_code_fkey FOREIGN KEY (service_code) REFERENCES public.services(code) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sms_receipts sms_receipts_claimed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.sms_receipts
    ADD CONSTRAINT sms_receipts_claimed_by_fkey FOREIGN KEY (claimed_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: user_notifications user_notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: wallet_deposit_attempts wallet_deposit_attempts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_deposit_attempts
    ADD CONSTRAINT wallet_deposit_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: wallet_operation_keys wallet_operation_keys_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_operation_keys
    ADD CONSTRAINT wallet_operation_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: wallet_pin_authorizations wallet_pin_authorizations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_pin_authorizations
    ADD CONSTRAINT wallet_pin_authorizations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: wallet_pin_credentials wallet_pin_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_pin_credentials
    ADD CONSTRAINT wallet_pin_credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: wallet_transactions wallet_transactions_operation_key_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_operation_key_id_fkey FOREIGN KEY (operation_key_id) REFERENCES public.wallet_operation_keys(id) ON DELETE RESTRICT;


--
-- Name: wallet_transactions wallet_transactions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: wallet_transactions wallet_transactions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: wallet_transactions wallet_transactions_wallet_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES public.wallets(id) ON DELETE RESTRICT;


--
-- Name: wallet_xfer_attempts wallet_xfer_attempts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallet_xfer_attempts
    ADD CONSTRAINT wallet_xfer_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: wallets wallets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.wallets
    ADD CONSTRAINT wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: withdrawals withdrawals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE ONLY public.withdrawals
    ADD CONSTRAINT withdrawals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: admin_users; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_users admin_users_admin_only; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY admin_users_admin_only ON public.admin_users TO nova_boost_app USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());


--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs audit_logs_admin_only; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY audit_logs_admin_only ON public.audit_logs FOR SELECT TO nova_boost_app USING (public.is_active_admin());


--
-- Name: bloodstrike_pack_costs; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.bloodstrike_pack_costs ENABLE ROW LEVEL SECURITY;

--
-- Name: bloodstrike_player_checks; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.bloodstrike_player_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: bloodstrike_validate_log; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.bloodstrike_validate_log ENABLE ROW LEVEL SECURITY;

--
-- Name: gift_codes; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.gift_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: gift_codes gift_codes_select_self; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY gift_codes_select_self ON public.gift_codes FOR SELECT TO nova_boost_app USING ((user_id = public.current_auth_user_id()));


--
-- Name: order_refund_claims; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.order_refund_claims ENABLE ROW LEVEL SECURITY;

--
-- Name: order_refund_claims order_refund_claims_admin_only; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY order_refund_claims_admin_only ON public.order_refund_claims TO nova_boost_app USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());


--
-- Name: order_reviews; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.order_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: order_reviews order_reviews_self; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY order_reviews_self ON public.order_reviews FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: orders; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

--
-- Name: orders orders_select_self_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY orders_select_self_or_admin ON public.orders FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: payment_requests; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.payment_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_requests payment_requests_select_self_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY payment_requests_select_self_or_admin ON public.payment_requests FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_select_self_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY profiles_select_self_or_admin ON public.profiles FOR SELECT TO nova_boost_app USING (((id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: providers; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.providers ENABLE ROW LEVEL SECURITY;

--
-- Name: providers providers_admin_only; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY providers_admin_only ON public.providers TO nova_boost_app USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());


--
-- Name: referral_bonuses; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.referral_bonuses ENABLE ROW LEVEL SECURITY;

--
-- Name: referral_bonuses referral_bonuses_self; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY referral_bonuses_self ON public.referral_bonuses FOR SELECT TO nova_boost_app USING (((referrer_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: referral_codes; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: referral_codes referral_codes_self; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY referral_codes_self ON public.referral_codes FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: referrals; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

--
-- Name: referrals referrals_self; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY referrals_self ON public.referrals FOR SELECT TO nova_boost_app USING (((referrer_id = public.current_auth_user_id()) OR (referred_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: service_packs; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.service_packs ENABLE ROW LEVEL SECURITY;

--
-- Name: service_packs service_packs_admin_only; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY service_packs_admin_only ON public.service_packs USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());


--
-- Name: services; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

--
-- Name: services services_select_active_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY services_select_active_or_admin ON public.services FOR SELECT TO nova_boost_app USING (((is_active = true) OR public.is_active_admin()));


--
-- Name: sms_receipts; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.sms_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: user_notifications; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: user_notifications user_notifications_select_self; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY user_notifications_select_self ON public.user_notifications FOR SELECT TO nova_boost_app USING ((user_id = public.current_auth_user_id()));


--
-- Name: wallet_deposit_attempts; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallet_deposit_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: wallet_operation_keys; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallet_operation_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: wallet_operation_keys wallet_operation_keys_admin_only; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY wallet_operation_keys_admin_only ON public.wallet_operation_keys TO nova_boost_app USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());


--
-- Name: wallet_pin_authorizations; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallet_pin_authorizations ENABLE ROW LEVEL SECURITY;

--
-- Name: wallet_pin_credentials; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallet_pin_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: wallet_transactions; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: wallet_transactions wallet_transactions_select_self_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY wallet_transactions_select_self_or_admin ON public.wallet_transactions FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: wallet_xfer_attempts; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallet_xfer_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: wallets; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;

--
-- Name: wallets wallets_select_self_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY wallets_select_self_or_admin ON public.wallets FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: withdrawals; Type: ROW SECURITY; Schema: public; Owner: nova_boost_owner
--

ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;

--
-- Name: withdrawals withdrawals_select_self_or_admin; Type: POLICY; Schema: public; Owner: nova_boost_owner
--

CREATE POLICY withdrawals_select_self_or_admin ON public.withdrawals FOR SELECT TO nova_boost_app USING (((user_id = public.current_auth_user_id()) OR public.is_active_admin()));


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: pg_database_owner
--

GRANT USAGE ON SCHEMA public TO nova_boost_app;
GRANT USAGE ON SCHEMA public TO nova_boost_webhook;
GRANT USAGE ON SCHEMA public TO nova_boost_api;


--
-- Name: FUNCTION actor_with_role(p_roles text[]); Type: ACL; Schema: nova_private; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION nova_private.actor_with_role(p_roles text[]) FROM PUBLIC;


--
-- Name: FUNCTION consume_pin_authorization(p_auth uuid, p_user uuid, p_action text); Type: ACL; Schema: nova_private; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION nova_private.consume_pin_authorization(p_auth uuid, p_user uuid, p_action text) FROM PUBLIC;


--
-- Name: FUNCTION referral_code_for(p_user uuid); Type: ACL; Schema: nova_private; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION nova_private.referral_code_for(p_user uuid) FROM PUBLIC;


--
-- Name: FUNCTION referral_pay_bonus(); Type: ACL; Schema: nova_private; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION nova_private.referral_pay_bonus() FROM PUBLIC;


--
-- Name: FUNCTION refund_order_core(p_order uuid, p_actor uuid, p_reason text, p_action text); Type: ACL; Schema: nova_private; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION nova_private.refund_order_core(p_order uuid, p_actor uuid, p_reason text, p_action text) FROM PUBLIC;


--
-- Name: FUNCTION wallet_purchase_core(p_user uuid, p_request_id uuid, p_service_code text, p_amount numeric, p_target jsonb, p_pin_authorization uuid, p_from_pack boolean); Type: ACL; Schema: nova_private; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION nova_private.wallet_purchase_core(p_user uuid, p_request_id uuid, p_service_code text, p_amount numeric, p_target jsonb, p_pin_authorization uuid, p_from_pack boolean) FROM PUBLIC;


--
-- Name: FUNCTION bootstrap_nova_user_profile(p_user_id uuid, p_email text, p_display_name text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.bootstrap_nova_user_profile(p_user_id uuid, p_email text, p_display_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.bootstrap_nova_user_profile(p_user_id uuid, p_email text, p_display_name text) TO nova_boost_webhook;


--
-- Name: FUNCTION current_auth_user_id(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT ALL ON FUNCTION public.current_auth_user_id() TO nova_boost_app;


--
-- Name: FUNCTION is_active_admin(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_active_admin() TO nova_boost_app;
GRANT ALL ON FUNCTION public.is_active_admin() TO nova_boost_api;


--
-- Name: FUNCTION list_active_services(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.list_active_services() FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_active_services() TO nova_boost_webhook;


--
-- Name: FUNCTION nova_admin_deliver_gift_codes(p_order_id uuid, p_codes jsonb); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_deliver_gift_codes(p_order_id uuid, p_codes jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_deliver_gift_codes(p_order_id uuid, p_codes jsonb) TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_order_status(p_order_id uuid, p_status text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_order_status(p_order_id uuid, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_order_status(p_order_id uuid, p_status text) TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_overview(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_overview() FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_overview() TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_queue(p_limit integer); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_queue(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_queue(p_limit integer) TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_set_service_active(p_service_code text, p_active boolean); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_set_service_active(p_service_code text, p_active boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_set_service_active(p_service_code text, p_active boolean) TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_withdrawal_complete(p_withdrawal_id uuid, p_provider_reference text, p_payout_nonce uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_withdrawal_complete(p_withdrawal_id uuid, p_provider_reference text, p_payout_nonce uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_withdrawal_complete(p_withdrawal_id uuid, p_provider_reference text, p_payout_nonce uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_withdrawal_fail(p_withdrawal_id uuid, p_reason text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_withdrawal_fail(p_withdrawal_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_withdrawal_fail(p_withdrawal_id uuid, p_reason text) TO nova_boost_api;


--
-- Name: FUNCTION nova_admin_withdrawal_lock(p_withdrawal_id uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_admin_withdrawal_lock(p_withdrawal_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_admin_withdrawal_lock(p_withdrawal_id uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_bloodstrike_allow_request(p_user uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bloodstrike_allow_request(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bloodstrike_allow_request(p_user uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_bloodstrike_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bloodstrike_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bloodstrike_record_check(p_user uuid, p_player_id text, p_status text, p_player_name text) TO nova_boost_api;


--
-- Name: FUNCTION nova_bs_complete(p_order uuid, p_ref text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bs_complete(p_order uuid, p_ref text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bs_complete(p_order uuid, p_ref text) TO nova_boost_backend;


--
-- Name: FUNCTION nova_bs_fail(p_order uuid, p_reason text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bs_fail(p_order uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bs_fail(p_order uuid, p_reason text) TO nova_boost_backend;


--
-- Name: FUNCTION nova_bs_hold(p_order uuid, p_reason text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bs_hold(p_order uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bs_hold(p_order uuid, p_reason text) TO nova_boost_backend;


--
-- Name: FUNCTION nova_bs_set_ref(p_order uuid, p_ref text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bs_set_ref(p_order uuid, p_ref text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bs_set_ref(p_order uuid, p_ref text) TO nova_boost_backend;


--
-- Name: FUNCTION nova_bs_work(p_limit integer); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_bs_work(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_bs_work(p_limit integer) TO nova_boost_backend;


--
-- Name: FUNCTION nova_my_gift_codes(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_gift_codes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_gift_codes() TO nova_boost_api;


--
-- Name: FUNCTION nova_my_notifications(p_limit integer); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_notifications(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_notifications(p_limit integer) TO nova_boost_api;


--
-- Name: FUNCTION nova_my_orders(p_limit integer, p_status text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_orders(p_limit integer, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_orders(p_limit integer, p_status text) TO nova_boost_api;


--
-- Name: FUNCTION nova_my_payment_requests(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_payment_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_payment_requests() TO nova_boost_api;


--
-- Name: FUNCTION nova_my_transactions(p_limit integer, p_type text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_transactions(p_limit integer, p_type text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_transactions(p_limit integer, p_type text) TO nova_boost_api;


--
-- Name: FUNCTION nova_my_wallet(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_wallet() FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_wallet() TO nova_boost_api;


--
-- Name: FUNCTION nova_my_withdrawals(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_my_withdrawals() FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_my_withdrawals() TO nova_boost_api;


--
-- Name: FUNCTION nova_notifications_mark_read(p_id uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_notifications_mark_read(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_notifications_mark_read(p_id uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_order_refund(p_order_id uuid, p_reason text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_order_refund(p_order_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_order_refund(p_order_id uuid, p_reason text) TO nova_boost_api;


--
-- Name: FUNCTION nova_payment_request_approve(p_actor uuid, p_payment_request_id uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_payment_request_approve(p_actor uuid, p_payment_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_payment_request_approve(p_actor uuid, p_payment_request_id uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_payment_request_create(p_user uuid, p_request_id uuid, p_amount numeric, p_method text, p_reference text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_payment_request_create(p_user uuid, p_request_id uuid, p_amount numeric, p_method text, p_reference text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_payment_request_create(p_user uuid, p_request_id uuid, p_amount numeric, p_method text, p_reference text) TO nova_boost_api;


--
-- Name: FUNCTION nova_payment_request_reject(p_payment_request_id uuid, p_reason text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_payment_request_reject(p_payment_request_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_payment_request_reject(p_payment_request_id uuid, p_reason text) TO nova_boost_api;


--
-- Name: FUNCTION nova_pin_change(p_user uuid, p_old_pin text, p_new_pin text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_pin_change(p_user uuid, p_old_pin text, p_new_pin text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_pin_change(p_user uuid, p_old_pin text, p_new_pin text) TO nova_boost_api;


--
-- Name: FUNCTION nova_pin_set(p_user uuid, p_pin text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_pin_set(p_user uuid, p_pin text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_pin_set(p_user uuid, p_pin text) TO nova_boost_api;


--
-- Name: FUNCTION nova_pin_status(p_user uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_pin_status(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_pin_status(p_user uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_pin_verify(p_user uuid, p_pin text, p_action text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_pin_verify(p_user uuid, p_pin text, p_action text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_pin_verify(p_user uuid, p_pin text, p_action text) TO nova_boost_api;


--
-- Name: FUNCTION nova_public_stats(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_public_stats() FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_public_stats() TO nova_boost_webhook;
GRANT ALL ON FUNCTION public.nova_public_stats() TO nova_boost_api;


--
-- Name: FUNCTION nova_referral_apply(p_user uuid, p_code text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_referral_apply(p_user uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_referral_apply(p_user uuid, p_code text) TO nova_boost_api;


--
-- Name: FUNCTION nova_referral_summary(p_user uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_referral_summary(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_referral_summary(p_user uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_service_packs(p_service_code text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_service_packs(p_service_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_service_packs(p_service_code text) TO nova_boost_api;


--
-- Name: FUNCTION nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text) TO nova_boost_backend;
GRANT ALL ON FUNCTION public.nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text) TO nova_boost_api;


--
-- Name: FUNCTION nova_submit_order_review(p_user uuid, p_order_id uuid, p_rating integer, p_comment text, p_show_name boolean); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_submit_order_review(p_user uuid, p_order_id uuid, p_rating integer, p_comment text, p_show_name boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_submit_order_review(p_user uuid, p_order_id uuid, p_rating integer, p_comment text, p_show_name boolean) TO nova_boost_api;


--
-- Name: FUNCTION nova_wallet_deposit_sms(p_user uuid, p_provider text, p_transcode text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_wallet_deposit_sms(p_user uuid, p_provider text, p_transcode text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_wallet_deposit_sms(p_user uuid, p_provider text, p_transcode text) TO nova_boost_api;


--
-- Name: FUNCTION nova_wallet_lookup(p_user uuid, p_code text); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_wallet_lookup(p_user uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_wallet_lookup(p_user uuid, p_code text) TO nova_boost_api;


--
-- Name: FUNCTION nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_wallet_transfer(p_user uuid, p_to_code text, p_amount numeric, p_request_id uuid, p_pin_authorization uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_wallet_transfer(p_user uuid, p_to_code text, p_amount numeric, p_request_id uuid, p_pin_authorization uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_wallet_transfer(p_user uuid, p_to_code text, p_amount numeric, p_request_id uuid, p_pin_authorization uuid) TO nova_boost_api;


--
-- Name: FUNCTION nova_withdrawal_request(p_user uuid, p_request_id uuid, p_amount numeric, p_destination text, p_network text, p_pin_authorization uuid); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.nova_withdrawal_request(p_user uuid, p_request_id uuid, p_amount numeric, p_destination text, p_network text, p_pin_authorization uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.nova_withdrawal_request(p_user uuid, p_request_id uuid, p_amount numeric, p_destination text, p_network text, p_pin_authorization uuid) TO nova_boost_api;


--
-- Name: FUNCTION wallet_assign_public_code(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.wallet_assign_public_code() FROM PUBLIC;


--
-- Name: FUNCTION wallet_tx_notify(); Type: ACL; Schema: public; Owner: nova_boost_owner
--

REVOKE ALL ON FUNCTION public.wallet_tx_notify() FROM PUBLIC;


--
-- Name: TABLE admin_users; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.admin_users TO nova_boost_app;


--
-- Name: TABLE audit_logs; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.audit_logs TO nova_boost_app;


--
-- Name: TABLE gift_codes; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.gift_codes TO nova_boost_app;


--
-- Name: TABLE order_reviews; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.order_reviews TO nova_boost_app;


--
-- Name: TABLE orders; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.orders TO nova_boost_app;


--
-- Name: TABLE payment_requests; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.payment_requests TO nova_boost_app;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.profiles TO nova_boost_app;


--
-- Name: TABLE referral_bonuses; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.referral_bonuses TO nova_boost_app;


--
-- Name: TABLE referral_codes; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.referral_codes TO nova_boost_app;


--
-- Name: TABLE referrals; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.referrals TO nova_boost_app;


--
-- Name: TABLE services; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.services TO nova_boost_app;


--
-- Name: TABLE user_notifications; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.user_notifications TO nova_boost_app;


--
-- Name: TABLE wallet_transactions; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.wallet_transactions TO nova_boost_app;


--
-- Name: TABLE wallets; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.wallets TO nova_boost_app;


--
-- Name: TABLE withdrawals; Type: ACL; Schema: public; Owner: nova_boost_owner
--

GRANT SELECT ON TABLE public.withdrawals TO nova_boost_app;






--
-- PostgreSQL database dump complete
--



COMMIT;
