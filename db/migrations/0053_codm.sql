-- 0053 Call of Duty Mobile : recharge par connexion au compte du client, livraison manuelle.
-- L'identifiant et le mot de passe arrivent ici DÉJÀ chiffrés par le Worker (src/codm-api.js, secret CODM_ENCRYPTION_KEY) :
-- la base ne voit jamais le texte en clair. La ligne chiffrée est effacée dès que la commande quitte « pending/processing ».
-- Rejouable. Le service reste inactif tant qu'il n'est pas activé dans l'espace admin.
BEGIN;

INSERT INTO public.services(code, name, category, description, is_active, display_order)
SELECT 'codm_cp', 'Call of Duty Mobile', 'games', 'Recharge CP (version mondiale) par connexion au compte', false, 65
WHERE NOT EXISTS (SELECT 1 FROM public.services WHERE code = 'codm_cp');

INSERT INTO public.service_packs(service_code, code, label, kind, quantity, price_htg, sort) VALUES
  ('codm_cp','codm-80','80 CP','cp',80,180,1), ('codm_cp','codm-420','420 CP','cp',420,860,2),
  ('codm_cp','codm-880','880 CP','cp',880,1760,3), ('codm_cp','codm-2400','2400 CP','cp',2400,4250,4),
  ('codm_cp','codm-5000','5000 CP','cp',5000,8575,5), ('codm_cp','codm-10800','10800 CP','cp',10800,17250,6)
ON CONFLICT (service_code, code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.codm_credentials (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.codm_reveals (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL,
  admin_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.codm_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.codm_reveals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.codm_credentials, public.codm_reveals FROM PUBLIC;

-- Une commande CODM ne peut naître que par nova_codm_purchase (sinon : commande payée sans identifiants).
CREATE OR REPLACE FUNCTION nova_private.codm_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM public.services WHERE id = NEW.service_id AND code = 'codm_cp')
     AND COALESCE(current_setting('nova.codm', true), '') <> '1' THEN
    RAISE EXCEPTION 'codm_cp : utiliser nova_codm_purchase';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS codm_guard ON public.orders;
CREATE TRIGGER codm_guard BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION nova_private.codm_guard();

CREATE OR REPLACE FUNCTION nova_private.codm_wipe() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  IF NEW.status NOT IN ('pending','processing') THEN
    DELETE FROM public.codm_credentials WHERE order_id = NEW.id;
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS codm_wipe ON public.orders;
CREATE TRIGGER codm_wipe AFTER UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION nova_private.codm_wipe();

CREATE OR REPLACE FUNCTION public.nova_codm_purchase(p_user uuid, p_request_id uuid, p_pack_code text, p_account_type text, p_whatsapp text, p_secret text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_res jsonb;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_account_type IS NULL OR p_account_type NOT IN ('google','callofduty','facebook')
     OR p_whatsapp IS NULL OR p_whatsapp !~ '^\+?[0-9]{8,15}$'
     OR p_secret IS NULL OR length(p_secret) NOT BETWEEN 20 AND 2000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;
  PERFORM set_config('nova.codm', '1', true);
  -- PIN retiré (0039) : l'autorisation passée ici n'est plus vérifiée.
  v_res := public.nova_wallet_purchase_pack(p_user, p_request_id, 'codm_cp', p_pack_code,
    jsonb_build_object('account_type', p_account_type, 'whatsapp', p_whatsapp), p_request_id);
  PERFORM set_config('nova.codm', '', true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    INSERT INTO public.codm_credentials(order_id, request_id, secret) VALUES ((v_res->>'order_id')::uuid, p_request_id, p_secret);
  END IF;
  RETURN v_res;
END $f$;

-- Lecture des identifiants chiffrés : administrateur seulement, chaque consultation est notée.
CREATE OR REPLACE FUNCTION public.nova_codm_reveal(p_order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v record;
BEGIN
  IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF NOT COALESCE(public.is_active_admin(), false) THEN RETURN jsonb_build_object('ok', false, 'status', 'forbidden'); END IF;
  SELECT c.secret, c.request_id, o.user_id, o.metadata #>> '{target,account_type}' AS account_type,
         o.metadata #>> '{target,whatsapp}' AS whatsapp, o.metadata #>> '{pack,label}' AS pack
    INTO v FROM public.codm_credentials c JOIN public.orders o ON o.id = c.order_id WHERE c.order_id = p_order;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'not_found'); END IF;
  INSERT INTO public.codm_reveals(order_id, admin_id) VALUES (p_order, public.current_auth_user_id());
  RETURN jsonb_build_object('ok', true, 'secret', v.secret, 'request_id', v.request_id, 'user_id', v.user_id,
    'account_type', v.account_type, 'whatsapp', v.whatsapp, 'pack', v.pack);
END $f$;

REVOKE ALL ON FUNCTION public.nova_codm_purchase(uuid,uuid,text,text,text,text), public.nova_codm_reveal(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_codm_purchase(uuid,uuid,text,text,text,text), public.nova_codm_reveal(uuid) TO nova_boost_api;

COMMIT;
