-- Free Fire et PUBG : quand lvlkey est le moins cher (achat noté par nova_lvl_missed), la commande n'est pas
-- comptée dans la recharge FowGame pendant 30 minutes. Ensuite FowGame la compte de nouveau, pour ne pas la bloquer.
CREATE OR REPLACE FUNCTION public.nova_lvl_reserve(p_meta jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce((p_meta->>'lvl_manque_at')::timestamptz > now() - interval '30 minutes', false)
$$;

-- Ajoute les conditions aux deux fonctions existantes, sans recopier leur corps.
-- Une commande de moins de 3 minutes n'est pas encore comptée : son fournisseur n'est peut-être pas choisi.
DO $do$
DECLARE f regprocedure; d text; n text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.nova_refill_state(text[])'::regprocedure, 'public.nova_fow_refill_state()'::regprocedure] LOOP
    d := pg_get_functiondef(f);
    CONTINUE WHEN position('nova_lvl_reserve' in d) > 0;
    n := regexp_replace(d, '(o\.provider_reference is null)', '\1 AND NOT public.nova_lvl_reserve(o.metadata) AND o.created_at <= now() - interval ''3 minutes''', 'i');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans %', f; END IF;
    EXECUTE n;
  END LOOP;
END $do$;
