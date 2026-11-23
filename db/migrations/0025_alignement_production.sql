-- 0025 : alignement de la base de PRODUCTION Nova Boost (branche Neon main) sur le staging.
-- Uniquement pour la production : le staging a déjà la bonne structure.
--
-- Contexte : la production avait reçu migrations/0020_cash_boost_parity.sql et
-- migrations/0021_cash_boost_parity_functions.sql (tables de type Cash Boost, jamais utilisées
-- par le code, et un 2e déclencheur de parrainage qui aurait pu verser le bonus deux fois)
-- au lieu de db/migrations/0020 à 0024.
--
-- Ordre d'application (une seule transaction, en tant que nova_boost_owner) :
--   1. ce fichier (nettoyage ; s'arrête si une table visée contient des lignes)
--   2. db/migrations/0007_provider_pack_stock.sql
--   3. db/migrations/0020, 0021, 0022, 0023, 0024
--      en retirant « , nova_boost_staging_api » des GRANT (ce rôle n'existe que sur le staging)
--   4. fonctions venues du staging : nova_private.game_service, nova_app_store_stock,
--      nova_game_packs, nova_service_packs ; GRANT EXECUTE de list_active_services et
--      bootstrap_nova_user_profile à nova_boost_backend ; politique app_store_pack_costs_api_admin
--      et GRANT SELECT, UPDATE de app_store_pack_costs à nova_boost_api.
-- Vérification : empreinte du catalogue (tables, colonnes, fonctions, droits, politiques,
-- contraintes, index, déclencheurs) identique à celle du staging.

DO $$
DECLARE t text; n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'app_store_codes','app_store_packs','blood_strike_packs','crypto_scan_state','crypto_sweep_status','crypto_unrecognized',
    'fazercards_one_time_test_payments','fazercards_refills','freefire_packs','freefire_state','freefire_validate_guest_log',
    'game_id_guest_validate_log','internal_secrets','netflix_codes','netflix_pack_costs','netflix_packs','nintendo_codes',
    'nintendo_pack_costs','nintendo_packs','poppo_pack_costs','poppo_packs','poppo_player_checks','poppo_validate_requests',
    'pubg_pack_costs','pubg_packs','pubg_player_checks','pubg_validate_requests','settings','wallet_purchase_requests',
    'wallet_transfer_requests','app_store_pack_costs','assistant_requests','crypto_deposit_addresses','crypto_deposits',
    'freefire_pack_costs','freefire_player_checks','freefire_validate_log','push_subscriptions','used_images','used_transactions']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      IF n > 0 THEN RAISE EXCEPTION 'table % non vide (% lignes) : arrêt', t, n; END IF;
      EXECUTE format('DROP TABLE public.%I CASCADE', t);
    END IF;
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_nova_order_user_notification ON public.orders;
DROP TRIGGER IF EXISTS trg_nova_orders_hide_provider_name ON public.orders;
DROP TRIGGER IF EXISTS trg_nova_set_completed_at ON public.orders;
DROP TRIGGER IF EXISTS trg_nova_set_game_order_player_name ON public.orders;
DROP TRIGGER IF EXISTS trg_nova_sms_logs_guard_claimed ON public.sms_receipts;
DROP TRIGGER IF EXISTS trg_nova_referral_pay_bonus ON public.wallet_transactions;
DROP TRIGGER IF EXISTS trg_nova_wallet_user_notification ON public.wallet_transactions;
DROP TRIGGER IF EXISTS trg_nova_wallet_assign_public_code ON public.wallets;

DROP SEQUENCE IF EXISTS public.crypto_addr_idx_seq CASCADE;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (ARRAY[
    'nova_create_order_user_notification','nova_create_wallet_user_notification','nova_current_user_id','nova_is_admin',
    'nova_orders_hide_provider_name','nova_referral_pay_bonus','nova_set_completed_at','nova_set_game_order_player_name',
    'nova_sms_logs_guard_claimed','nova_wallet_assign_public_code',
    'nova_settings_get','nova_settings_set','nova_push_subscription_upsert','nova_push_subscription_delete','nova_my_push_subscriptions',
    'nova_assistant_request_allow','nova_crypto_address_get_or_create','nova_crypto_deposit_record','nova_game_validate_allow',
    'nova_game_player_check_record','nova_game_packs','nova_used_transaction_record','nova_used_image_record'])
  LOOP
    EXECUTE 'DROP FUNCTION ' || f::text;
  END LOOP;
END $$;
