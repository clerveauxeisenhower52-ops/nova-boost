-- 0037 Recharge automatique du compte FazerCards (port de la fonction Supabase fazercards-refill de Cash Boost).
-- Même compte FazerCards que Cash Boost. Chaque passage : coût des commandes FazerCards en attente de Nova Boost
-- (services dont la livraison automatique est ouverte) comparé au solde FazerCards ; s'il manque de l'argent,
-- une recharge « Direct Payment » BEP20 est créée chez FazerCards et payée en USDT depuis le wallet de recharge.
-- Garde-fous de Cash Boost : 90 $ par recharge, 200 $ par 24 h, une seule recharge active à la fois (index unique),
-- pause de 15 min après un échec, et blocage de toute nouvelle recharge tant qu'un échec survenu APRÈS l'envoi
-- des USDT n'a pas été vérifié à la main (nova_refill_review).
-- En plus de Cash Boost : la transaction est signée puis ENREGISTRÉE (nonce, hash, transaction brute) avant d'être
-- envoyée, comme pour Plasma One (le wallet peut être partagé avec d'autres envois).

CREATE TABLE IF NOT EXISTS public.fazercards_refills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'creating' CHECK (status IN ('creating','created','sending','sent','completed','failed','expired')),
  amount_usd numeric(12,2) NOT NULL CHECK (amount_usd > 0),
  orders_count integer NOT NULL DEFAULT 0,
  payment_id text,
  address text CHECK (address IS NULL OR address ~ '^0x[0-9a-fA-F]{40}$'),
  send_amount text CHECK (send_amount IS NULL OR send_amount ~ '^[0-9]{1,6}(\.[0-9]{1,18})?$'),
  expires_at timestamptz,
  nonce bigint,
  tx_hash text CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[0-9a-f]{64}$'),
  raw_tx text,
  error text,
  alerted_at timestamptz,
  reviewed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'sent' OR (tx_hash IS NOT NULL AND nonce IS NOT NULL AND raw_tx IS NOT NULL))
);
-- Une seule recharge active à la fois.
CREATE UNIQUE INDEX IF NOT EXISTS fazercards_refills_one_active ON public.fazercards_refills ((true)) WHERE status IN ('creating','created','sending','sent');
CREATE INDEX IF NOT EXISTS fazercards_refills_created_idx ON public.fazercards_refills (created_at DESC);
ALTER TABLE public.fazercards_refills ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fazercards_refills FROM PUBLIC;

