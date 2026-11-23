// Adresse Neon Auth du navigateur.
// 1. VITE_NEON_AUTH_URL si fournie au build (voir .env.prod, npm run build:prod).
// 2. Sinon, selon le domaine : staging (nova-boost-staging, localhost) ou production (tout le reste,
//    y compris un futur domaine personnalisé). Un build lancé sans --mode prod ne peut donc plus
//    faire viser le staging par le site de production.
const PRODUCTION_AUTH_URL = 'https://ep-broad-smoke-bb3mb9zz.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth';
const STAGING_AUTH_URL = 'https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth';

const host = typeof location !== 'undefined' ? location.hostname : '';
const isStagingHost = /(^|[.-])nova-boost-staging[.-]|^localhost$|^127\.0\.0\.1$/.test(host);

export const AUTH_BASE_URL = import.meta.env.VITE_NEON_AUTH_URL
  || (isStagingHost ? STAGING_AUTH_URL : PRODUCTION_AUTH_URL);
