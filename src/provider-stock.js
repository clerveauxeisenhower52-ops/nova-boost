// Stock fournisseur (FazerCards) pour Netflix et Nintendo : lecture publique du cache, synchronisation réservée aux admins.
// Lecture seule chez le fournisseur : aucun achat n'est jamais passé ici.
import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

const SERVICES = new Set(['netflix_card_usd', 'nintendo_eshop_usa']);
const json = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

const parseUsd = value => {
  const name = String(value || '');
  const match = name.match(/(?:\$|USD\s*)(\d+(?:\.\d{1,2})?)|((?:\d+(?:\.\d{1,2})?))\s*(?:USD|US\$)/i);
  return match ? Number(match[1] || match[2]) : null;
};

async function run(request, env) {
  if (!env.DATABASE_URL) return json({ ok: false, error: 'configuration_missing' }, 503);
  const sql = neon(env.DATABASE_URL);
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const service = url.searchParams.get('service') || '';
    if (!SERVICES.has(service)) return json({ ok: false, error: 'unknown_service' }, 400);
    const rows = await sql`SELECT pack_code, provider_stock, stock_checked_at, mapped FROM public.nova_provider_stock(${service})`;
    const packs = rows.map(r => ({
      pack_code: r.pack_code,
      stock: r.provider_stock == null ? null : Number(r.provider_stock),
      checked_at: r.stock_checked_at,
      mapped: Boolean(r.mapped)
    }));
    return json({ ok: true, cached: true, packs }, 200, { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' });
  }
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);

  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return json({ ok: false, error: error?.code || 'unauthenticated' }, error?.status || 401); }

  let body = {};
  try { body = await request.json(); } catch { /* corps vide accepté, service via l'URL */ }
  const service = String(body?.service || url.searchParams.get('service') || '');
  if (!SERVICES.has(service)) return json({ ok: false, error: 'unknown_service' }, 400);

  const claims = JSON.stringify({ sub: userId });
  const setClaims = () => sql`SELECT set_config('request.jwt.claims', ${claims}, true)`;

  // RLS : l'identité admin et la lecture doivent partager la même transaction.
  const [, admin, packs] = await sql.transaction([
    setClaims(),
    sql`SELECT public.is_active_admin() AS is_admin`,
    sql`SELECT pack_code, provider_category, usd_amount FROM public.provider_pack_stock WHERE service_code = ${service} ORDER BY usd_amount`
  ]);
  if (admin[0]?.is_admin !== true) return json({ ok: false, error: 'forbidden' }, 403);
  if (!packs.length) return json({ ok: false, error: 'no_packs_visible' }, 409);

  const key = env.FAZERCARDS_API_KEY;
  if (!key) return json({ ok: false, error: 'provider_configuration_missing' }, 503);

  const categories = [...new Set(packs.map(p => p.provider_category))];
  const offers = [];
  for (const category of categories) {
    let response;
    try {
      response = await fetch('https://api.fzr.cards/api/v2/giftcards/cards?category_id=' + encodeURIComponent(category), {
        headers: { 'X-API-Key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(12000)
      });
    } catch (error) {
      throw new Error(`fazercards_${error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network'}`);
    }
    let payload;
    try { payload = await response.json(); } catch { throw new Error(`fazercards_invalid_json_http_${response.status}`); }
    if (!response.ok || payload?.ok === false) throw new Error(`fazercards_http_${response.status}`);
    if (!Array.isArray(payload.offers)) return json({ ok: false, error: 'provider_offers_invalid' }, 502);
    for (const offer of payload.offers) offers.push({ ...offer, __category: category });
  }

  const updates = [];
  const unmapped = [];
  for (const pack of packs) {
    const candidates = offers.filter(o => o.__category === pack.provider_category && o.card_id && parseUsd(o.name) === Number(pack.usd_amount));
    if (candidates.length !== 1) { unmapped.push(pack.pack_code); continue; }
    const raw = candidates[0].stock;
    const stock = raw == null || raw === '' ? null : Number.isFinite(Number(raw)) ? Math.max(0, Math.floor(Number(raw))) : null;
    updates.push({ pack_code: pack.pack_code, offer: String(candidates[0].card_id), stock });
  }
  if (unmapped.length) return json({ ok: false, error: 'offer_mapping_incomplete', unmapped }, 409);

  const checkedAt = new Date().toISOString();
  await sql.transaction([
    setClaims(),
    ...updates.map(u => sql`UPDATE public.provider_pack_stock
      SET provider_offer_id = ${u.offer}, provider_stock = ${u.stock}, stock_checked_at = ${checkedAt}, updated_at = now()
      WHERE service_code = ${service} AND pack_code = ${u.pack_code}`)
  ]);
  return json({ ok: true, service, mapped_packs: updates.length, checked_at: checkedAt, packs: updates.map(({ pack_code, stock }) => ({ pack_code, stock })) });
}

export async function handleProviderStock(request, env) {
  try { return await run(request, env); }
  catch (error) {
    const message = String(error?.message || 'unknown').slice(0, 180);
    const diagnostic = /^fazercards_/.test(message) ? message : /timeout|abort/i.test(message) ? 'neon_or_database_timeout' : 'neon_database_error';
    console.error('Provider stock diagnostic:', JSON.stringify({ diagnostic, error_name: String(error?.name || 'Error').slice(0, 60), error_code: String(error?.code || '').slice(0, 40), message }));
    return json({ ok: false, error: diagnostic }, diagnostic.startsWith('fazercards_') ? 502 : 503);
  }
}
