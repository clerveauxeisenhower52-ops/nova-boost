-- 0031 Plasma One : achat d'USDT (BEP20, BNB Smart Chain) payé avec le solde HTG, envoi automatique, comme Cash Boost
-- (« Plasma One — Traitement Automatisé » : 155 HTG par USDT, adresse 0x du client, livraison instantanée).
--
-- Le prix est calculé ici, jamais par le navigateur : nombre d'USDT × taux de crypto_payout_config.
-- Chaque envoi est suivi dans crypto_payouts. Règle de sécurité : la transaction est signée puis ENREGISTRÉE
-- (nonce, hash, transaction brute) AVANT d'être envoyée. Ainsi :
--   - un envoi jamais enregistré n'a jamais pu partir (on peut recommencer ou rembourser sans risque) ;
--   - un envoi enregistré n'est jamais remboursé tant que la blockchain n'a pas prouvé qu'il ne passera pas
--     (transaction annulée, ou nonce déjà pris par une autre transaction du même wallet, par exemple Cash Boost).
-- Un déclencheur empêche aussi tout remboursement (même par un admin) d'une commande dont l'envoi est parti.
-- Un envoi « review » (3 essais refusés, rien n'est parti) peut être remboursé par l'admin.

CREATE TABLE IF NOT EXISTS public.crypto_payout_config (
  service_code text PRIMARY KEY,
  network text NOT NULL DEFAULT 'bsc' CHECK (network IN ('bsc')),
  rate_htg numeric(12,2) NOT NULL CHECK (rate_htg > 0),
  min_usdt numeric(12,2) NOT NULL CHECK (min_usdt > 0),
  max_usdt numeric(12,2) NOT NULL CHECK (max_usdt >= min_usdt),
  daily_max_usdt numeric(12,2) NOT NULL CHECK (daily_max_usdt > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crypto_payout_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crypto_payout_config FROM PUBLIC;
INSERT INTO public.crypto_payout_config(service_code, rate_htg, min_usdt, max_usdt, daily_max_usdt)
VALUES ('plasma_one', 155, 1, 200, 1000) ON CONFLICT (service_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.crypto_payouts (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id),
  user_id uuid NOT NULL,
  service_code text NOT NULL,
  network text NOT NULL DEFAULT 'bsc',
  to_address text NOT NULL CHECK (to_address ~ '^0x[0-9a-fA-F]{40}$'),
  amount_usdt numeric(18,6) NOT NULL CHECK (amount_usdt > 0),
  -- queued : à envoyer · claimed : pris par le Worker, rien n'est parti · signed : transaction enregistrée (peut-être partie)
  -- confirmed : reçue sur la blockchain · failed : remboursé, rien n'a été reçu · review : à vérifier par l'admin
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','claimed','signed','confirmed','failed','review')),
  nonce bigint,
  tx_hash text CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[0-9a-f]{64}$'),
  raw_tx text,
  attempts integer NOT NULL DEFAULT 0,
  retry_after timestamptz,
  last_error text,
  claimed_at timestamptz,
  signed_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'signed' OR (nonce IS NOT NULL AND tx_hash IS NOT NULL AND raw_tx IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS crypto_payouts_tx_hash_key ON public.crypto_payouts(tx_hash) WHERE tx_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS crypto_payouts_status_idx ON public.crypto_payouts(status, created_at);
ALTER TABLE public.crypto_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crypto_payouts FROM PUBLIC;

-- Garde-fou : une commande dont l'envoi USDT est parti (ou confirmé) ne peut pas être remboursée ni annulée.
CREATE OR REPLACE FUNCTION nova_private.crypto_payout_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('refunded','failed','cancelled')
     AND EXISTS (SELECT 1 FROM public.crypto_payouts p WHERE p.order_id = NEW.id AND p.status IN ('signed','confirmed')) THEN
    RAISE EXCEPTION 'crypto_payout_in_flight: les USDT de cette commande sont peut-être déjà partis, vérification blockchain obligatoire';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS orders_crypto_payout_guard ON public.orders;
CREATE TRIGGER orders_crypto_payout_guard BEFORE UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION nova_private.crypto_payout_guard();

-- Achat au montant : Plasma One passe par ici (USDT + adresse), les autres services gardent le comportement d'avant.
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase(p_user uuid, p_request_id uuid, p_service_code text, p_amount_usd numeric, p_target jsonb, p_pin_authorization uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_cfg public.crypto_payout_config%ROWTYPE; v_addr text; v_addr2 text; v_usdt numeric; v_amount numeric; v_res jsonb; v_order uuid;
BEGIN
  SELECT * INTO v_cfg FROM public.crypto_payout_config WHERE service_code = p_service_code;
  IF NOT FOUND THEN
    RETURN nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, p_amount_usd, p_target, p_pin_authorization, false);
  END IF;
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_target IS NULL OR jsonb_typeof(p_target) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  v_addr := btrim(COALESCE(p_target->>'address', ''));
  v_addr2 := btrim(COALESCE(p_target->>'address_confirm', ''));
  IF v_addr !~ '^0x[0-9a-fA-F]{40}$' OR lower(v_addr) = '0x0000000000000000000000000000000000000000' THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_address');
  END IF;
  IF lower(v_addr2) IS DISTINCT FROM lower(v_addr) THEN RETURN jsonb_build_object('ok', false, 'status', 'address_mismatch'); END IF;
  BEGIN v_usdt := (p_target->>'usdt')::numeric; EXCEPTION WHEN others THEN v_usdt := NULL; END;
  IF v_usdt IS NULL OR v_usdt <> round(v_usdt, 2) OR v_usdt < v_cfg.min_usdt OR v_usdt > v_cfg.max_usdt THEN
    RETURN jsonb_build_object('ok', false, 'status', 'amount_out_of_range');
  END IF;
  v_amount := round(v_usdt * v_cfg.rate_htg, 2);
  v_res := nova_private.wallet_purchase_core(p_user, p_request_id, p_service_code, v_amount,
    jsonb_build_object('address', v_addr, 'usdt', v_usdt), p_pin_authorization, true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('payout', jsonb_build_object('usdt', v_usdt, 'rate_htg', v_cfg.rate_htg, 'network', v_cfg.network)), updated_at = now()
      WHERE id = v_order AND user_id = p_user;
    INSERT INTO public.crypto_payouts(order_id, user_id, service_code, network, to_address, amount_usdt)
      VALUES (v_order, p_user, p_service_code, v_cfg.network, v_addr, v_usdt);
    v_res := v_res || jsonb_build_object('usdt', v_usdt, 'amount_htg', v_amount);
  END IF;
  RETURN v_res;
END $function$;

-- Taux et limites affichés sur la page de commande (lecture seule, compte connecté).
CREATE OR REPLACE FUNCTION public.nova_payout_config(p_service text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v public.crypto_payout_config%ROWTYPE;
BEGIN
  IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  SELECT * INTO v FROM public.crypto_payout_config WHERE service_code = p_service;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable'); END IF;
  RETURN jsonb_build_object('ok', true, 'network', v.network, 'rate_htg', v.rate_htg, 'min_usdt', v.min_usdt, 'max_usdt', v.max_usdt);
END $function$;

-- Suivi d'une commande Plasma One par son client (page « livraison en cours »).
CREATE OR REPLACE FUNCTION public.nova_my_payout(p_order uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_user uuid := public.current_auth_user_id(); r record;
BEGIN
  IF v_user IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  SELECT p.status AS payout_status, p.amount_usdt, p.to_address, CASE WHEN p.status = 'confirmed' THEN p.tx_hash END AS tx_hash, o.status AS order_status
    INTO r FROM public.crypto_payouts p JOIN public.orders o ON o.id = p.order_id WHERE p.order_id = p_order AND p.user_id = v_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'payout_status', r.payout_status, 'order_status', r.order_status, 'usdt', r.amount_usdt, 'address', r.to_address, 'tx_hash', r.tx_hash);
END $function$;

-- ---- Fonctions du Worker (rôle backend seulement) ----

-- Prend jusqu'à p_limit envois à faire et renvoie aussi les envois enregistrés à rapprocher avec la blockchain.
CREATE OR REPLACE FUNCTION public.nova_payout_work(p_limit integer DEFAULT 2) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_new jsonb := '[]'::jsonb; v_track jsonb; r record; v_used numeric; v_cfg public.crypto_payout_config%ROWTYPE; v_n integer := 0;
BEGIN
  -- Un envoi « claimed » depuis plus de 5 min n'a jamais été enregistré comme signé : rien n'est parti, on le remet en file.
  UPDATE public.orders o SET status = 'pending', updated_at = now(), metadata = o.metadata - 'fulfil'
    FROM public.crypto_payouts p WHERE p.order_id = o.id AND p.status = 'claimed' AND p.claimed_at < now() - interval '5 minutes' AND o.status = 'processing';
  UPDATE public.crypto_payouts SET status = 'queued', claimed_at = NULL, updated_at = now(), last_error = 'Reprise après interruption (aucun envoi)'
    WHERE status = 'claimed' AND claimed_at < now() - interval '5 minutes';

  FOR r IN
    SELECT p.order_id, p.to_address, p.amount_usdt, p.service_code, p.attempts
    FROM public.crypto_payouts p JOIN public.orders o ON o.id = p.order_id
    WHERE p.status = 'queued' AND o.status = 'pending' AND (p.retry_after IS NULL OR p.retry_after <= now())
      AND o.created_at > now() - interval '3 days'
    ORDER BY p.created_at LIMIT 20
    FOR UPDATE OF p, o SKIP LOCKED
  LOOP
    EXIT WHEN v_n >= greatest(1, least(coalesce(p_limit, 2), 5));
    SELECT * INTO v_cfg FROM public.crypto_payout_config WHERE service_code = r.service_code;
    SELECT COALESCE(sum(amount_usdt), 0) INTO v_used FROM public.crypto_payouts
      WHERE service_code = r.service_code AND status IN ('claimed','signed','confirmed') AND COALESCE(signed_at, claimed_at, created_at) > now() - interval '24 hours';
    IF v_cfg.service_code IS NULL OR v_used + r.amount_usdt > v_cfg.daily_max_usdt THEN
      UPDATE public.crypto_payouts SET retry_after = now() + interval '30 minutes', last_error = 'Plafond journalier atteint', updated_at = now() WHERE order_id = r.order_id;
      UPDATE public.orders SET updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', 'Plafond journalier d''envoi USDT atteint (' || COALESCE(v_cfg.daily_max_usdt::text, '?') || ' USDT / 24 h)', 'held_at', now()))
        WHERE id = r.order_id;
      CONTINUE;
    END IF;
    UPDATE public.crypto_payouts SET status = 'claimed', claimed_at = now(), updated_at = now() WHERE order_id = r.order_id;
    UPDATE public.orders SET status = 'processing', updated_at = now(), metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('locked_at', now()))
      WHERE id = r.order_id;
    v_new := v_new || jsonb_build_object('order_id', r.order_id, 'to_address', r.to_address, 'amount_usdt', r.amount_usdt::text, 'attempts', r.attempts);
    v_n := v_n + 1;
  END LOOP;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.order_id, 'nonce', t.nonce, 'tx_hash', t.tx_hash, 'raw_tx', t.raw_tx, 'signed_at', t.signed_at, 'attempts', t.attempts)), '[]'::jsonb)
    INTO v_track FROM (SELECT * FROM public.crypto_payouts WHERE status = 'signed' ORDER BY signed_at LIMIT 5) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $function$;

-- Enregistre la transaction signée. Le Worker n'envoie la transaction que si cette fonction renvoie ok = true.
CREATE OR REPLACE FUNCTION public.nova_payout_signed(p_order uuid, p_nonce bigint, p_hash text, p_raw text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_nonce IS NULL OR p_nonce < 0 OR p_hash !~ '^0x[0-9a-f]{64}$' OR p_raw !~ '^0x[0-9a-f]+$' OR length(p_raw) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  -- La commande doit être toujours en cours (pas remboursée entre-temps par un admin) : les deux lignes sont verrouillées.
  PERFORM 1 FROM public.orders o JOIN public.crypto_payouts p ON p.order_id = o.id
    WHERE o.id = p_order AND o.status = 'processing' AND p.status = 'claimed' FOR UPDATE OF o, p;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state'); END IF;
  UPDATE public.crypto_payouts SET status = 'signed', nonce = p_nonce, tx_hash = p_hash, raw_tx = p_raw, signed_at = now(), updated_at = now(), last_error = NULL
    WHERE order_id = p_order AND status = 'claimed';
  UPDATE public.orders SET provider_reference = p_hash, updated_at = now() WHERE id = p_order;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (NULL, 'payout.signed', 'order', p_order::text, jsonb_build_object('nonce', p_nonce, 'tx_hash', p_hash));
  RETURN jsonb_build_object('ok', true);
END $function$;

-- La blockchain a confirmé la transaction : commande livrée et notification au client.
CREATE OR REPLACE FUNCTION public.nova_payout_confirmed(p_order uuid, p_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v public.crypto_payouts%ROWTYPE;
BEGIN
  UPDATE public.crypto_payouts SET status = 'confirmed', confirmed_at = now(), updated_at = now()
    WHERE order_id = p_order AND status = 'signed' AND tx_hash = p_hash RETURNING * INTO v;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state'); END IF;
  UPDATE public.orders SET status = 'completed', provider_reference = p_hash, updated_at = now(), metadata = metadata - 'fulfil'
    WHERE id = p_order AND status IN ('pending','processing');
  INSERT INTO public.user_notifications(user_id, kind, title, body)
    VALUES (v.user_id, 'order_completed', 'USDT envoyés', trim(to_char(v.amount_usdt, 'FM999999990.00')) || ' USDT envoyés à ton adresse ' || left(v.to_address, 6) || '…' || right(v.to_address, 4) || ' (BNB Smart Chain).');
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (NULL, 'payout.confirmed', 'order', p_order::text, jsonb_build_object('tx_hash', p_hash, 'usdt', v.amount_usdt));
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Le nonce de la transaction a été pris par une autre transaction du wallet (Cash Boost, par exemple) et la nôtre
-- n'existe pas sur la blockchain : elle ne passera jamais. On recommence avec un nouveau nonce (3 essais au plus).
CREATE OR REPLACE FUNCTION public.nova_payout_dropped(p_order uuid, p_hash text, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v public.crypto_payouts%ROWTYPE; v_review boolean;
BEGIN
  SELECT * INTO v FROM public.crypto_payouts WHERE order_id = p_order AND status = 'signed' AND tx_hash = p_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state'); END IF;
  v_review := v.attempts + 1 >= 3;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (NULL, 'payout.dropped', 'order', p_order::text, jsonb_build_object('nonce', v.nonce, 'tx_hash', v.tx_hash, 'reason', left(COALESCE(p_reason, ''), 200)));
  UPDATE public.crypto_payouts SET status = CASE WHEN v_review THEN 'review' ELSE 'queued' END, nonce = NULL, tx_hash = NULL, raw_tx = NULL, signed_at = NULL, claimed_at = NULL,
    attempts = attempts + 1, retry_after = now() + interval '1 minute', last_error = left(COALESCE(p_reason, ''), 300), updated_at = now()
    WHERE order_id = p_order;
  UPDATE public.orders SET status = 'pending', provider_reference = NULL, updated_at = now(),
    metadata = (metadata - 'fulfil') || CASE WHEN v_review THEN jsonb_build_object('fulfil', jsonb_build_object('reason', 'Envoi USDT : 3 essais sans succès (' || left(COALESCE(p_reason, ''), 120) || '). Aucun USDT n''est parti : rembourse ou relance.', 'held_at', now())) ELSE '{}'::jsonb END
    WHERE id = p_order;
  RETURN jsonb_build_object('ok', true, 'status', CASE WHEN v_review THEN 'review' ELSE 'queued' END);
END $function$;

-- Problème avant toute signature (solde USDT ou BNB insuffisant, réseau indisponible) : on réessaie plus tard.
CREATE OR REPLACE FUNCTION public.nova_payout_hold(p_order uuid, p_reason text, p_minutes integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.crypto_payouts SET status = 'queued', claimed_at = NULL, retry_after = now() + make_interval(mins => greatest(1, least(coalesce(p_minutes, 10), 240))),
    last_error = left(COALESCE(p_reason, ''), 300), updated_at = now()
    WHERE order_id = p_order AND status = 'claimed';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state'); END IF;
  UPDATE public.orders SET status = 'pending', updated_at = now(),
    metadata = (metadata - 'fulfil') || jsonb_build_object('fulfil', jsonb_build_object('reason', 'Envoi USDT en attente : ' || left(COALESCE(p_reason, ''), 200), 'held_at', now()))
    WHERE id = p_order AND status = 'processing';
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Échec certain (adresse refusée avant signature, ou transaction annulée par la blockchain) : remboursement.
-- p_hash est requis pour une transaction signée : il doit correspondre à celle que la blockchain a annulée.
CREATE OR REPLACE FUNCTION public.nova_payout_fail(p_order uuid, p_reason text, p_reverted_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v public.crypto_payouts%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.crypto_payouts WHERE order_id = p_order FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  IF NOT (v.status IN ('queued','claimed') OR (v.status = 'signed' AND p_reverted_hash IS NOT NULL AND v.tx_hash = p_reverted_hash)) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_state', 'current', v.status);
  END IF;
  UPDATE public.crypto_payouts SET status = 'failed', last_error = left(COALESCE(p_reason, ''), 300), updated_at = now() WHERE order_id = p_order;
  RETURN public.nova_ff_fail(p_order, 'Envoi USDT impossible : ' || COALESCE(p_reason, ''));
END $function$;

REVOKE ALL ON FUNCTION public.nova_payout_config(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_my_payout(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_payout_work(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_payout_signed(uuid, bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_payout_confirmed(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_payout_dropped(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_payout_hold(uuid, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_payout_fail(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION nova_private.crypto_payout_guard() FROM PUBLIC;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_api') THEN
    GRANT EXECUTE ON FUNCTION public.nova_payout_config(text) TO nova_boost_api;
    GRANT EXECUTE ON FUNCTION public.nova_my_payout(uuid) TO nova_boost_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_backend') THEN
    GRANT EXECUTE ON FUNCTION public.nova_payout_work(integer) TO nova_boost_backend;
    GRANT EXECUTE ON FUNCTION public.nova_payout_signed(uuid, bigint, text, text) TO nova_boost_backend;
    GRANT EXECUTE ON FUNCTION public.nova_payout_confirmed(uuid, text) TO nova_boost_backend;
    GRANT EXECUTE ON FUNCTION public.nova_payout_dropped(uuid, text, text) TO nova_boost_backend;
    GRANT EXECUTE ON FUNCTION public.nova_payout_hold(uuid, text, integer) TO nova_boost_backend;
    GRANT EXECUTE ON FUNCTION public.nova_payout_fail(uuid, text, text) TO nova_boost_backend;
  END IF;
END $g$;
