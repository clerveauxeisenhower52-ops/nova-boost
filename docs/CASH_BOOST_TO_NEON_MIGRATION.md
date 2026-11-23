# Nova Boost — Portage complet de Cash Boost vers Neon

## Règles de migration
- Source fonctionnelle de référence : `clerveauxeisenhower52-ops/cash-boost-site`, branche `main`.
- Cible : `clerveauxeisenhower52-ops/nova-boost`, branche `cashboost-inspired-app`.
- Base cible : Neon PostgreSQL 17, branche Neon `nova-auth-rls-test` uniquement.
- Ne jamais copier les données clients, utilisateurs, reçus, secrets, clés API ou clés privées de Cash Boost.
- Ne jamais exécuter de recharge, achat, transfert, remboursement, payout ou transaction blockchain pendant le portage.
- Ne jamais modifier le dépôt/branche de production Cash Boost, la branche `main` de Nova Boost, ni la branche Neon principale.

## État constaté le 2026-11-20
### Application Cash Boost
- Le site est une application HTML/CSS/JavaScript vanilla, avec notamment `index.html`, `app.js`, `api.js`, `portefeuille.js`, `commandes.js`, `compte.js`, `profil.js`, `pin.js`, `gift-codes.js` et `parrainage.js`.
- `api.js` est une couche d'abstraction prévue pour migrer progressivement de Supabase à Neon. Le backend par défaut reste Supabase et la plupart des méthodes Neon sont encore des refus explicites « pas encore disponible ». Ne pas prendre ce fichier pour une migration Neon terminée.
- Le client appelle des fonctions métier pour les achats, les dépôts, les transferts, le PIN, les commandes, les reçus, les codes, les notifications, les stocks et les paiements crypto.
- Le HTML charge directement Supabase JS en production. Le mode Neon n'est activé que sur l'hôte de prévisualisation dédié Cash Boost; ce mécanisme ne doit pas être repris tel quel pour Nova Boost.

### Supabase source
- Projet source `cash-boost`, ref `ljddntmrcarbwfiqvyor`.
- Environ 80 migrations enregistrées dans Supabase (inventaire retourné : 80 entrées), plus de 30 Edge Functions actives.
- Tables centrales repérées : `profiles`, `orders`, `wallets`, `wallet_transactions`, `services`, `settings`, `push_subscriptions`, `wallet_purchase_requests`, `wallet_transfer_requests`, `wallet_pin_authorizations`, `crypto_deposits`, `crypto_unrecognized`, tables de packs/codes de jeux et cartes cadeaux, notifications, referrals, audit et anti-fraude.
- Fonctions Edge repérées : validations et top-ups Free Fire/PUBG/Blood Strike/Poppo/Nintendo/Netflix/App Store, vérification de reçus, scan de dépôts crypto, génération d'adresses, notifications, rapprochement des payouts et fournisseurs.
- Les tables source contiennent des données réelles. Seuls schémas, contraintes, politiques et logique métier peuvent être adaptés; aucune ligne métier ne doit être copiée.

### Neon cible
- Le staging Neon `nova-auth-rls-test` possède déjà une base de 12 tables principales et RLS activé sur ces tables.
- Neon Auth Better Auth est configuré sur cette branche. Le webhook `user.created` appelle le Worker Cloudflare séparé `nova-boost-auth-hook`, qui initialise un profil et un portefeuille à zéro.
- Le Worker webhook est déployé, mais aucun vrai signup de test n'a encore validé la chaîne complète.
- L'app Nova Boost actuelle est une maquette UI Vite/vanilla et utilise Neon Auth côté client. Les fonctions métier portefeuille/commandes sont encore des placeholders; elle n'est pas prête pour la production.

## Ordre de portage obligatoire
1. **Inventaire complet** : extraire le SQL réel de chaque migration et les sources de toutes les Edge Functions; classer dépendances, secrets, cron, stockage, fournisseurs et tables.
2. **Modèle de données Neon** : adapter les tables, types, contraintes, index, RLS et rôles à Neon; conserver l'isolation par utilisateur et un chemin backend privilégié. Pas de copie des données.
3. **Authentification et profils** : valider signup/login/logout, webhook, profil, portefeuille initial à zéro et récupération de session.
4. **Lecture client** : services/catalogue, paramètres publics, packs, portefeuille, transactions, commandes, notifications, historique et codes.
5. **Actions financières** : PIN à usage unique, achats idempotents, dépôt, transfert, remboursement et verrouillage des payouts. Implémenter et tester en staging uniquement, sans appel fournisseur ni transfert réel.
6. **Services et fournisseurs** : validation joueurs, commandes, stock, livraison, cartes cadeaux, crypto, reçus et notifications; secrets exclusivement côté serveur.
7. **Administration et exploitation** : rôles admin, audit logs, alertes, rapprochement, tâches planifiées, stockage de reçus et monitoring.
8. **Tests** : tests d'isolation RLS, autorisations, idempotence, concurrence, erreurs, doubles webhooks, rollback et parcours UI mobile.
9. **Bascule** : interdite tant que tous les tests critiques et la validation explicite de l'utilisateur ne sont pas terminés.

## Points de sécurité issus de l'audit Supabase
- Les advisors ont signalé de nombreuses fonctions `SECURITY DEFINER` accessibles au rôle `authenticated`; leurs droits EXECUTE doivent être revus individuellement selon le contrat d'appel et le contrôle PIN, et non copiés à l'identique.
- Protection contre les mots de passe compromis désactivée sur Supabase.
- Quelques clés étrangères sans index et quelques politiques RLS à optimiser.
- Les alertes sont des éléments à analyser, pas une preuve automatique de vulnérabilité exploitable.

## Critères de fin
- Toutes les fonctionnalités utilisées par le site source ont un équivalent Neon identifié, implémenté et testé, ou sont explicitement déclarées non portées avec justification.
- Aucun appel client ne peut modifier directement le solde, créer un achat payé, changer le statut de commande ou déclencher un payout.
- Chaque opération financière a validation serveur, idempotence, transaction atomique, journal d'audit et tests de concurrence.
- La production Cash Boost et les données source restent inchangées.
