// Adresse Neon Auth du navigateur, fixée au moment du build (VITE_NEON_AUTH_URL, voir .env.prod).
// Sans variable, le build vise le staging.
export const AUTH_BASE_URL = import.meta.env.VITE_NEON_AUTH_URL
  || 'https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth';
