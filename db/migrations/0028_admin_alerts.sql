-- 0028 Alertes admin sur téléphone (ntfy), comme sur Cash Boost (NTFY_TOPIC).
-- Le Worker (cron) appelle nova_admin_alerts_claim, envoie les alertes, puis libère celles qui n'ont pas pu partir.
-- Chaque événement n'est alerté qu'une fois (clé : genre + identifiant). Aucune donnée sensible (pas de coût fournisseur,
-- pas d'e-mail complet, pas de code SMS complet).

CREATE TABLE IF NOT EXISTS public.admin_alert_log (
  kind text NOT NULL CHECK (kind IN ('order','deposit','withdrawal','held','slow')),
  ref uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);
ALTER TABLE public.admin_alert_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_alert_log FROM PUBLIC;

-- Premier lancement : on marque comme déjà alerté tout ce qui existe, pour ne pas recevoir l'historique d'un coup.
INSERT INTO public.admin_alert_log(kind, ref) SELECT 'order', id FROM public.orders ON CONFLICT DO NOTHING;
INSERT INTO public.admin_alert_log(kind, ref) SELECT 'deposit', id FROM public.wallet_transactions WHERE type = 'credit' ON CONFLICT DO NOTHING;
INSERT INTO public.admin_alert_log(kind, ref) SELECT 'withdrawal', id FROM public.withdrawals ON CONFLICT DO NOTHING;
INSERT INTO public.admin_alert_log(kind, ref) SELECT 'held', id FROM public.orders WHERE metadata #>> '{fulfil,held_at}' IS NOT NULL ON CONFLICT DO NOTHING;
INSERT INTO public.admin_alert_log(kind, ref) SELECT 'slow', id FROM public.orders WHERE status = 'processing' ON CONFLICT DO NOTHING;

-- Réserve jusqu'à p_limit nouveaux événements et les marque comme alertés.
CREATE OR REPLACE FUNCTION public.nova_admin_alerts_claim(p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
DECLARE v_lim integer := greatest(1, least(coalesce(p_limit, 20), 50)); v_out jsonb;
BEGIN
  WITH ev AS (
    -- Nouvelle commande payée
    SELECT 'order'::text AS kind, o.id AS ref, o.created_at AS at,
      jsonb_build_object('service', s.name, 'pack', o.metadata #>> '{pack,label}', 'amount', COALESCE((o.metadata #>> '{pack,price_htg}')::numeric, o.amount_usd),
        'client', COALESCE(NULLIF(p.display_name, ''), split_part(p.email, '@', 1), 'Client'), 'target', o.metadata #>> '{target,player_id}') AS data
    FROM public.orders o JOIN public.services s ON s.id = o.service_id LEFT JOIN public.profiles p ON p.id = o.user_id
    WHERE o.created_at > now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM public.admin_alert_log l WHERE l.kind = 'order' AND l.ref = o.id)
    UNION ALL
    -- Dépôt crédité (code SMS masqué au milieu)
    SELECT 'deposit', t.id, t.created_at,
      jsonb_build_object('amount', t.amount_usd, 'label', regexp_replace(COALESCE(t.description, 'Dépôt'), '([0-9]{4})[0-9]+([0-9]{4})', '\1••••\2'),
        'client', COALESCE(NULLIF(p.display_name, ''), split_part(p.email, '@', 1), 'Client'))
    FROM public.wallet_transactions t LEFT JOIN public.profiles p ON p.id = t.user_id
    WHERE t.type = 'credit' AND t.created_at > now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM public.admin_alert_log l WHERE l.kind = 'deposit' AND l.ref = t.id)
    UNION ALL
    -- Demande de retrait
    SELECT 'withdrawal', w.id, w.created_at,
      jsonb_build_object('amount', w.amount_usd, 'network', w.network, 'client', COALESCE(NULLIF(p.display_name, ''), split_part(p.email, '@', 1), 'Client'))
    FROM public.withdrawals w LEFT JOIN public.profiles p ON p.id = w.user_id
    WHERE w.created_at > now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM public.admin_alert_log l WHERE l.kind = 'withdrawal' AND l.ref = w.id)
    UNION ALL
    -- Livraison automatique suspendue (une seule alerte par commande)
    SELECT 'held', o.id, (o.metadata #>> '{fulfil,held_at}')::timestamptz,
      jsonb_build_object('service', s.name, 'pack', o.metadata #>> '{pack,label}', 'reason', o.metadata #>> '{fulfil,reason}')
    FROM public.orders o JOIN public.services s ON s.id = o.service_id
    WHERE o.status = 'pending' AND o.metadata #>> '{fulfil,held_at}' IS NOT NULL AND o.created_at > now() - interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM public.admin_alert_log l WHERE l.kind = 'held' AND l.ref = o.id)
    UNION ALL
    -- Recharge envoyée au fournisseur mais toujours en cours après 5 min
    SELECT 'slow', o.id, o.updated_at,
      jsonb_build_object('service', s.name, 'pack', o.metadata #>> '{pack,label}', 'provider_reference', o.provider_reference)
    FROM public.orders o JOIN public.services s ON s.id = o.service_id
    WHERE o.status = 'processing' AND o.provider_reference IS NOT NULL AND o.created_at < now() - interval '5 minutes' AND o.created_at > now() - interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM public.admin_alert_log l WHERE l.kind = 'slow' AND l.ref = o.id)
  ), picked AS (
    SELECT * FROM ev ORDER BY at LIMIT v_lim
  ), ins AS (
    INSERT INTO public.admin_alert_log(kind, ref) SELECT kind, ref FROM picked ON CONFLICT DO NOTHING RETURNING kind, ref
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', p.kind, 'ref', p.ref, 'at', p.at, 'data', p.data) ORDER BY p.at), '[]'::jsonb)
  INTO v_out FROM picked p JOIN ins USING (kind, ref);
  RETURN v_out;
END $function$;

-- Remet un événement en file si l'envoi de l'alerte a échoué (nouvel essai à la minute suivante).
CREATE OR REPLACE FUNCTION public.nova_admin_alerts_release(p_kind text, p_ref uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  DELETE FROM public.admin_alert_log WHERE kind = p_kind AND ref = p_ref AND sent_at > now() - interval '10 minutes';
  RETURN FOUND;
END $function$;

REVOKE ALL ON FUNCTION public.nova_admin_alerts_claim(integer), public.nova_admin_alerts_release(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_admin_alerts_claim(integer), public.nova_admin_alerts_release(text, uuid) TO nova_boost_backend;
