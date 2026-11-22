# Schéma de référence (base neuve)

Les migrations `db/migrations/0001` à `0018` décrivent l'historique du staging, mais elles ne se
rejouent pas sur une base vide (certaines fonctions avaient été créées directement sur le staging).
Pour une base neuve, comme la branche Neon principale de production, on utilise donc :

1. Neon Auth provisionné sur la branche (schéma `neon_auth`).
2. `roles_production.sql` : rôles de connexion, avec des mots de passe générés et passés par `psql -v`.
3. `0000_production_baseline.sql` : structure complète (tables, RLS, fonctions, droits), identique au staging après la migration 0018.
4. `0001_reference_catalogue.sql` : catalogue (services, packs, coûts Blood Strike), sans aucune donnée utilisateur.
5. `roles_production_grants.sql`.

Validation (22/11/2026, branche jetable issue de la principale) : structure identique au staging,
`db/tests/0017_parity_tests.sql` et `db/tests/concurrency_purchase.sh` réussis.

Les prochaines évolutions continuent sous forme de migrations numérotées (`db/migrations/0019_...`),
à appliquer au staging puis à la production.
