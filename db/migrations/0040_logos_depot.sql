-- 0040 Logos des moyens de dépôt (MonCash, NatCash) dans l'espace admin « Photos des cartes ».
-- Les logos sont rangés dans la même table que les photos des cartes (service_images), sous les codes réservés
-- pay_moncash et pay_natcash. Ces codes ne sont pas des services : la clé étrangère vers services est retirée
-- et la fonction d'enregistrement accepte, en plus des codes de services, ces deux codes et eux seuls.
-- Le reste ne change pas : rôle owner/admin obligatoire, WebP ou JPEG vérifié, 300 Ko au plus, journal d'audit.

ALTER TABLE public.service_images DROP CONSTRAINT IF EXISTS service_images_service_code_fkey;

DO $m$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.nova_admin_set_service_image(text,text,text)'::regprocedure);
  IF position('pay_moncash' IN d) = 0 THEN
    d := replace(d,
      'IF NOT EXISTS (SELECT 1 FROM public.services WHERE code = p_code) THEN',
      'IF NOT EXISTS (SELECT 1 FROM public.services WHERE code = p_code) AND p_code NOT IN (''pay_moncash'', ''pay_natcash'') THEN');
    IF position('pay_moncash' IN d) = 0 THEN RAISE EXCEPTION 'nova_admin_set_service_image : contrôle du code introuvable'; END IF;
    EXECUTE d;
  END IF;
END $m$;
