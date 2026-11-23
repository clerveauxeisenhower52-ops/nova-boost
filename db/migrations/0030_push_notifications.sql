-- 0030 Notifications push pour les clients (Web Push, comme sur Cash Boost).
-- Chaque nouvelle ligne de user_notifications est envoyée une seule fois sur les téléphones abonnés
-- (table push_subscriptions, remplie par le bouton « Notifications sur ce téléphone » du Compte).
-- Le Worker (cron) appelle nova_push_claim, chiffre et envoie, puis supprime les abonnements expirés avec
-- nova_push_subscription_gone. Les clés VAPID restent dans les secrets du Worker, jamais dans la base.

CREATE TABLE IF NOT EXISTS public.push_delivery_log (
  notification_id uuid PRIMARY KEY REFERENCES public.user_notifications(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.push_delivery_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_delivery_log FROM PUBLIC;

-- Premier lancement : l'historique est marqué comme déjà traité (aucune vieille notification n'est envoyée).
INSERT INTO public.push_delivery_log(notification_id)
SELECT id FROM public.user_notifications ON CONFLICT DO NOTHING;

-- Les recharges livrées automatiquement (Free Fire, PUBG, Poppo, Blood Strike) préviennent aussi le client.
CREATE OR REPLACE FUNCTION public.nova_ff_complete(p_order uuid, p_ref text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_user uuid; v_service text;
BEGIN
  UPDATE public.orders SET status = 'completed', provider_reference = COALESCE(provider_reference, left(p_ref, 100)), updated_at = now(), metadata = metadata - 'fulfil'
    WHERE id = p_order AND status = 'processing' RETURNING user_id INTO v_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details) VALUES (NULL, 'order.ff_delivered', 'order', p_order::text, jsonb_build_object('provider_reference', left(p_ref, 100)));
  SELECT s.name INTO v_service FROM public.orders o JOIN public.services s ON s.id = o.service_id WHERE o.id = p_order;
  INSERT INTO public.user_notifications(user_id, kind, title, body)
    VALUES (v_user, 'order_completed', 'Commande livrée', COALESCE(v_service || ' : ', '') || 'ta recharge a été livrée.');
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Réserve jusqu'à p_limit nouvelles notifications (moins de 24 h), les marque comme traitées et renvoie
-- celles à envoyer, avec les abonnements de leur propriétaire. Ne sont pas envoyés : les mouvements faits
-- par le client lui-même (achat, transfert envoyé, retrait demandé) et le doublon « wallet_credit » d'un dépôt SMS.
CREATE OR REPLACE FUNCTION public.nova_push_claim(p_limit integer DEFAULT 50) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100)); v_out jsonb;
BEGIN
  WITH pick AS (
    SELECT n.id FROM public.user_notifications n
    WHERE n.created_at > now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM public.push_delivery_log l WHERE l.notification_id = n.id)
    ORDER BY n.created_at LIMIT v_lim
    FOR UPDATE OF n SKIP LOCKED
  ), mine AS (
    INSERT INTO public.push_delivery_log(notification_id) SELECT id FROM pick ON CONFLICT DO NOTHING RETURNING notification_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'subs', subs.list) ORDER BY n.created_at), '[]'::jsonb)
    INTO v_out
  FROM mine JOIN public.user_notifications n ON n.id = mine.notification_id
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) AS list
    FROM public.push_subscriptions s WHERE s.user_id = n.user_id
  ) subs
  WHERE subs.list IS NOT NULL
    AND n.kind NOT IN ('wallet_debit', 'wallet_transfer_out', 'wallet_withdrawal_hold')
    AND NOT (n.kind = 'wallet_credit' AND EXISTS (
      SELECT 1 FROM public.user_notifications d
      WHERE d.user_id = n.user_id AND d.kind = 'deposit' AND d.created_at BETWEEN n.created_at - interval '5 seconds' AND n.created_at + interval '5 seconds'));
  RETURN v_out;
END $function$;

-- Le service push répond 404 ou 410 : l'abonnement n'existe plus (application désinstallée, permission retirée).
CREATE OR REPLACE FUNCTION public.nova_push_subscription_gone(p_endpoint text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
  WITH d AS (DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint RETURNING 1) SELECT EXISTS (SELECT 1 FROM d);
$function$;

REVOKE ALL ON FUNCTION public.nova_push_claim(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_push_subscription_gone(text) FROM PUBLIC;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_boost_backend') THEN
    GRANT EXECUTE ON FUNCTION public.nova_push_claim(integer) TO nova_boost_backend;
    GRANT EXECUTE ON FUNCTION public.nova_push_subscription_gone(text) TO nova_boost_backend;
  END IF;
END $g$;
