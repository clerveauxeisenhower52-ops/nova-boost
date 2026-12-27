-- Suivi des commandes lvlkey pas encore livrées (Season Pass et cartes).
CREATE TABLE IF NOT EXISTS nova_private.lvl_suivi (order_id uuid PRIMARY KEY, token text NOT NULL, kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), checked_at timestamptz NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION public.nova_lvl_save(p_order uuid, p_token text, p_kind text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  INSERT INTO nova_private.lvl_suivi (order_id, token, kind) VALUES (p_order, left(p_token, 200), p_kind) ON CONFLICT (order_id) DO NOTHING
$$;
CREATE OR REPLACE FUNCTION public.nova_lvl_pending() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  WITH due AS (
    SELECT s.order_id FROM nova_private.lvl_suivi s JOIN public.orders o ON o.id = s.order_id
    WHERE o.status = 'processing' AND s.checked_at < now() - interval '1 minute' AND s.created_at > now() - interval '3 days'
    ORDER BY s.checked_at LIMIT 5
  ), upd AS (
    UPDATE nova_private.lvl_suivi s SET checked_at = now() FROM due WHERE s.order_id = due.order_id
    RETURNING s.order_id, s.token, s.kind, s.created_at
  )
  SELECT coalesce(jsonb_agg(to_jsonb(upd)), '[]'::jsonb) FROM upd
$$;
REVOKE ALL ON FUNCTION public.nova_lvl_save(uuid,text,text), public.nova_lvl_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_lvl_save(uuid,text,text), public.nova_lvl_pending() TO nova_boost_backend;
