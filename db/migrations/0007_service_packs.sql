-- Nova Boost staging only. Run after 0006.
-- Packs avec prix fixés côté serveur (repris du catalogue Cash Boost, prix en HTG ; les coûts fournisseur ne sont pas copiés).
-- Un service qui a des packs actifs ne s'achète plus qu'avec un pack : le montant libre est refusé (pack_required).
-- Idempotent : peut être rejoué.

BEGIN;

CREATE TABLE IF NOT EXISTS public.service_packs (
  service_code text NOT NULL REFERENCES public.services(code) ON UPDATE CASCADE ON DELETE RESTRICT,
  code text NOT NULL,
  label text NOT NULL,
  kind text NOT NULL DEFAULT 'pack',
  quantity bigint CHECK (quantity IS NULL OR quantity > 0),
  price_htg numeric NOT NULL CHECK (price_htg > 0 AND price_htg = round(price_htg, 2)),
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (service_code, code)
);
ALTER TABLE public.service_packs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS service_packs_admin_only ON public.service_packs;
CREATE POLICY service_packs_admin_only ON public.service_packs FOR ALL USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

INSERT INTO public.service_packs (service_code, code, label, kind, quantity, price_htg, sort) VALUES
('apple_gift_card','2_usd','Apple USA 2 USD','gift_card',2,380,1),('apple_gift_card','3_usd','Apple USA 3 USD','gift_card',3,570,2),
('apple_gift_card','4_usd','Apple USA 4 USD','gift_card',4,730,3),('apple_gift_card','5_usd','Apple USA 5 USD','gift_card',5,940,4),
('apple_gift_card','10_usd','Apple USA 10 USD','gift_card',10,1750,5),('apple_gift_card','15_usd','Apple USA 15 USD','gift_card',15,2575,6),
('apple_gift_card','20_usd','Apple USA 20 USD','gift_card',20,3350,7),('apple_gift_card','25_usd','Apple USA 25 USD','gift_card',25,4250,8),
('apple_gift_card','30_usd','Apple USA 30 USD','gift_card',30,5100,9),('apple_gift_card','50_usd','Apple USA 50 USD','gift_card',50,8400,10),
('apple_gift_card','70_usd','Apple USA 70 USD','gift_card',70,11850,11),('apple_gift_card','100_usd','Apple USA 100 USD','gift_card',100,16500,12),
('netflix_card_usd','nf15','Netflix 15 USD','gift_card',15,2475,1),('netflix_card_usd','nf20','Netflix 20 USD','gift_card',20,3330,2),
('netflix_card_usd','nf25','Netflix 25 USD','gift_card',25,3850,3),('netflix_card_usd','nf30','Netflix 30 USD','gift_card',30,4675,4),
('netflix_card_usd','nf40','Netflix 40 USD','gift_card',40,6250,5),('netflix_card_usd','nf50','Netflix 50 USD','gift_card',50,7750,6),
('netflix_card_usd','nf60','Netflix 60 USD','gift_card',60,8900,7),('netflix_card_usd','nf75','Netflix 75 USD','gift_card',75,11450,8),
('netflix_card_usd','nf100','Netflix 100 USD','gift_card',100,14700,9),
('nintendo_eshop_usa','nintendo_5_usd','Nintendo eShop 5 USD','gift_card',5,860,1),('nintendo_eshop_usa','nintendo_10_usd','Nintendo eShop 10 USD','gift_card',10,1640,2),
('nintendo_eshop_usa','nintendo_20_usd','Nintendo eShop 20 USD','gift_card',20,3390,3),('nintendo_eshop_usa','nintendo_35_usd','Nintendo eShop 35 USD','gift_card',35,5390,4),
('nintendo_eshop_usa','nintendo_50_usd','Nintendo eShop 50 USD','gift_card',50,7550,5),('nintendo_eshop_usa','nintendo_70_usd','Nintendo eShop 70 USD','gift_card',70,10900,6),
('blood_strike','bs-51','51 BC','bc',51,85,1),('blood_strike','bs-105','105 BC','bc',105,170,2),('blood_strike','bs-320','320 BC','bc',320,475,3),
('blood_strike','bs-540','540 BC','bc',540,800,4),('blood_strike','bs-1100','1100 BC','bc',1100,1550,5),('blood_strike','bs-2260','2260 BC','bc',2260,3050,6),
('blood_strike','bs-5800','5800 BC','bc',5800,7550,7),('blood_strike','bs-lucky','Lucky Bag Week','pass',NULL,185,8),('blood_strike','bs-season','Season Pass','pass',NULL,200,9),
('blood_strike','bs-levelup','Level Up Pass','pass',NULL,360,10),('blood_strike','bs-elite','Strike Pass Elite','pass',NULL,700,11),('blood_strike','bs-premium','Strike Pass Premium','pass',NULL,1450,12),
('free_fire','ff-110','110 💎','diamonds',110,160,1),('free_fire','ff-210','210 💎','diamonds',210,445,2),('free_fire','ff-341','341 💎','diamonds',341,475,3),
('free_fire','ff-572','572 💎','diamonds',572,805,4),('free_fire','ff-1166','1166 💎','diamonds',1166,1650,5),('free_fire','ff-2398','2398 💎','diamonds',2398,2965,6),
('free_fire','ff-6160','6160 💎','diamonds',6160,7750,7),('free_fire','ff-weekly','Abonnement Semaine','subscription',NULL,400,8),
('free_fire','ff-monthly','Abonnement Mois','subscription',NULL,1755,9),('free_fire','ff-booyah','Booyah Pass','pass',NULL,550,10),
('pubg_mobile','pubg-60','60 UC','uc',60,190,1),('pubg_mobile','pubg-325','325 UC','uc',325,900,2),('pubg_mobile','pubg-660','660 UC','uc',660,1700,3),
('pubg_mobile','pubg-1800','1800 UC','uc',1800,4100,4),('pubg_mobile','pubg-3850','3850 UC','uc',3850,8350,5),('pubg_mobile','pubg-8100','8100 UC','uc',8100,16000,6)
ON CONFLICT (service_code, code) DO UPDATE SET label = EXCLUDED.label, kind = EXCLUDED.kind, quantity = EXCLUDED.quantity, price_htg = EXCLUDED.price_htg, sort = EXCLUDED.sort, updated_at = now();

