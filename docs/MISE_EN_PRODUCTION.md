# Mise en production de Nova Boost

État au 22/11/2026. Aucune donnée client n'existe encore en production.

## Déjà fait

- Neon Auth activé sur la branche principale `br-hidden-recipe-bb68ficy` (base `nova_boost`) :
  `https://ep-broad-smoke-bb3mb9zz.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth`.
- Schéma de référence `db/baseline/` validé deux fois sur des branches jetables issues de la principale :
  structure identique au staging, tests `0017_parity_tests.sql` et `concurrency_purchase.sh` réussis,
  droits vérifiés (le webhook ne lit aucune table, le backend n'exécute que ses fonctions).
- Code : l'adresse Neon Auth n'est plus écrite en dur. Workers : variable `NEON_AUTH_URL`.
  Navigateur : `VITE_NEON_AUTH_URL` (fichier `.env.prod`, `npm run build:prod`).
- `wrangler.jsonc` (Worker `nova-boost`) : interrupteurs financiers fermés
  (`DEPOSITS_ENABLED`, `FINANCIAL_OPS_ENABLED`, `BLOODSTRIKE_AUTOFULFIL` à `false`).

## Réalisé le 22/11/2026 (accord du propriétaire)

- Base principale : rôles, schéma de référence, catalogue (11 services, 96 packs) et droits appliqués ;
  structure vérifiée identique au staging. Aucun profil client.
- Neon Auth (principale) : origine `https://nova-boost.cashboost0.workers.dev`, localhost refusé,
  e-mail/mot de passe et Google, webhook `user.created` vers le Worker de production.
- Worker `nova-boost` : version `16e20597-5345-4a9a-a548-ced293254e58`, secrets `DATABASE_URL`,
  `API_DATABASE_URL`, `BACKEND_DATABASE_URL`, `SMS_WEBHOOK_SECRET`. Version précédente (retour arrière) :
  `5fdd2731-9e56-4cd0-b63e-cc26b514c921`.
- Vérifié : inscription → profil et portefeuille créés par le webhook, connexion dans l'interface, portefeuille,
  parrainage, commandes ; achats et dépôts renvoient `operations_disabled` ; jeton falsifié, SMS sans secret
  et webhook non signé refusés. Comptes de test supprimés ensuite.

## Étapes d'origine

1. Base principale, en tant que `nova_boost_owner`, avec une connexion directe (sans `-pooler`) :
   `roles_production.sql`, puis `0000_production_baseline.sql`, `0001_reference_catalogue.sql` et `roles_production_grants.sql`.
2. Neon Auth (branche principale) : origine approuvée `https://nova-boost.cashboost0.workers.dev`
   (puis le domaine définitif), e-mail et mot de passe, Google, webhook `user.created` vers
   `https://nova-boost.cashboost0.workers.dev/api/neon-auth/webhook`.
3. Secrets du Worker `nova-boost` : `DATABASE_URL` (nova_boost_webhook), `API_DATABASE_URL`
   (nova_boost_prod_api), `BACKEND_DATABASE_URL` (nova_boost_backend), `SMS_WEBHOOK_SECRET` (nouveau, différent du staging).
4. Déploiement : `npm run build:prod && npx wrangler deploy -c wrangler.jsonc`. Cela remplace l'ancienne page
   actuellement servie par `nova-boost.cashboost0.workers.dev`.
5. Le propriétaire crée son compte sur la production, puis on l'inscrit dans `admin_users` (rôle `owner`).
6. Domaine personnalisé sur Cloudflare (DNS, HTTPS, WAF, limitation de débit sur `/api/*`).
7. Ouverture des dépôts puis des achats, après un test réel de faible montant validé par le propriétaire.
