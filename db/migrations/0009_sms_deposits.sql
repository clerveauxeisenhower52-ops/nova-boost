-- 0009 : dépôts MonCash / NatCash par code de transaction (équivalent de wallet_deposit de Cash Boost).
-- Staging uniquement (branche Neon nova-auth-rls-test). Rejouable. Appliquée et testée sur la branche de staging (21 nov. 2026).
-- Montants en HTG : comme pour les achats (price_htg), la colonne wallets.balance_usd contient des HTG.
-- Les SMS arrivent par nova_sms_ingest (rôle backend, appelé par le Worker), jamais depuis le navigateur.
-- Note plpgsql : un CASE ... THEN dans une condition IF doit être entre parenthèses, sinon le THEN coupe la condition.

CREATE TABLE IF NOT EXISTS public.sms_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('MonCash','NatCash')),
  transcode text NOT NULL,
  amount_htg numeric NOT NULL CHECK (amount_htg > 0 AND amount_htg <= 500000),
  raw_sms text,
  sender_number text,
  received_at timestamptz NOT NULL DEFAULT now(),
  claimed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, transcode),
  CHECK (transcode ~ '^[0-9]+$' AND length(transcode) = CASE provider WHEN 'NatCash' THEN 14 ELSE 12 END)
);

CREATE TABLE IF NOT EXISTS public.wallet_deposit_attempts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  ok boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_deposit_attempts_idx ON public.wallet_deposit_attempts (user_id, created_at DESC);

ALTER TABLE public.sms_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_deposit_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_receipts, public.wallet_deposit_attempts FROM PUBLIC;
-- Aucune politique : tables atteignables uniquement par les fonctions SECURITY DEFINER ci-dessous.

-- Réception d'un SMS de paiement (Worker, rôle nova_boost_backend). Un même code ne peut être enregistré qu'une fois.
CREATE OR REPLACE FUNCTION public.nova_sms_ingest(p_provider text, p_transcode text, p_amount numeric, p_raw text, p_sender text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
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
END $f$;

-- Dépôt par le client : il colle le code du SMS. Idempotent (une ligne SMS = un seul crédit), verrouillé, limité à 20 échecs / 15 min.
CREATE OR REPLACE FUNCTION public.nova_wallet_deposit_sms(p_user uuid, p_provider text, p_transcode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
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
END $f$;

REVOKE ALL ON FUNCTION public.nova_sms_ingest(text, text, numeric, text, text), public.nova_wallet_deposit_sms(uuid, text, text) FROM PUBLIC;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_backend') THEN
    GRANT EXECUTE ON FUNCTION public.nova_sms_ingest(text, text, numeric, text, text) TO nova_boost_backend;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_api') THEN
    GRANT EXECUTE ON FUNCTION public.nova_wallet_deposit_sms(uuid, text, text) TO nova_boost_api;
  END IF;
END $g$;
