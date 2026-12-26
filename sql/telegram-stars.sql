-- Telegram Stars : 50 à 100 000, à 3,30 HTG la Star. Service créé INACTIF (rien n'est vendable avant publication).
INSERT INTO public.services(code, name, category, description, is_active, display_order)
SELECT 'telegram_stars', 'Telegram Stars', 'games', 'Stars Telegram livrées sur ton pseudo', false, 90
WHERE NOT EXISTS (SELECT 1 FROM public.services WHERE code = 'telegram_stars');

CREATE OR REPLACE FUNCTION public.nova_stars_purchase(p_user uuid, p_request_id uuid, p_username text, p_quantity integer, p_pin_authorization uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE v_name text := regexp_replace(btrim(COALESCE(p_username, '')), '^@', ''); v_res jsonb;
BEGIN
  IF v_name !~ '^[A-Za-z][A-Za-z0-9_]{3,31}$' THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_username'); END IF;
  IF p_quantity IS NULL OR p_quantity < 50 OR p_quantity > 100000 THEN RETURN jsonb_build_object('ok', false, 'status', 'amount_out_of_range'); END IF;
  -- Prix calculé ici, jamais reçu du navigateur.
  v_res := nova_private.wallet_purchase_core(p_user, p_request_id, 'telegram_stars', round(p_quantity * 3.30, 2),
    jsonb_build_object('username', v_name, 'quantity', p_quantity), p_pin_authorization, true);
  -- La livraison lit uniquement metadata.stars, écrit ici : la route d'achat générique, où le client
  -- choisit montant et cible, ne peut pas le créer.
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('stars', jsonb_build_object('username', v_name, 'quantity', p_quantity))
      WHERE id = (v_res->>'order_id')::uuid AND user_id = p_user;
  END IF;
  RETURN v_res;
END $$;

CREATE OR REPLACE FUNCTION public.nova_stars_work(p_limit integer DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE v_svc uuid; v_new jsonb; v_track jsonb;
BEGIN
  SELECT id INTO v_svc FROM public.services WHERE code = 'telegram_stars';
  WITH picked AS (
    SELECT o.id FROM public.orders o WHERE o.service_id = v_svc AND o.metadata ? 'stars' AND o.created_at > now() - interval '3 days'
      AND ((o.status = 'pending' AND COALESCE((o.metadata #>> '{fulfil,held_at}')::timestamptz, 'epoch') < now() - interval '2 minutes')
        OR (o.status = 'processing' AND o.provider_reference IS NULL AND (o.metadata #>> '{fulfil,locked_at}')::timestamptz < now() - interval '3 minutes'))
    ORDER BY o.created_at LIMIT greatest(1, least(COALESCE(p_limit, 5), 20)) FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.orders o SET status = 'processing', updated_at = now(), metadata = o.metadata || jsonb_build_object('fulfil', jsonb_build_object('locked_at', now()))
    FROM picked WHERE o.id = picked.id RETURNING o.id, o.metadata
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', id, 'username', metadata #>> '{stars,username}', 'quantity', metadata #>> '{stars,quantity}')), '[]') INTO v_new FROM upd;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('order_id', t.id, 'provider_reference', t.provider_reference)), '[]') INTO v_track
  FROM (SELECT id, provider_reference FROM public.orders WHERE service_id = v_svc AND status = 'processing' AND provider_reference IS NOT NULL
        AND created_at > now() - interval '3 days' ORDER BY created_at LIMIT 10) t;
  RETURN jsonb_build_object('new', v_new, 'track', v_track);
END $$;

-- Nombre de Stars payées mais pas encore commandées chez FowGame.
CREATE OR REPLACE FUNCTION public.nova_stars_needed()
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT COALESCE(sum((o.metadata #>> '{stars,quantity}')::numeric), 0) FROM public.orders o JOIN public.services s ON s.id = o.service_id
  WHERE s.code = 'telegram_stars' AND o.status IN ('pending', 'processing') AND o.provider_reference IS NULL AND o.created_at > now() - interval '3 days'
$$;

REVOKE ALL ON FUNCTION public.nova_stars_purchase(uuid, uuid, text, integer, uuid), public.nova_stars_work(integer), public.nova_stars_needed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_stars_purchase(uuid, uuid, text, integer, uuid) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_stars_work(integer), public.nova_stars_needed() TO nova_boost_backend;

-- Recharge du solde FowGame : compte aussi les Stars en attente (0,01545 $ la Star, marge 8 %).
CREATE OR REPLACE FUNCTION public.nova_fow_refill_state()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  select jsonb_build_object(
    'active', (select to_jsonb(r) from public.fowgame_refills r where r.status in ('creating','sent') limit 1),
    'stuck', (select r.id from public.fowgame_refills r where r.status = 'failed' and r.tx_hash is not null and not r.reviewed limit 1),
    'last_fail_at', (select max(updated_at) from public.fowgame_refills where status = 'failed'),
    'spent_24h', (select coalesce(sum(usd),0) from public.fowgame_refills where created_at > now() - interval '24 hours' and (status in ('creating','sent','completed') or tx_hash is not null)),
    'fazer_busy', exists(select 1 from public.fazercards_refills where status in ('creating','created','sending')),
    'needed_usd', (select coalesce(sum(c.cost_usd),0) from public.orders o join public.services s on s.id = o.service_id
        join public.freefire_pack_costs c on c.pack_code = o.metadata #>> '{pack,code}'
        where s.code = 'free_fire' and o.status in ('pending','processing') and o.provider_reference is null and o.created_at > now() - interval '3 days')
      + public.nova_stars_needed() * 0.01545 * 1.08)
$$;
