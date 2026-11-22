-- Rôles de connexion de la production Nova Boost (à exécuter AVANT 0000_production_baseline.sql,
-- en tant que nova_boost_owner). Les mots de passe sont fournis par psql (-v) et ne sont jamais versionnés :
--   psql "$OWNER_URL" -v ON_ERROR_STOP=1 -v webhook_pw="..." -v backend_pw="..." -v api_pw="..." -f roles_production.sql
-- Ces rôles ne sont PAS membres de neon_superuser (création SQL, pas via la console Neon).
\set ON_ERROR_STOP 1
CREATE ROLE nova_boost_webhook LOGIN PASSWORD :'webhook_pw' CONNECTION LIMIT 50; -- DATABASE_URL (catalogue, statistiques, création de profil)
CREATE ROLE nova_boost_backend LOGIN PASSWORD :'backend_pw' CONNECTION LIMIT 20; -- BACKEND_DATABASE_URL (livraison Blood Strike)
CREATE ROLE nova_boost_prod_api LOGIN PASSWORD :'api_pw' CONNECTION LIMIT 100;  -- API_DATABASE_URL (routes authentifiées)
