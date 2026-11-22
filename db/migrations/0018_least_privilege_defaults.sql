-- Nova Boost 0018 : moindre privilège (audit du 2026-11-21).
-- Une règle de privilèges par défaut accordait SELECT au rôle nova_boost_webhook sur toute nouvelle
-- table du schéma public : c'est l'origine des lectures superflues retirées en 0017. On la supprime
-- et on retire les droits hérités sur les tables créées en 0017.
BEGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE nova_boost_owner IN SCHEMA public REVOKE SELECT ON TABLES FROM nova_boost_webhook;
REVOKE ALL ON public.referral_codes, public.referrals, public.referral_bonuses, public.order_reviews FROM nova_boost_webhook;
-- Les fonctions de déclencheur et l'aide RLS ne doivent pas être exécutables par PUBLIC.
REVOKE EXECUTE ON FUNCTION public.wallet_assign_public_code() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wallet_tx_notify() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_active_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO nova_boost_app, nova_boost_api;
COMMIT;
