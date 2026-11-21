# Déploiement du staging (Nova Boost)

Le Worker `nova-boost-staging` est déployé par Cloudflare Workers Builds (sans GitHub Actions).

- Dépôt : `nova-boost`, branche : `cashboost-inspired-app`
- Build : `npm run build`
- Déploiement : `npx wrangler deploy --config wrangler.staging.jsonc`

Chaque commit sur la branche déclenche un build. Les secrets et variables du Worker restent gérés dans Cloudflare (Settings, Variables and secrets).
