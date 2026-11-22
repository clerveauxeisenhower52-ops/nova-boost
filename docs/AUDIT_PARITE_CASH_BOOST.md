# Audit de parité Cash Boost → Nova Boost (21 novembre 2026)

Référence analysée : dépôts `cash-boost-site` et `cash-boost-functions`, schéma du projet Neon `cash-boost-test` (lecture du schéma uniquement, aucune donnée client copiée).
Cible : Nova Boost, branche Git `cashboost-inspired-app`, Neon projet `patient-butterfly-48000057`, branche `nova-auth-rls-test` (staging), Worker Cloudflare `nova-boost-staging`.

## Architecture retenue

| Couche | Nova Boost | Remarque |
|---|---|---|
| Base de données | Neon uniquement (PostgreSQL 17, base `nova_boost`) | Aucune dépendance Supabase dans le code (`grep` : mentions uniquement dans la documentation de migration) |
| Authentification | Neon Auth (JWT EdDSA, JWKS) | Vérification de signature, expiration, `sub` et émetteur (`iss`) dans le Worker |
| Logique métier | Fonctions SQL `SECURITY DEFINER` `nova_*` | Chaque fonction revérifie `current_auth_user_id() = p_user` |
| Hébergement / API | Cloudflare Workers + Assets | Cron chaque minute (Blood Strike, inactif sans configuration) |
| Rôles Postgres | `nova_boost_api` (EXECUTE seulement), `nova_boost_app` (SELECT + RLS), `nova_boost_webhook` (création de profil, catalogue et stats publiques) | Plus aucune lecture directe de table pour le rôle webhook |

## Fonctionnalités : état de parité

| Fonctionnalité Cash Boost | Nova Boost | Détail |
|---|---|---|
| Inscription / connexion | Fait | Neon Auth + webhook `user.created` → profil + portefeuille |
| Portefeuille HTG, code public | Fait | `NB-XXXX` |
| PIN 4 chiffres (création, vérification, changement, blocage) | Fait | Autorisation PIN à usage unique |
| Dépôt MonCash / NatCash par SMS | Fait | Montant lu côté serveur, code utilisable une seule fois, limitation des essais |
| Demande de paiement manuelle + validation admin | Fait | |
| Achat de packs (prix serveur) | Fait | Faille corrigée en 0017 (voir sécurité) |
| Blood Strike (vérification ID joueur + livraison FazerCards) | Fait, livraison automatique désactivée | `BLOODSTRIKE_AUTOFULFIL` non activé |
| Transfert interne, retrait | Fait | Derrière `FINANCIAL_OPS_ENABLED` (désactivé en staging) |
| Gift Codes (livraison admin) | Fait | |
| Notifications internes | Fait | |
| Espace admin (vue, file, remboursement, statuts) | Fait | |
| Parrainage | Ajouté (0017) | Code `NOVA` + 6 caractères, bonus 0,5 % par dépôt crédité, idempotent, refus : propre code, croisé, après premier dépôt |
| Avis sur commande livrée | Ajouté (0017) | Note 1–5, commentaire ≤ 300, un avis par commande, nom masqué |
| Statistiques publiques (livrées, note, avis récents) | Ajouté (0017) | `GET /api/public/stats`, bloc « Ils nous font confiance » sur l'accueil (masqué tant qu'il n'y a aucune donnée) |
| Remboursement automatique (commande échouée/annulée) | Ajouté (0017) | Dans la même transaction que le changement de statut |
| Free Fire / PUBG / Poppo : validation joueur et livraison fournisseur | Non porté | Services inactifs ; nécessite clés et contrats fournisseurs, et dépense de l'argent réel en test |
| Netflix / Apple / Nintendo : codes fournisseur automatiques | Partiel | Livraison manuelle par l'admin |
| Dépôts crypto USDT (adresses, scan, sweep, paiements) | Non porté | Gestion de clés privées : à concevoir séparément (KMS), hors périmètre sans transfert réel |
| Notifications push (Web Push) | Non porté | Nécessite clés VAPID et consentement |
| Récupération du PIN par e-mail | Non porté | Nécessite un fournisseur d'e-mail configuré |
| Passkeys / biométrie | Non porté | Plugin Neon Auth à activer et tester sur appareil réel |
| Vérification de reçus par image | Non porté | Remplacé par le dépôt SMS vérifié côté serveur |

