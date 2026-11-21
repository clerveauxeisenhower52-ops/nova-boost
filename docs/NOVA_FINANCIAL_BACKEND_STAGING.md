# Nova Boost - backend financier (staging Neon)

Branche Neon : `nova-auth-rls-test` uniquement. Aucune operation reelle, aucun secret, aucune donnee Cash Boost copiee (seuls schemas et logique metier ont ete lus).

## Etat
| Element | Etat |
|---|---|
| Catalogue public actif (`list_active_services`) | Migre, teste cote SQL |
| Webhook `user.created` -> profil + portefeuille a 0 | Verifie (2 comptes de test), delai observe ~12 min |
| PIN (definir, verifier, changer, verrou, autorisation a usage unique) | Migre et teste |
| Achat sur solde idempotent | Migre et teste (SQL) |
| Approbation d'un depot (admin finance/owner) | Migre et teste (SQL) |
| Remboursement idempotent | Migre et teste (SQL) |
| Transferts internes, retraits, Gift Codes | NON migres |
| Routes HTTP du Worker vers ces fonctions | NON creees |
| Depots MonCash/NatCash/USDT automatiques, fournisseurs, notifications | NON migres |

## Ordre d'application (staging)
1. `db/migrations/0004_wallet_pin_and_ledger_schema.sql`
2. `migrations/20261120_harden_financial_functions.sql` (definit les 7 fonctions `nova_*`, avec controle `current_auth_user_id() = p_user`)
3. `db/migrations/0005_financial_function_grants.sql`

## Modele de securite
- Les fonctions sont `SECURITY DEFINER`, `search_path` fige, executables uniquement par `nova_boost_api` (role sans login, a utiliser par un futur Worker backend).
- Le Worker doit, dans la meme transaction, poser `request.jwt.claims` avec le `sub` verifie du JWT Neon Auth avant d'appeler une fonction. Sans claims ou avec un autre `sub`, la fonction renvoie `unauthenticated`.
- `nova_boost_app` : SELECT seulement, RLS par utilisateur. Aucun acces aux tables PIN. `nova_boost_webhook` : uniquement `bootstrap_nova_user_profile` et `list_active_services`.
- Idempotence : cle `(user_id, request_id, operation_type)` + index uniques partiels : un debit et un remboursement par commande.
- Verrous : `SELECT ... FOR UPDATE` sur le portefeuille et sur les identifiants PIN, remboursement protege par `order_refund_claims` (unique par commande).
- Un rejeu de la meme requete ne consomme pas l'autorisation PIN ; un echec metier (solde, service) non plus.

## Differences avec Cash Boost
- Devise : Nova Boost est en USD (`balance_usd`, contrainte `currency = 'USD'`), Cash Boost en HTG. Decision a confirmer.
- Auth : `auth.uid()` Supabase remplace par `current_auth_user_id()` (claim JWT `sub`) ; la recuperation du PIN par OTP Supabase n'est pas reprise.
- `pg_net` / `pg_cron` / triggers de livraison ne sont pas repris : la livraison fournisseur sera pilotee par Workers (cron/queues).
- Ecart connu : le depot Cash Boost ne contient pas le schema de base ; lu depuis le projet Supabase source en lecture seule.

## Tests reels executes (transactions annulees, utilisateurs fictifs)
PIN invalide / defini / deja defini ; verrou au 5e echec puis expiration ; usurpation d'identite (claims d'un autre utilisateur) refusee ; absence de JWT refusee ; approbation par non-admin refusee ; depot idempotent ; achat idempotent (rejeu = `duplicate`) ; autorisation PIN a usage unique ; solde insuffisant ; service inactif ; montant hors plage / negatif / plus de 2 decimales ; remboursement refuse hors statut failed/cancelled, puis unique ; solde final = somme du ledger ; index anti double debit / double remboursement ; solde negatif bloque ; isolation RLS entre deux utilisateurs ; ecriture directe sur portefeuille/transactions refusee pour `nova_boost_app`.

## Non teste
- Concurrence reelle (appels simultanes) : protections presentes (verrous, index uniques) mais non exercees en parallele.
- Routes HTTP, parcours interface mobile, inscription/connexion dans un navigateur.
- Role `nova_boost_webhook` depuis le Worker (droits verifies par ACL, pas par appel).