INSERT INTO public.service_packs (service_code, code, label, kind, quantity, price_htg, sort) VALUES
('poppo_live','poppo-1000','1 000 coins','coins',1000,20,10),('poppo_live','poppo-7000','7 000 coins','coins',7000,130,20),
('poppo_live','poppo-21000','21 000 coins','coins',21000,380,30),('poppo_live','poppo-25500','25 500 coins','coins',25500,460,40),
('poppo_live','poppo-43500','43 500 coins','coins',43500,785,50),('poppo_live','poppo-70000','70 000 coins','coins',70000,1255,60),
('poppo_live','poppo-83000','83 000 coins','coins',83000,1490,70),('poppo_live','poppo-88990','88 990 coins','coins',88990,1605,80),
('poppo_live','poppo-180000','180 000 coins','coins',180000,3250,90),('poppo_live','poppo-210000','210 000 coins','coins',210000,3760,100),
('poppo_live','poppo-252000','252 000 coins','coins',252000,4555,110),('poppo_live','poppo-270000','270 000 coins','coins',270000,4870,120),
('poppo_live','poppo-350000','350 000 coins','coins',350000,6270,130),('poppo_live','poppo-450000','450 000 coins','coins',450000,8110,140),
('poppo_live','poppo-455000','455 000 coins','coins',455000,8200,150),('poppo_live','poppo-700000','700 000 coins','coins',700000,12540,160),
('poppo_live','poppo-1050000','1 050 000 coins','coins',1050000,18810,170),('poppo_live','poppo-1400000','1 400 000 coins','coins',1400000,25070,180),
('poppo_live','poppo-1750000','1 750 000 coins','coins',1750000,31340,190),('poppo_live','poppo-2100000','2 100 000 coins','coins',2100000,37610,200),
('poppo_live','poppo-2450000','2 450 000 coins','coins',2450000,43880,210),('poppo_live','poppo-2800000','2 800 000 coins','coins',2800000,50150,220),
('poppo_live','poppo-3150000','3 150 000 coins','coins',3150000,56400,230),('poppo_live','poppo-3500000','3 500 000 coins','coins',3500000,62700,240),
('poppo_live','poppo-4200000','4 200 000 coins','coins',4200000,75200,250),('poppo_live','poppo-4900000','4 900 000 coins','coins',4900000,87750,260),
('poppo_live','poppo-5600000','5 600 000 coins','coins',5600000,100300,270),('poppo_live','poppo-6300000','6 300 000 coins','coins',6300000,112850,280),
('poppo_live','poppo-7000000','7 000 000 coins','coins',7000000,125350,290),('poppo_live','poppo-8750000','8 750 000 coins','coins',8750000,156700,300),
('poppo_live','poppo-10500000','10 500 000 coins','coins',10500000,188050,310),('poppo_live','poppo-12250000','12 250 000 coins','coins',12250000,219400,320),
('poppo_live','poppo-14000000','14 000 000 coins','coins',14000000,250750,330),('poppo_live','poppo-15750000','15 750 000 coins','coins',15750000,282100,340),
('poppo_live','poppo-17500000','17 500 000 coins','coins',17500000,313450,350),('poppo_live','poppo-19250000','19 250 000 coins','coins',19250000,344750,360),
('poppo_live','poppo-21000000','21 000 000 coins','coins',21000000,376100,370),('poppo_live','poppo-24500000','24 500 000 coins','coins',24500000,438800,380),
('poppo_live','poppo-28000000','28 000 000 coins','coins',28000000,501500,390),('poppo_live','poppo-31500000','31 500 000 coins','coins',31500000,564150,400),
('poppo_live','poppo-35000000','35 000 000 coins','coins',35000000,626850,410)
ON CONFLICT (service_code, code) DO UPDATE SET label = EXCLUDED.label, kind = EXCLUDED.kind, quantity = EXCLUDED.quantity, price_htg = EXCLUDED.price_htg, sort = EXCLUDED.sort, updated_at = now();

