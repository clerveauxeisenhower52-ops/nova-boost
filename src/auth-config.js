// Adresse Neon Auth utilisée par les Workers. Chaque environnement la fixe via la variable
// NEON_AUTH_URL (wrangler.*.jsonc) ; à défaut, l'instance du staging est utilisée.
export const STAGING_AUTH_BASE_URL = 'https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth';

export function authUrls(env) {
  const base = String(env?.NEON_AUTH_URL || STAGING_AUTH_BASE_URL).replace(/\/+$/, '');
  return { base, origin: new URL(base).origin, jwks: `${base}/.well-known/jwks.json` };
}
