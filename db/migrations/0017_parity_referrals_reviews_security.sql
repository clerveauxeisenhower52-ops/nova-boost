-- Nova Boost 0017 : parité Cash Boost (parrainage, avis, statistiques publiques, remboursement automatique)
-- et durcissement de sécurité issu de l'audit du 2026-11-21.
-- Base cible : Neon (branche de staging nova-auth-rls-test, base nova_boost). Aucune donnée Cash Boost copiée.
-- Rejouable : toutes les créations sont idempotentes.

BEGIN;

-- ===================================================================================
-- A. SÉCURITÉ
-- ===================================================================================

-- A1. nova_wallet_purchase acceptait un contournement par variable de session (nova.pack_purchase) :
--     un appelant qui pose lui-même ce paramètre pouvait acheter un service à packs au prix de son choix.
--     Le cœur de l'achat passe dans nova_private (aucun droit EXECUTE externe) avec un vrai paramètre.
CREATE SCHEMA IF NOT EXISTS nova_private;
REVOKE ALL ON SCHEMA nova_private FROM PUBLIC;

CREATE OR REPLACE FUNCTION nova_private.wallet_purchase_core(
  p_user uuid, p_request_id uuid, p_service_code text, p_amount numeric,
  p_target jsonb, p_pin_authorization uuid, p_from_pack boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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
REVOKE ALL ON FUNCTION nova_private.wallet_purchase_core(uuid, uuid, text, numeric, jsonb, uuid, boolean) FROM PUBLIC;

-- Achat à montant libre (services sans pack) : n'accepte jamais le mode pack.
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, p_amount_usd, p_target, p_pin_authorization, false)
$$;

-- Achat d'un pack : le prix vient toujours de service_packs.
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $_$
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