## Sécurité : constats et corrections

1. **Contournement du prix des packs (critique, corrigé)** : `nova_wallet_purchase` faisait confiance à la variable de session `nova.pack_purchase`, que l'appelant pouvait poser lui-même pour acheter un service à packs au montant de son choix. Le cœur de l'achat est maintenant `nova_private.wallet_purchase_core` (aucun droit EXECUTE externe) avec un paramètre explicite. Test : la tentative renvoie `pack_required`.
2. **Moindre privilège (corrigé)** : une règle de privilèges par défaut accordait la lecture de toute nouvelle table au rôle webhook (SMS bruts, Gift Codes, notifications…). Règle supprimée (0018) et droits retirés. Le RLS bloquait déjà les lignes, mais le rôle n'a plus aucun accès direct.
3. **Fonctions exécutables par PUBLIC** : retrait sur les fonctions de déclencheur et `is_active_admin`.
4. **JWT** : ajout du contrôle de l'émetteur. Jeton falsifié → `401 bad_signature` (vérifié sur staging).
5. **Toutes les tables publiques ont le RLS activé** ; toutes les fonctions `SECURITY DEFINER` fixent `search_path`.
6. **Point restant** : le rôle `nova_boost_backend` est encore membre de `nova_boost_api`. Il n'est utilisé que par le balayage Blood Strike (inactif). À retirer avant d'activer la livraison automatique.
7. **GitHub Actions** bloqué par la facturation du compte GitHub : le déploiement staging se fait avec wrangler et un jeton Cloudflare temporaire (supprimé après usage).

## Tests réalisés

- Branche Neon jetable `audit-0017-test` (créée depuis le staging puis supprimée) : `db/tests/0017_parity_tests.sql`, utilisateurs fictifs, reçus SMS fictifs.
  - Parrainage : format du code, refus du propre code, de l'usurpation (`unauthenticated`), du code inconnu, du double parrainage, du parrainage croisé ; bonus de 15 HTG pour 3 000 HTG déposés ; rejeu du même SMS refusé.
  - Achat de pack avec PIN, réutilisation d'une autorisation PIN refusée, remboursement automatique à l'échec, second remboursement refusé (`already_refunded`).
  - Avis : refus sur commande non livrée, sur la commande d'un autre, note invalide, commentaire trop long, doublon.
  - Grand livre : solde = somme des mouvements pour chaque portefeuille, aucun écart.
- `db/tests/concurrency_purchase.sh` : 10 achats simultanés → exactement 2 réussis (solde suffisant pour 2), aucun solde négatif ; 5 requêtes simultanées avec le même `request_id` → un seul débit.
- Staging (https://nova-boost-staging.cashboost0.workers.dev) : compte de test créé via Neon Auth, `/api/wallet`, `/api/referral`, `/api/orders`, `/api/reviews`, `/api/public/stats` vérifiés ; `/api/purchase` renvoie `operations_disabled` ; interface Parrainage vérifiée dans le navigateur (lien `?ref=` mémorisé et prérempli).
- Aucun transfert financier réel ; aucun appel fournisseur payant.

## Mise en production (à faire après validation)

1. Appliquer dans l'ordre les migrations `db/migrations/*.sql` sur la branche Neon principale (actuellement vide), puis vérifier avec les tests sur une branche jetable issue de la principale.
2. Configurer les secrets du Worker de production (`API_DATABASE_URL`, `DATABASE_URL`, `SMS_WEBHOOK_SECRET`) et les domaines approuvés Neon Auth.
3. Activer `FINANCIAL_OPS_ENABLED` seulement après un test réel de faible montant validé par le propriétaire.
4. Ajouter un domaine personnalisé dans Cloudflare (DNS, HTTPS, règles WAF et limitation de débit sur `/api/*`) : aucune zone n'existe encore sur le compte.
