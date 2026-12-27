-- Free Fire : FazerCards s'ajoute au verrou fournisseur. À appliquer AVANT la mise en ligne du code.
CREATE OR REPLACE FUNCTION public.nova_gc_claim(p_order uuid, p_supplier text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE v text;
BEGIN
  IF p_supplier IN ('fow', 'lvl', 'fzr') THEN
    UPDATE public.orders SET metadata = metadata || jsonb_build_object('route', p_supplier), updated_at = now()
    WHERE id = p_order AND status = 'processing' AND provider_reference IS NULL AND metadata->>'route' IS NULL;
  END IF;
  SELECT metadata->>'route' INTO v FROM public.orders WHERE id = p_order;
  RETURN v;
END $$;
