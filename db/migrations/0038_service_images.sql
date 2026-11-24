-- 0038 Photos des cartes de services (onglet Services), envoyées depuis l'espace admin.
-- Une photo par service, déjà recadrée en 600 x 800 et compressée (WebP ou JPEG) par le navigateur de l'admin.
-- Taille maximale 300 Ko. La table n'est lisible qu'à travers les fonctions ci-dessous (RLS active, aucune règle).
-- Lecture publique : nova_service_image_versions() et nova_service_image(code).
-- Écriture : réservée aux rôles admin « owner » et « admin » (nova_private.actor_with_role), avec journal d'audit.

CREATE TABLE IF NOT EXISTS public.service_images (
  service_code text PRIMARY KEY REFERENCES public.services(code) ON DELETE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 100 AND 300000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.service_images ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_images FROM PUBLIC;

-- Liste { code : version } : la version (horodatage) sert à vider le cache du navigateur quand la photo change.
CREATE OR REPLACE FUNCTION public.nova_service_image_versions()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT COALESCE(jsonb_object_agg(service_code, floor(extract(epoch FROM updated_at) * 1000)::bigint), '{}'::jsonb)
  FROM public.service_images
$f$;

CREATE OR REPLACE FUNCTION public.nova_service_image(p_code text)
RETURNS TABLE (mime text, data_b64 text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT i.mime, encode(i.data, 'base64'), i.updated_at FROM public.service_images i WHERE i.service_code = p_code
$f$;

CREATE OR REPLACE FUNCTION public.nova_admin_set_service_image(p_code text, p_mime text, p_b64 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin']); v_data bytea; v_ok boolean;
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  IF p_code IS NULL OR p_mime NOT IN ('image/webp', 'image/jpeg') OR p_b64 IS NULL OR length(p_b64) > 420000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.services WHERE code = p_code) THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  BEGIN v_data := decode(p_b64, 'base64'); EXCEPTION WHEN others THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END;
  IF octet_length(v_data) < 100 OR octet_length(v_data) > 300000 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  -- Le contenu doit vraiment être une image du type annoncé (signature du fichier).
  v_ok := CASE p_mime
    WHEN 'image/webp' THEN substring(v_data FROM 1 FOR 4) = '\x52494646'::bytea AND substring(v_data FROM 9 FOR 4) = '\x57454250'::bytea
    ELSE substring(v_data FROM 1 FOR 3) = '\xffd8ff'::bytea END;
  IF NOT v_ok THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  INSERT INTO public.service_images (service_code, mime, data, updated_at, updated_by)
  VALUES (p_code, p_mime, v_data, now(), v_actor)
  ON CONFLICT (service_code) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now(), updated_by = v_actor;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (v_actor, 'service.set_image', 'service', p_code, jsonb_build_object('mime', p_mime, 'bytes', octet_length(v_data)));
  RETURN jsonb_build_object('ok', true, 'status', 'updated', 'bytes', octet_length(v_data));
END $f$;

CREATE OR REPLACE FUNCTION public.nova_admin_delete_service_image(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_actor uuid := nova_private.actor_with_role(ARRAY['owner','admin']); n integer;
BEGIN
  IF v_actor IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  DELETE FROM public.service_images WHERE service_code = p_code;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  INSERT INTO public.audit_logs(actor_user_id, action, target_type, target_id, details)
  VALUES (v_actor, 'service.delete_image', 'service', p_code, '{}'::jsonb);
  RETURN jsonb_build_object('ok', true, 'status', 'deleted');
END $f$;

REVOKE ALL ON FUNCTION public.nova_service_image_versions() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_service_image(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_admin_set_service_image(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nova_admin_delete_service_image(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_service_image_versions() TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_service_image(text) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_admin_set_service_image(text, text, text) TO nova_boost_api;
GRANT EXECUTE ON FUNCTION public.nova_admin_delete_service_image(text) TO nova_boost_api;
