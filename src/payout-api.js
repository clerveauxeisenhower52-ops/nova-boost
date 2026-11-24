import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

// Routes Plasma One pour un client connecté (lecture seule, ne déplacent pas d'argent) :
//   GET /api/payout/config?service=plasma_one  → taux HTG par USDT, minimum et maximum par commande
//   GET /api/payout/status?order=<uuid>        → suivi de l'envoi USDT d'une commande du client
// L'achat lui-même passe par /api/purchase (nova_wallet_purchase, prix recalculé côté serveur).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SERVICE_RE = /^[a-z0-9_]{1,40}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });

export async function handlePayoutApi(request, env) {
  if (request.method !== 'GET') return reply({ ok: false, status: 'not_found' }, 404);
  const url = new URL(request.url);
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }
  if (!env.API_DATABASE_URL) return reply({ ok: false, status: 'backend_not_configured' }, 503);
  let build;
  if (url.pathname === '/api/payout/config') {
    const service = url.searchParams.get('service') || '';
    if (!SERVICE_RE.test(service)) return reply({ ok: false, status: 'invalid_input' }, 400);
    build = sql => sql`SELECT public.nova_payout_config(${service}::text) AS r`;
  } else if (url.pathname === '/api/payout/status') {
    const order = url.searchParams.get('order') || '';
    if (!UUID_RE.test(order)) return reply({ ok: false, status: 'invalid_input' }, 400);
    build = sql => sql`SELECT public.nova_my_payout(${order}::uuid) AS r`;
  } else return reply({ ok: false, status: 'not_found' }, 404);
  const sql = neon(env.API_DATABASE_URL);
  const [, , rows] = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  const r = rows?.[0]?.r;
  if (!r || typeof r !== 'object') return reply({ ok: false, status: 'server_error' }, 500);
  return reply(r, r.ok ? 200 : r.status === 'not_found' ? 404 : 400);
}
