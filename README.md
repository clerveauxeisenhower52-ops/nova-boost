# Nova Boost

Plateforme indépendante de services numériques. Le backend applicatif de Nova Boost utilise **Neon** et **Cloudflare Workers**. Supabase n'est pas utilisé par Nova Boost.

## Développement

```bash
npm install
npm run check
npm run build
```

## Architecture

- `src/main.js` : interface et Neon Auth.
- `src/api.js` : appels API authentifiés au Worker.
- `worker.js` : bundle du Worker API actuellement exécuté sur l'environnement staging, restauré dans le dépôt pour ne plus dépendre d'une version uniquement présente dans le tableau de bord Cloudflare.
- `wrangler.jsonc` : Worker principal, compatibilité Node, assets Vite et déclencheur Cron.
- `dist/` : interface construite par Vite et servie via le binding `ASSETS`.

## Environnements Neon Auth

- Build par défaut : branche Neon `main`.
- Build staging : l'action GitHub définit `VITE_NEON_AUTH_URL` sur la branche Neon `nova-auth-rls-test`.
- Le Worker staging conserve ses variables et secrets Cloudflare existants pendant le déploiement.

## Déploiement et sécurité

Les pull requests exécutent les contrôles et produisent un artefact de build. Après fusion dans `main`, le workflow déploie uniquement `nova-boost-staging`, jamais le Worker de production `nova-boost`.

Les opérations financières restent désactivées tant que les fournisseurs, les parcours de livraison, les secrets de production et les tests de bout en bout ne sont pas validés. Ne pas activer `FINANCIAL_OPS_ENABLED` pour contourner cette protection.

## À terminer

Le fichier `worker.js` est un bundle récupéré de l'environnement staging, pas encore la restauration des modules source d'origine. Les modules du Worker doivent être reconstitués et testés avant de considérer le backend comme entièrement maintenable. Le déploiement production nécessite une configuration dédiée et vérifiée des secrets Neon et fournisseurs.