-- Liste des packs actifs d'un service (compte connecté requis).
CREATE OR REPLACE FUNCTION public.nova_service_packs(p_service_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $f$
BEGIN
  IF public.current_auth_user_id() IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_service_code IS NULL OR length(p_service_code) > 64 THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  RETURN jsonb_build_object('ok', true, 'service_code', p_service_code, 'packs', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('code', sp.code, 'label', sp.label, 'kind', sp.kind, 'quantity', sp.quantity, 'price_htg', sp.price_htg) ORDER BY sp.sort, sp.code)
    FROM public.service_packs sp WHERE sp.service_code = p_service_code AND sp.active), '[]'::jsonb));
END $f$;

-- Achat d'un pack : le prix est lu dans service_packs, puis on réutilise nova_wallet_purchase (PIN, solde, idempotence, audit).
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(p_user uuid, p_request_id uuid, p_service_code text, p_pack_code text, p_target jsonb, p_pin_authorization uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $f$
DECLARE v_pack public.service_packs%ROWTYPE; v_res jsonb; v_order uuid;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated'); END IF;
  IF p_request_id IS NULL OR p_service_code IS NULL OR p_pack_code IS NULL THEN RETURN jsonb_build_object('ok', false, 'status', 'invalid_input'); END IF;
  SELECT * INTO v_pack FROM public.service_packs WHERE service_code = p_service_code AND code = p_pack_code AND active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable'); END IF;
  PERFORM set_config('nova.pack_purchase', '1', true);
  v_res := public.nova_wallet_purchase(p_user, p_request_id, p_service_code, v_pack.price_htg, p_target, p_pin_authorization);
  PERFORM set_config('nova.pack_purchase', '', true);
  IF COALESCE((v_res->>'ok')::boolean, false) AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders
      SET metadata = metadata || jsonb_build_object('pack', jsonb_build_object('code', v_pack.code, 'label', v_pack.label, 'kind', v_pack.kind, 'quantity', v_pack.quantity, 'price_htg', v_pack.price_htg)),
          updated_at = now()
      WHERE id = v_order AND user_id = p_user;
  END IF;
  RETURN v_res;
END $f$;

-- Garde-fou sur l'achat à montant libre : refusé si le service a des packs actifs, sauf appel via nova_wallet_purchase_pack
-- (qui pose le réglage local nova.pack_purchase = 1 pour la durée de la transaction). Le plafond de 100000 ne s'applique
-- qu'au montant libre ; un pack est limité par son prix et par le solde.
DO $do$
DECLARE d text; d2 text;
BEGIN
  d := pg_get_functiondef('public.nova_wallet_purchase(uuid,uuid,text,numeric,jsonb,uuid)'::regprocedure);
  IF position('pack_required' IN d) = 0 THEN
    d2 := replace(d, 'IF (v_service.min_amount_usd IS NOT NULL',
      'IF EXISTS (SELECT 1 FROM public.service_packs sp WHERE sp.service_code = v_service.code AND sp.active) AND COALESCE(current_setting(''nova.pack_purchase'', true), '''') <> ''1'' THEN RETURN jsonb_build_object(''ok'', false, ''status'', ''pack_required''); END IF; IF (v_service.min_amount_usd IS NOT NULL');
    IF d2 = d THEN RAISE EXCEPTION 'pack guard patch did not apply'; END IF;
    d := d2;
    d2 := replace(d, 'p_amount_usd > 100000 THEN',
      '(p_amount_usd > 100000 AND COALESCE(current_setting(''nova.pack_purchase'', true), '''') <> ''1'') THEN');
    IF d2 = d THEN RAISE EXCEPTION 'amount cap patch did not apply'; END IF;
    EXECUTE d2;
  END IF;
END $do$;

REVOKE ALL ON FUNCTION public.nova_service_packs(text), public.nova_wallet_purchase_pack(uuid,uuid,text,text,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nova_service_packs(text), public.nova_wallet_purchase_pack(uuid,uuid,text,text,jsonb,uuid) TO nova_boost_api;

COMMIT;
