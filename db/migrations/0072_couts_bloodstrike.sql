-- 0072 : le relevé des coûts (src/fowgame-costs.js) met aussi à jour Blood Strike (FowGame ; Season Pass lvlkey).
-- Mêmes règles que les autres jeux. Peut être rejouée sans effet. Les droits de la fonction sont conservés.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.nova_sync_cost(text,text,numeric)'::regprocedure);
  IF position('blood_strike' in d) > 0 THEN RETURN; END IF;

  n := replace(d, 'ELSIF p_service = ''pubg_mobile'' THEN SELECT cost_usd INTO v_old',
    'ELSIF p_service = ''blood_strike'' THEN SELECT cost_usd INTO v_old FROM public.bloodstrike_pack_costs WHERE pack_code = p_code FOR UPDATE;
  ELSIF p_service = ''pubg_mobile'' THEN SELECT cost_usd INTO v_old');
  IF n = d THEN RAISE EXCEPTION 'lecture du coût introuvable dans nova_sync_cost'; END IF;
  d := n;

  n := replace(d, 'ELSIF p_service = ''pubg_mobile'' THEN UPDATE',
    'ELSIF p_service = ''blood_strike'' THEN UPDATE public.bloodstrike_pack_costs SET cost_usd = p_cost, updated_at = now() WHERE pack_code = p_code;
    ELSIF p_service = ''pubg_mobile'' THEN UPDATE');
  IF n = d THEN RAISE EXCEPTION 'écriture du coût introuvable dans nova_sync_cost'; END IF;
  EXECUTE n;
END $do$;
