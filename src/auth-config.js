// Neon Auth must be explicitly configured per Worker environment.
// Never silently point a production Worker at the staging identity provider.
export function authUrls(env) {
  const configured = typeof env?.NEON_AUTH_URL === 'string' ? env.NEON_AUTH_URL.trim() : '';
  if (!configured) throw new Error('NEON_AUTH_URL is required for this Worker environment');

  let parsed;
  try {
    parsed = new URL(configured);
  } catch {
    throw new Error('NEON_AUTH_URL is invalid');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('NEON_AUTH_URL must be a clean HTTPS URL');
  }

  const base = configured.replace(/\\/+$/, '');
  return { base, origin: parsed.origin, jwks: `${base}/.well-known/jwks.json` };
}
