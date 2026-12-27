-- Free Fire et PUBG : une commande réservée à lvlkey (nova_lvl_reserve, voir 0063) n'est pas comptée
-- dans la recharge FowGame.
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
