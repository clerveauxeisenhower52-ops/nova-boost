# Déploiement staging

Ce fichier documente le déclenchement du déploiement isolé de Nova Boost.

- Branche : `cashboost-inspired-app`
- Configuration : `wrangler.staging.jsonc`
- Build : `npm run build`
- Vérification : `npm run check`
- Cible Cloudflare : `nova-boost-staging`

Le workflow `.github/workflows/deploy-staging.yml` se déclenche sur les nouveaux commits de cette branche. Le déploiement staging conserve les paramètres financiers désactivés (`DEPOSITS_ENABLED=false`, `FINANCIAL_OPS_ENABLED=false`).
