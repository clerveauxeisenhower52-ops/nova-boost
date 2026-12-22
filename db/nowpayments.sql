-- NOWPayments : appliqué sur staging le 2026-12-21. Pas encore en production.
BEGIN;
ALTER TABLE public.crypto_payouts ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'wallet' CHECK (provider IN ('wallet','nowpayments')), ADD COLUMN IF NOT EXISTS np_batch_id text, ADD COLUMN IF NOT EXISTS np_withdrawal_id text, ADD COLUMN IF NOT EXISTS np_verified_at timestamptz;
ALTER TABLE public.crypto_payouts DROP CONSTRAINT IF EXISTS crypto_payouts_status_check;
ALTER TABLE public.crypto_payouts ADD CONSTRAINT crypto_payouts_status_check CHECK (status IN ('queued','claimed','signed','confirmed','failed','review','sending','sent'));
CREATE TABLE IF NOT EXISTS public.nowpayments_config (service_code text PRIMARY KEY, enabled boolean NOT NULL DEFAULT false, networks text[] NOT NULL DEFAULT '{bsc}', max_per_payout numeric NOT NULL DEFAULT 100, daily_max numeric NOT NULL DEFAULT 300);
INSERT INTO public.nowpayments_config(service_code) VALUES ('plasma_one') ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.nova_np_route() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM public.nowpayments_config c WHERE c.service_code = NEW.service_code AND c.enabled AND NEW.network = ANY(c.networks)) THEN NEW.provider := 'nowpayments'; END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS nova_np_route ON public.crypto_payouts;
CREATE TRIGGER nova_np_route BEFORE INSERT ON public.crypto_payouts FOR EACH ROW EXECUTE FUNCTION public.nova_np_route();

-- L'ancien envoi (wallet) ignore les commandes NOWPayments.
DO $m$ DECLARE d text := pg_get_functiondef('public.nova_payout_work(integer)'::regprocedure); n text;
BEGIN
  IF position('p.provider = ''wallet''' in d) > 0 THEN RETURN; END IF;
  n := replace(d, 'WHERE p.status = ''queued'' AND', 'WHERE p.provider = ''wallet'' AND p.status = ''queued'' AND');
  IF n = d THEN RAISE EXCEPTION 'nova_payout_work: filtre introuvable'; END IF;
  EXECUTE n;
END $m$;

CREATE OR REPLACE FUNCTION public.nova_np_work() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
DECLARE r record; c public.nowpayments_config%ROWTYPE; used numeric; v_new jsonb := NULL; v_track jsonb;
BEGIN
  SELECT p.* INTO r FROM public.crypto_payouts p JOIN public.orders o ON o.id = p.order_id WHERE p.provider = 'nowpayments' AND p.status = 'queued' AND o.status = 'pending' AND (p.retry_after IS NULL OR p.retry_after <= now()) AND o.created_at > now() - interval '3 days' ORDER BY p.created_at LIMIT 1 FOR UPDATE OF p, o SKIP LOCKED;
  IF FOUND THEN
    SELECT * INTO c FROM public.nowpayments_config WHERE service_code = r.service_code FOR UPDATE;
    SELECT COALESCE(sum(amount_usdt),0) INTO used FROM public.crypto_payouts WHERE provider = 'nowpayments' AND service_code = r.service_code AND status IN ('claimed','sending','sent','confirmed','review') AND COALESCE(claimed_at, created_at) > now() - interval '24 hours';
    IF c.enabled IS NOT TRUE OR r.amount_usdt > c.max_per_payout OR used + r.amount_usdt > c.daily_max THEN
      UPDATE public.crypto_payouts SET retry_after = now() + interval '30 minutes', last_error = 'NOWPayments : désactivé ou plafond atteint', updated_at = now() WHERE order_id = r.order_id;
    ELSE
      UPDATE public.crypto_payouts SET status = 'claimed', claimed_at = now(), updated_at = now() WHERE order_id = r.order_id;
      UPDATE public.orders SET status = 'processing', updated_at = now() WHERE id = r.order_id;
      v_new := jsonb_build_object('order_id', r.order_id, 'to_address', r.to_address, 'amount_usdt', r.amount_usdt::text, 'network', r.network);
    END IF;
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) INTO v_track FROM (SELECT order_id, np_batch_id, np_withdrawal_id, np_verified_at FROM public.crypto_payouts WHERE provider = 'nowpayments' AND status = 'sent' ORDER BY updated_at LIMIT 3) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $f$;

