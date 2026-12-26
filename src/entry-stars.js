// Enveloppe d'entry-fow.js pour Telegram Stars.
// Activation à la publication (wrangler.jsonc) : "main": "src/entry-stars.js", STARS_AUTOFULFIL = "true",
// après avoir exécuté sql/telegram-stars.sql.
//   GET  /api/stars/check?username=…  → « Compte trouvé » (page publique t.me, ne bloque pas l'achat)
//   POST /api/stars/order             → achat avec autorisation PIN ; le prix est calculé en base
import { neon } from '@neondatabase/serverless';
import { PAYOUT_CRON } from './entry.js';
import fow from './entry-fow.js';
import { verifyBearer } from './api.js';
import { checkTelegramUser, cleanUsername, isUsername, sweepStars, MIN_STARS, MAX_STARS } from './telegram-stars.js';
import { shouldRunSweep, touchWake } from './wake-gate.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HTTP = { unauthenticated: 401, insufficient_funds: 402, pin_required: 403, service_unavailable: 404, wallet_missing: 404, wallet_frozen: 423 };
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function handleStarsApi(request, env) {
  const url = new URL(request.url);
  const check = url.pathname === '/api/stars/check' && request.method === 'GET';
  const order = url.pathname === '/api/stars/order' && request.method === 'POST';
  if (!check && !order) return reply({ ok: false, status: 'not_found' }, 404);
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }

  if (check) return reply({ ok: true, account: await checkTelegramUser(url.searchParams.get('username')) });

  if (env.FINANCIAL_OPS_ENABLED !== 'true') return reply({ ok: false, status: 'operations_disabled' }, 503);
  const databaseUrl = env.API_DATABASE_URL || env.DATABASE_URL;
  if (!databaseUrl) return reply({ ok: false, status: 'backend_not_configured' }, 503);
  const raw = await request.text();
  if (raw.length > 1024) return reply({ ok: false, status: 'payload_too_large' }, 413);
  let b;
  try { b = JSON.parse(raw); } catch { return reply({ ok: false, status: 'invalid_json' }, 400); }
  const username = cleanUsername(b?.username);
  const quantity = b?.quantity;
  if (!UUID_RE.test(b?.request_id || '') || !UUID_RE.test(b?.pin_authorization || '') || !isUsername(username)
      || !Number.isInteger(quantity) || quantity < MIN_STARS || quantity > MAX_STARS) {
    return reply({ ok: false, status: 'invalid_input' }, 400);
  }
  const sql = neon(databaseUrl);
  const [, , rows] = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    sql`SELECT public.nova_stars_purchase(${userId}::uuid, ${b.request_id}::uuid, ${username}::text, ${quantity}::int, ${b.pin_authorization}::uuid) AS r`
  ]);
  const r = rows?.[0]?.r;
  if (!r) return reply({ ok: false, status: 'server_error' }, 500);
  return reply(r, r.ok ? 200 : HTTP[r.status] || 400);
}

async function sweep(env) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (env.STARS_AUTOFULFIL !== 'true' || !env.FOWGAME_API_KEY || !url) return;
  if (!(await shouldRunSweep(env, 'stars'))) return;
  const r = await sweepStars(env, neon(url));
  if (r.processed) console.log('Telegram Stars :', JSON.stringify(r));
}

export default {
  ...fow,
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/api/stars/')) {
      if (request.method === 'POST') ctx.waitUntil(touchWake(env));
      try { return await handleStarsApi(request, env); }
      catch (error) { console.error('Telegram Stars route échouée :', error?.message || error); return reply({ ok: false, status: 'server_error' }, 500); }
    }
    return fow.fetch(request, env, ctx);
  },
  async scheduled(event, env, ctx) {
    if (event.cron !== PAYOUT_CRON) ctx.waitUntil(sweep(env).catch(e => console.error('Telegram Stars échoué :', e?.message || e)));
    return fow.scheduled(event, env, ctx);
  }
};