REVOKE ALL ON FUNCTION public.nova_wallet_purchase(uuid, uuid, text, numeric, jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_wallet_purchase(uuid, uuid, text, numeric, jsonb, uuid) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_wallet_purchase_pack(uuid, uuid, text, text, jsonb, uuid) TO nova_boost_api;

-- A2. Moindre privilège : le rôle du webhook (aussi utilisé par la route publique du catalogue)
--     n'a besoin d'aucune lecture directe de tables. Les SELECT hérités sont retirés
--     (le RLS les bloquait déjà, mais les SMS bruts et Gift Codes ne doivent même pas être lisibles en théorie).
REVOKE SELECT ON public.bloodstrike_pack_costs, public.bloodstrike_player_checks, public.bloodstrike_validate_log,
  public.gift_codes, public.service_packs, public.sms_receipts, public.user_notifications, public.wallet_deposit_attempts
  FROM nova_boost_webhook;

-- ===================================================================================
-- B. REMBOURSEMENT AUTOMATIQUE (équivalent de orders_auto_refund de Cash Boost)
-- ===================================================================================
-- Cœur unique du remboursement : idempotent (order_refund_claims unique par commande + clé d'opération).
CREATE OR REPLACE FUNCTION nova_private.refund_order_core(p_order uuid, p_actor uuid, p_reason text, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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
REVOKE ALL ON FUNCTION nova_private.refund_order_core(uuid, uuid, text, text) FROM PUBLIC;

-- Remboursement manuel (finance / propriétaire) : même cœur.
CREATE OR REPLACE FUNCTION public.nova_order_refund(p_order_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','finance']);
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  IF p_order_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  RETURN nova_private.refund_order_core(p_order_id, v_actor, p_reason, 'order.refunded');
END $$;

-- Changement de statut par l'admin : une commande payée qui passe en « échouée » ou « annulée »
-- est remboursée automatiquement dans la même transaction (comme Cash Boost).
CREATE OR REPLACE FUNCTION public.nova_admin_order_status(p_order_id uuid, p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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

-- ===================================================================================
-- C. PARRAINAGE (équivalent de referral_* de Cash Boost)
-- ===================================================================================
CREATE TABLE IF NOT EXISTS public.referral_codes (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^NOVA[A-HJ-NP-Z2-9]{6}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.referrals (
  referred_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (referred_id <> referrer_id)
);
CREATE INDEX IF NOT EXISTS referrals_referrer_idx ON public.referrals(referrer_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.referral_bonuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referred_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source_tx uuid NOT NULL UNIQUE,
  deposit_htg numeric(18,2) NOT NULL CHECK (deposit_htg > 0),
  bonus_htg numeric(18,2) NOT NULL CHECK (bonus_htg > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referral_bonuses_referrer_idx ON public.referral_bonuses(referrer_id);
ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_bonuses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS referral_codes_self ON public.referral_codes;
CREATE POLICY referral_codes_self ON public.referral_codes FOR SELECT TO nova_boost_app USING (user_id = public.current_auth_user_id() OR public.is_active_admin());
DROP POLICY IF EXISTS referrals_self ON public.referrals;
CREATE POLICY referrals_self ON public.referrals FOR SELECT TO nova_boost_app USING (referrer_id = public.current_auth_user_id() OR referred_id = public.current_auth_user_id() OR public.is_active_admin());
DROP POLICY IF EXISTS referral_bonuses_self ON public.referral_bonuses;
CREATE POLICY referral_bonuses_self ON public.referral_bonuses FOR SELECT TO nova_boost_app USING (referrer_id = public.current_auth_user_id() OR public.is_active_admin());
GRANT SELECT ON public.referral_codes, public.referrals, public.referral_bonuses TO nova_boost_app;

-- Clé d'opération dédiée au bonus (idempotence par transaction source).
ALTER TABLE public.wallet_operation_keys DROP CONSTRAINT IF EXISTS wallet_operation_keys_operation_type_check;
ALTER TABLE public.wallet_operation_keys ADD CONSTRAINT wallet_operation_keys_operation_type_check
  CHECK (operation_type = ANY (ARRAY['purchase','credit','debit','refund','transfer','withdraw','withdraw_release','referral_bonus']));

CREATE OR REPLACE FUNCTION nova_private.referral_code_for(p_user uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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
REVOKE ALL ON FUNCTION nova_private.referral_code_for(uuid) FROM PUBLIC;

-- Nom affiché masqué (prénom + initiale), jamais l'e-mail.
CREATE OR REPLACE FUNCTION nova_private.masked_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE
    WHEN nullif(btrim(coalesce(p_name, '')), '') IS NULL THEN 'Client Nova'
    WHEN position(' ' in btrim(p_name)) > 0 THEN split_part(btrim(p_name), ' ', 1) || ' ' || upper(left(btrim(substr(btrim(p_name), position(' ' in btrim(p_name)) + 1)), 1)) || '.'
    ELSE left(btrim(p_name), 24) END
$$;

CREATE OR REPLACE FUNCTION public.nova_referral_summary(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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

CREATE OR REPLACE FUNCTION public.nova_referral_apply(p_user uuid, p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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
END $$;

-- Bonus de 0,5 % au parrain sur chaque dépôt crédité du filleul. Écrit dans le grand livre
-- (type 'adjustment', donc jamais re-déclenché), idempotent par transaction source, et ne bloque
-- jamais le dépôt : en cas de problème, seul le bonus est annulé (sous-transaction).
CREATE OR REPLACE FUNCTION nova_private.referral_pay_bonus()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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
REVOKE ALL ON FUNCTION nova_private.referral_pay_bonus() FROM PUBLIC;
DROP TRIGGER IF EXISTS referral_pay_bonus_trg ON public.wallet_transactions;
CREATE TRIGGER referral_pay_bonus_trg AFTER INSERT ON public.wallet_transactions
  FOR EACH ROW WHEN (NEW.type = 'credit') EXECUTE FUNCTION nova_private.referral_pay_bonus();

-- Notification lisible pour le bonus.
CREATE OR REPLACE FUNCTION public.wallet_tx_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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

-- ===================================================================================
-- D. AVIS CLIENTS ET STATISTIQUES PUBLIQUES (submit_order_review, public_trust_stats, delivered_count)
-- ===================================================================================
CREATE TABLE IF NOT EXISTS public.order_reviews (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 300),
  show_name boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_reviews_published_idx ON public.order_reviews(created_at DESC) WHERE is_published;
ALTER TABLE public.order_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS order_reviews_self ON public.order_reviews;
CREATE POLICY order_reviews_self ON public.order_reviews FOR SELECT TO nova_boost_app USING (user_id = public.current_auth_user_id() OR public.is_active_admin());
GRANT SELECT ON public.order_reviews TO nova_boost_app;

CREATE OR REPLACE FUNCTION public.nova_submit_order_review(p_user uuid, p_order_id uuid, p_rating integer, p_comment text, p_show_name boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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

-- Statistiques publiques (page d'accueil) : uniquement des agrégats et des avis publiés, noms masqués.
CREATE OR REPLACE FUNCTION public.nova_public_stats()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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

-- Liste des commandes enrichie : libellé du pack, cible masquée, avis déjà laissé.
CREATE OR REPLACE FUNCTION public.nova_my_orders(p_limit integer DEFAULT 50, p_status text DEFAULT NULL::text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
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

-- ===================================================================================
-- E. DROITS DES NOUVELLES FONCTIONS
-- ===================================================================================
REVOKE ALL ON FUNCTION public.nova_referral_summary(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_referral_apply(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_submit_order_review(uuid, uuid, integer, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_public_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_order_refund(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_admin_order_status(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_my_orders(integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_referral_summary(uuid), public.nova_referral_apply(uuid, text),
  public.nova_submit_order_review(uuid, uuid, integer, text, boolean), public.nova_order_refund(uuid, text),
  public.nova_admin_order_status(uuid, text), public.nova_my_orders(integer, text) TO nova_boost_api;
-- Route publique sans compte : seul le rôle du webhook/catalogue l'exécute.
GRANT EXECUTE ON FUNCTION public.nova_public_stats() TO nova_boost_webhook, nova_boost_api;

COMMIT;
