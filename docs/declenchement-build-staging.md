# Déclenchement du build staging — Nova Boost

Cette note documentaire déclenche un nouveau commit sur la branche de test afin que Cloudflare Workers Builds lance le premier build après vérification des réglages.

- Dépôt : `clerveauxeisenhower52-ops/nova-boost`
- Branche : `cashboost-inspired-app`
- Commande de build : `npm run build`
- Commande de déploiement : `npx wrangler deploy --config wrangler.staging.jsonc`
- Configuration : `wrangler.staging.jsonc`
- Worker visé : `nova-boost-staging`

Aucun fichier applicatif, code source, secret, paramètre de production ou donnée de portefeuille n'est modifié par cette note.
