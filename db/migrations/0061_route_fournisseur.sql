-- Choix automatique du fournisseur : le premier qui tente l'achat garde la commande (pas de double achat).
-- À appliquer AVANT la mise en ligne du code.
CREATE OR REPLACE FUNCTION public.nova_gc_claim(p_order uuid, p_supplier text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE v text;
BEGIN
  IF p_supplier IN ('fow', 'lvl') THEN
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('route', p_supplier), updated_at = now()
    WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL AND metadata->>'route' IS NULL;
  END IF;
  SELECT metadata->>'route' INTO v FROM public.orders WHERE id = p_order;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.nova_gc_claim(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_gc_claim(uuid,text) TO nova_boost_backend;