-- Anti-spam des alertes (une par cause et par heure) et dernier passage (diagnostic).
CREATE TABLE IF NOT EXISTS public.fazercards_refill_state (
  key text PRIMARY KEY,
  value jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.fazercards_refill_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fazercards_refill_state FROM PUBLIC;

-- État pour un passage : recharge active, échec non vérifié, pause, dépenses 24 h, besoin des commandes en attente.
-- p_services : services dont la livraison automatique est ouverte (les autres sont livrés à la main).
CREATE OR REPLACE FUNCTION public.nova_refill_state(p_services text[]) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_active jsonb; v_stuck jsonb; v_fail timestamptz; v_spent numeric; v_needed numeric; v_count integer; v_missing integer;
BEGIN
  SELECT to_jsonb(r) INTO v_active FROM public.fazercards_refills r
    WHERE r.status IN ('creating','created','sending','sent') ORDER BY r.created_at LIMIT 1;
  SELECT jsonb_build_object('id', r.id, 'tx_hash', r.tx_hash) INTO v_stuck FROM public.fazercards_refills r
    WHERE r.status = 'failed' AND r.tx_hash IS NOT NULL AND r.reviewed_at IS NULL ORDER BY r.updated_at DESC LIMIT 1;
  SELECT max(updated_at) INTO v_fail FROM public.fazercards_refills WHERE status IN ('failed','expired');
  SELECT COALESCE(sum(amount_usd), 0) INTO v_spent FROM public.fazercards_refills
    WHERE created_at > now() - interval '24 hours' AND status IN ('creating','created','sending','sent','completed');
  WITH pend AS (
    SELECT s.code, o.metadata #>> '{pack,code}' AS pack FROM public.orders o JOIN public.services s ON s.id = o.service_id
    WHERE s.code = ANY (COALESCE(p_services, ARRAY[]::text[])) AND o.status IN ('pending','processing') AND o.provider_reference IS NULL
      AND o.created_at > now() - interval '3 days'
  ), cost AS (
    SELECT p.code, p.pack, COALESCE(ff.cost_usd, pu.cost_usd, bs.cost_usd, po.cost_usd, gc.cost_usd) AS usd
    FROM pend p
    LEFT JOIN public.freefire_pack_costs ff ON p.code = 'free_fire' AND ff.pack_code = p.pack
    LEFT JOIN public.pubg_pack_costs pu ON p.code = 'pubg_mobile' AND pu.pack_code = p.pack
    LEFT JOIN public.bloodstrike_pack_costs bs ON p.code = 'blood_strike' AND bs.pack_code = p.pack
    LEFT JOIN public.poppo_pack_costs po ON p.code = 'poppo_live' AND po.pack_code = p.pack
    LEFT JOIN public.gift_pack_costs gc ON gc.service_code = p.code AND gc.pack_code = p.pack
  )
  SELECT COALESCE(sum(usd), 0), count(*), count(*) FILTER (WHERE usd IS NULL) INTO v_needed, v_count, v_missing FROM cost;
  RETURN jsonb_build_object('active', v_active, 'stuck', v_stuck, 'last_fail_at', v_fail, 'spent_24h', v_spent,
    'needed_usd', v_needed, 'orders', v_count, 'orders_without_cost', v_missing);
END $function$;

-- Création (verrou : l'index unique refuse une deuxième recharge active ; renvoie ok = false dans ce cas).
CREATE OR REPLACE FUNCTION public.nova_refill_create(p_amount numeric, p_orders integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_id uuid;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_amount'); END IF;
  BEGIN
    INSERT INTO public.fazercards_refills(amount_usd, orders_count) VALUES (round(p_amount, 2), greatest(0, COALESCE(p_orders, 0))) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok', false, 'status', 'already_active'); END;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

-- Demande FazerCards acceptée et contrôlée : creating → created.
CREATE OR REPLACE FUNCTION public.nova_refill_created(p_id uuid, p_payment text, p_address text, p_send text, p_expires timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.fazercards_refills SET status = 'created', payment_id = left(p_payment, 120), address = p_address, send_amount = p_send,
    expires_at = p_expires, updated_at = now() WHERE id = p_id AND status = 'creating';
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

-- Verrou avant signature : created → sending (une seule exécution peut le prendre).
CREATE OR REPLACE FUNCTION public.nova_refill_claim(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.fazercards_refills SET status = 'sending', updated_at = now() WHERE id = p_id AND status = 'created' AND (expires_at IS NULL OR expires_at > now());
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

-- Problème avant toute signature (solde, réseau) : sending → created, on réessaiera.
CREATE OR REPLACE FUNCTION public.nova_refill_unclaim(p_id uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.fazercards_refills SET status = 'created', error = left(COALESCE(p_reason, ''), 500), updated_at = now() WHERE id = p_id AND status = 'sending' AND tx_hash IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

-- Transaction signée, enregistrée AVANT l'envoi : sending → sent. Sans ok = true, le Worker n'envoie rien.
CREATE OR REPLACE FUNCTION public.nova_refill_signed(p_id uuid, p_nonce bigint, p_hash text, p_raw text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_nonce IS NULL OR p_nonce < 0 OR p_hash !~ '^0x[0-9a-f]{64}$' OR p_raw !~ '^0x[0-9a-f]+$' OR length(p_raw) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  UPDATE public.fazercards_refills SET status = 'sent', nonce = p_nonce, tx_hash = p_hash, raw_tx = p_raw, error = NULL, updated_at = now()
    WHERE id = p_id AND status = 'sending' AND tx_hash IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_state'); END IF;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
    VALUES (NULL, 'fazercards_refill.signed', 'fazercards_refill', p_id::text, jsonb_build_object('nonce', p_nonce, 'tx_hash', p_hash));
  RETURN jsonb_build_object('ok', true);
END $function$;

-- FazerCards a crédité la recharge : sent → completed.
CREATE OR REPLACE FUNCTION public.nova_refill_completed(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.fazercards_refills SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = p_id AND status = 'sent';
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

-- Échec ou expiration. p_no_usdt_left = true quand la blockchain prouve qu'aucun USDT n'est parti
-- (transaction annulée ou jamais minée) : pas de vérification manuelle nécessaire.
CREATE OR REPLACE FUNCTION public.nova_refill_fail(p_id uuid, p_status text, p_reason text, p_no_usdt_left boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF p_status NOT IN ('failed','expired') THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_status'); END IF;
  UPDATE public.fazercards_refills SET status = p_status, error = left(COALESCE(p_reason, ''), 500), updated_at = now(),
    reviewed_at = CASE WHEN COALESCE(p_no_usdt_left, false) THEN now() ELSE reviewed_at END
    WHERE id = p_id AND status IN ('creating','created','sending','sent');
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

-- Alerte unique pour une recharge (renvoie true la première fois seulement).
CREATE OR REPLACE FUNCTION public.nova_refill_alert_once(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.fazercards_refills SET alerted_at = now() WHERE id = p_id AND alerted_at IS NULL;
  RETURN FOUND;
END $function$;

-- Une alerte par cause et par période (renvoie true quand il faut envoyer).
CREATE OR REPLACE FUNCTION public.nova_refill_throttle(p_key text, p_minutes integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_at timestamptz;
BEGIN
  SELECT updated_at INTO v_at FROM public.fazercards_refill_state WHERE key = 'alert_' || p_key FOR UPDATE;
  IF v_at IS NOT NULL AND v_at > now() - make_interval(mins => greatest(1, COALESCE(p_minutes, 60))) THEN RETURN false; END IF;
  INSERT INTO public.fazercards_refill_state(key, value, updated_at) VALUES ('alert_' || p_key, 'true'::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  RETURN true;
END $function$;

-- Dernier passage (diagnostic, jamais de secret).
CREATE OR REPLACE FUNCTION public.nova_refill_note(p_info jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
  INSERT INTO public.fazercards_refill_state(key, value, updated_at) VALUES ('last_run', p_info, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
$function$;

-- Vérification manuelle d'un échec survenu après l'envoi des USDT (à lancer par le propriétaire, SQL Editor) :
-- SELECT public.nova_refill_review('<id de la recharge>');  → les recharges automatiques reprennent.
CREATE OR REPLACE FUNCTION public.nova_refill_review(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  UPDATE public.fazercards_refills SET reviewed_at = now(), updated_at = now() WHERE id = p_id AND status = 'failed' AND reviewed_at IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $function$;

REVOKE ALL ON FUNCTION public.nova_refill_state(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_create(numeric, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_created(uuid, text, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_claim(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_unclaim(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_signed(uuid, bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_completed(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_fail(uuid, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_alert_once(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_throttle(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_note(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_refill_review(uuid) FROM PUBLIC;
DO $g$ DECLARE r text; BEGIN
  -- Rôle du balayage (BACKEND_DATABASE_URL) : nova_boost_backend en production, nova_boost_webhook aussi sur le site de test.
  FOREACH r IN ARRAY ARRAY['nova_boost_backend', 'nova_boost_webhook'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_state(text[])', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_create(numeric, integer)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_created(uuid, text, text, text, timestamptz)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_claim(uuid)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_unclaim(uuid, text)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_signed(uuid, bigint, text, text)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_completed(uuid)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_fail(uuid, text, text, boolean)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_alert_once(uuid)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_throttle(text, integer)', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', 'public.nova_refill_note(jsonb)', r);
    END IF;
  END LOOP;
END $g$;
