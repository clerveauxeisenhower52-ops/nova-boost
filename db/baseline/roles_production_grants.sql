-- À exécuter APRÈS 0000_production_baseline.sql : le rôle de l'API peut endosser nova_boost_api
-- (SET LOCAL ROLE dans src/api.js) et nova_boost_app (lecture sous RLS). Rien d'autre.
GRANT nova_boost_api, nova_boost_app TO nova_boost_prod_api;
