-- Le relevé (src/fowgame-costs.js) lit les coûts Xbox, PlayStation et Nintendo, mais nova_sync_cost
-- les ignorait (statut « unknown »). Ils suivent maintenant les mêmes règles que Netflix et Roblox.
-- Peut être rejouée sans effet. Les droits de la fonction sont conservés.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.nova_sync_cost(text,text,numeric)'::regprocedure);
  IF position('xbox_usa' in d) = 0 THEN
    n := replace(d, 'p_service IN (''netflix_card_usd'',''roblox_global'')',
      'p_service IN (''netflix_card_usd'',''roblox_global'',''nintendo_eshop_usa'',''playstation_usa'',''xbox_usa'')');
    IF n = d THEN RAISE EXCEPTION 'condition introuvable dans nova_sync_cost'; END IF;
    EXECUTE n;
  END IF;
END $do$;
