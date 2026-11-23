-- 0029 Battement de cœur du cron : à chaque passage, sweepAdminAlerts (src/alerts.js) note l'état des alertes
-- (sujet et jeton ntfy présents ou non, nombre d'envois, dernier code d'erreur ntfy). Aucun secret n'y est écrit.
-- Lecture : SELECT * FROM public.cron_heartbeat;

CREATE TABLE IF NOT EXISTS public.cron_heartbeat (id integer PRIMARY KEY CHECK (id = 1), at timestamptz NOT NULL, info jsonb NOT NULL DEFAULT '{}'::jsonb);
ALTER TABLE public.cron_heartbeat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_heartbeat FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nova_cron_beat(p_info jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $f$
  INSERT INTO public.cron_heartbeat(id, at, info) VALUES (1, now(), COALESCE(p_info, '{}'::jsonb))
  ON CONFLICT (id) DO UPDATE SET at = now(), info = EXCLUDED.info RETURNING true;
$f$;

REVOKE ALL ON FUNCTION public.nova_cron_beat(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_cron_beat(jsonb) TO nova_boost_backend;

-- Site de test uniquement : son Worker n'a pas de BACKEND_DATABASE_URL et passe par DATABASE_URL (rôle nova_boost_webhook).
-- Sur la branche Neon du site de test, on a donc aussi exécuté :
--   GRANT EXECUTE ON FUNCTION public.nova_cron_beat(jsonb), public.nova_admin_alerts_claim(integer),
--     public.nova_admin_alerts_release(text, uuid) TO nova_boost_webhook;
-- Ne pas le faire en production (qui utilise BACKEND_DATABASE_URL, rôle nova_boost_backend).
