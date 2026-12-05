import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

// Prix des services USDT (Plasma One, Binance USDT, Pocket Option, Karta) depuis l'espace admin :
//   GET  /api/admin/pricing          → liste des réglages (taux, frais, paliers, minimum, maximum)
//   POST /api/admin/pricing/<code>   → enregistre les réglages d'un service
// Le rôle (owner ou admin) et les garde-fous (bornes, 2 décimales, paliers cohérents) sont vérifiés dans les fonctions SQL
// nova_admin_payout_configs / nova_admin_payout_config_set (migration 0049) ; chaque changement est noté dans audit_logs.
// Prix des packs (jeux et cartes cadeaux), migration 0050 :
//   GET  /api/admin/packs?service=<code>          → services qui ont des packs + packs du service (prix, état, coût fournisseur)
//   POST /api/admin/packs/<service>/<pack>        → { price_htg, active } : prix et affichage d'un pack
//   POST /api/admin/packs/<service>/adjust        → { pct } : tous les packs du service de +/- pct % (arrondi aux 5 HTG)

const SERVICE_RE = /^[a-z0-9_]{1,40}$/;
const PACK_RE = /^[a-z0-9_-]{1,64}$/i;
const PCT_RE = /^-?\d{1,3}(\.\d{1,2})?$/;
const NUM_RE = /^\d{1,6}(\.\d{1,2})?$/;
const MAX_BODY = 2048;
const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });
const FIELDS = ['rate_htg', 'fee_pct', 'min_fee_usdt', 'tier_from_usdt', 'tier_fee_pct', 'tier2_from_usdt', 'tier2_fee_pct', 'min_usdt', 'max_usdt'];
const OPTIONAL = new Set(['tier_from_usdt', 'tier_fee_pct', 'tier2_from_usdt', 'tier2_fee_pct']);

// Nombre positif à 2 décimales au plus (texte ou nombre), ou null pour un palier vide. undefined = invalide.
function num(v, optional) {
  if (v == null || v === '') return optional ? null : undefined;
  const s = String(v).trim().replace(',', '.');
  return NUM_RE.test(s) ? s : undefined;
}

export async function handlePricingApi(request, env) {
  const url = new URL(request.url);
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }
  if (!env.API_DATABASE_URL) return reply({ ok: false, status: 'backend_not_configured' }, 503);

  let build;
  const readBody = async () => {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return null;
    try { const b = JSON.parse(raw || '{}'); return b && typeof b === 'object' && !Array.isArray(b) ? b : null; } catch { return null; }
  };
  if (url.pathname === '/api/admin/packs' && request.method === 'GET') {
    const service = url.searchParams.get('service') || '';
    if (service && !SERVICE_RE.test(service)) return reply({ ok: false, status: 'invalid_input' }, 400);
    build = sql => sql`SELECT public.nova_admin_packs(${service}::text) AS r`;
  } else if (url.pathname.startsWith('/api/admin/packs/')) {
    const m = url.pathname.match(/^\/api\/admin\/packs\/([^/]+)\/([^/]+)$/);
    if (!m || request.method !== 'POST') return reply({ ok: false, status: 'not_found' }, 404);
    const [, service, pack] = m;
    if (!SERVICE_RE.test(service) || !PACK_RE.test(pack)) return reply({ ok: false, status: 'invalid_input' }, 400);
    const b = await readBody();
    if (!b) return reply({ ok: false, status: 'invalid_input' }, 400);
    if (pack === 'adjust') {
      const pct = String(b.pct ?? '').trim().replace(',', '.');
      if (!PCT_RE.test(pct)) return reply({ ok: false, status: 'invalid_input', field: 'pct' }, 400);
      build = sql => sql`SELECT public.nova_admin_packs_adjust(${service}::text, ${pct}::numeric) AS r`;
    } else {
      const price = num(b.price_htg, false);
      if (price === undefined) return reply({ ok: false, status: 'invalid_input', field: 'price_htg' }, 400);
      if (typeof b.active !== 'boolean') return reply({ ok: false, status: 'invalid_input' }, 400);
      build = sql => sql`SELECT public.nova_admin_pack_set(${service}::text, ${pack}::text, ${price}::numeric, ${b.active}::boolean) AS r`;
    }
  } else if (url.pathname === '/api/admin/pricing' && request.method === 'GET') {
    build = sql => sql`SELECT public.nova_admin_payout_configs() AS r`;
  } else {
    const m = url.pathname.match(/^\/api\/admin\/pricing\/([^/]+)$/);
    if (!m || request.method !== 'POST') return reply({ ok: false, status: 'not_found' }, 404);
    const code = m[1];
    if (!SERVICE_RE.test(code)) return reply({ ok: false, status: 'invalid_input' }, 400);
    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply({ ok: false, status: 'payload_too_large' }, 413);
    let b;
    try { b = JSON.parse(raw || '{}'); } catch { return reply({ ok: false, status: 'invalid_input' }, 400); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return reply({ ok: false, status: 'invalid_input' }, 400);
    const v = {};
    for (const f of FIELDS) {
      v[f] = num(b[f], OPTIONAL.has(f));
      if (v[f] === undefined) return reply({ ok: false, status: 'invalid_input', field: f }, 400);
    }
    build = sql => sql`SELECT public.nova_admin_payout_config_set(${code}::text, ${v.rate_htg}::numeric, ${v.fee_pct}::numeric,
      ${v.min_fee_usdt}::numeric, ${v.tier_from_usdt}::numeric, ${v.tier_fee_pct}::numeric, ${v.tier2_from_usdt}::numeric,
      ${v.tier2_fee_pct}::numeric, ${v.min_usdt}::numeric, ${v.max_usdt}::numeric) AS r`;
  }

  const sql = neon(env.API_DATABASE_URL);
  const [, , rows] = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  const r = rows?.[0]?.r;
  if (!r || typeof r !== 'object') return reply({ ok: false, status: 'server_error' }, 500);
  const status = r.ok ? 200 : r.status === 'forbidden' ? 403 : r.status === 'not_found' ? 404 : 400;
  return reply(r, status);
}
