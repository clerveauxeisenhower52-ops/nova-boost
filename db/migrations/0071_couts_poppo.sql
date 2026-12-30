-- 0071 : le relevé des coûts (src/fowgame-costs.js) suit aussi Poppo Live (FowGame).
-- Mêmes règles que les autres jeux : au-delà de 15 % rien ne change ; le prix de vente suit le coût si price_sync est activé.
-- Le plafond de 1000 $ ne convient pas aux gros packs Poppo (jusqu'à environ 3 700 $) : 10 000 $ pour ce service seulement.
-- Peut être rejouée sans effet. Les droits de la fonction sont conservés.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.nova_sync_cost(text,text,numeric)'::regprocedure);
  IF position('poppo_live' in d) > 0 THEN RETURN; END IF;

  n := replace(d, 'p_cost > 1000 THEN', 'p_cost > (CASE WHEN p_service = ''poppo_live'' THEN 10000 ELSE 1000 END) THEN');
  IF n = d THEN RAISE EXCEPTION 'plafond introuvable dans nova_sync_cost'; END IF;
  d := n;

  n := replace(d, 'ELSIF p_service = ''pubg_mobile'' THEN SELECT cost_usd INTO v_old',
    'ELSIF p_service = ''poppo_live'' THEN SELECT cost_usd INTO v_old FROM public.poppo_pack_costs WHERE pack_code = p_code FOR UPDATE;
  ELSIF p_service = ''pubg_mobile'' THEN SELECT cost_usd INTO v_old');
  IF n = d THEN RAISE EXCEPTION 'lecture du coût introuvable dans nova_sync_cost'; END IF;
  d := n;

  n := replace(d, 'ELSIF p_service = ''pubg_mobile'' THEN UPDATE',
    'ELSIF p_service = ''poppo_live'' THEN UPDATE public.poppo_pack_costs SET cost_usd = p_cost, updated_at = now() WHERE pack_code = p_code;
    ELSIF p_service = ''pubg_mobile'' THEN UPDATE');
  IF n = d THEN RAISE EXCEPTION 'écriture du coût introuvable dans nova_sync_cost'; END IF;
  EXECUTE n;
END $do$;