CREATE OR REPLACE FUNCTION public.nova_np_step(p_order uuid, p_step text, p_batch text DEFAULT NULL, p_withdrawal text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
DECLARE v public.crypto_payouts%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.orders WHERE id = p_order FOR UPDATE;
  SELECT * INTO v FROM public.crypto_payouts WHERE order_id = p_order AND provider = 'nowpayments' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  IF p_step = 'sending' AND v.status = 'claimed' AND EXISTS (SELECT 1 FROM public.orders WHERE id = p_order AND status = 'processing') THEN
    UPDATE public.crypto_payouts SET status = 'sending', updated_at = now() WHERE order_id = p_order;
  ELSIF p_step = 'sent' AND v.status = 'sending' THEN
    UPDATE public.crypto_payouts SET status = 'sent', np_batch_id = p_batch, np_withdrawal_id = p_withdrawal, updated_at = now() WHERE order_id = p_order;
  ELSIF p_step = 'verified' AND v.status = 'sent' THEN
    UPDATE public.crypto_payouts SET np_verified_at = now(), updated_at = now() WHERE order_id = p_order;
  ELSIF p_step = 'requeue' AND v.status IN ('claimed','sending') THEN
    UPDATE public.crypto_payouts SET status = 'queued', claimed_at = NULL, retry_after = now() + interval '10 minutes', last_error = left(p_note,300), updated_at = now() WHERE order_id = p_order;
    UPDATE public.orders SET status = 'pending', updated_at = now() WHERE id = p_order AND status = 'processing';
  ELSIF p_step = 'review' AND v.status IN ('sending','sent') THEN
    UPDATE public.crypto_payouts SET status = 'review', last_error = left(p_note,300), updated_at = now() WHERE order_id = p_order;
    UPDATE public.orders SET updated_at = now(), metadata = metadata || jsonb_build_object('fulfil', jsonb_build_object('reason', 'NOWPayments à vérifier avant tout remboursement : ' || left(COALESCE(p_note,''),150), 'held_at', now())) WHERE id = p_order;
  ELSIF p_step = 'confirmed' AND v.status = 'sent' THEN
    UPDATE public.crypto_payouts SET status = 'confirmed', confirmed_at = now(), tx_hash = CASE WHEN p_note ~ '^0x[0-9a-f]{64}$' THEN p_note END, updated_at = now() WHERE order_id = p_order;
    UPDATE public.orders SET status = 'completed', provider_reference = COALESCE(p_note, v.np_withdrawal_id), updated_at = now(), metadata = metadata - 'fulfil' WHERE id = p_order AND status IN ('pending','processing');
    INSERT INTO public.user_notifications(user_id, kind, title, body) VALUES (v.user_id, 'order_completed', 'USDT envoyés', trim(to_char(v.amount_usdt,'FM999999990.00')) || ' USDT envoyés à ton adresse (' || CASE v.network WHEN 'polygon' THEN 'Polygon' ELSE 'BNB Smart Chain' END || ').');
  ELSIF p_step = 'failed' AND v.status = 'sent' THEN
    UPDATE public.crypto_payouts SET status = 'failed', last_error = left(p_note,300), updated_at = now() WHERE order_id = p_order;
    RETURN public.nova_ff_fail(p_order, 'Envoi USDT impossible : ' || COALESCE(p_note,''));
  ELSE
    RETURN jsonb_build_object('ok', false, 'status', v.status);
  END IF;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'nowpayments.' || p_step, 'order', p_order::text, jsonb_build_object('batch', p_batch, 'note', left(p_note,200)));
  RETURN jsonb_build_object('ok', true);
END $f$;

REVOKE ALL ON FUNCTION public.nova_np_work(), public.nova_np_step(uuid,text,text,text,text), public.nova_np_route() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_np_work(), public.nova_np_step(uuid,text,text,text,text) TO nova_boost_backend;
COMMIT;
