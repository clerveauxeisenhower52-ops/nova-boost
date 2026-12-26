import { neon } from '@neondatabase/serverless';

// Blood Strike (Nova Boost) : vérification de l'ID joueur et livraison automatique.
// Porté des fonctions Supabase bloodstrike-validate (Shop2Topup) et blood-strike-topup (FazerCards) de Cash Boost.
// - La vérification est appelée par l'utilisateur connecté (route /api/bloodstrike/validate dans api.js).
// - La livraison est un balayage (cron + Worker) qui lit les commandes via les fonctions SQL nova_bs_* du rôle
//   nova_boost_backend (secret DATABASE_URL). Elle reste inactive tant que BLOODSTRIKE_AUTOFULFIL !== 'true'.

const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX_DRIFT = 1.15; // tolérance sur le prix fournisseur par rapport au coût enregistré
const PLAYER_RE = /^[0-9]{5,20}$/;
const FAIL_STATUSES = new Set(['failed', 'failure', 'canceled', 'cancelled', 'rejected', 'refunded', 'error', 'declined', 'expired']);

const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanName = v => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) : null);

export const cleanPlayerId = v => String(v ?? '').replace(/\s/g, '');
export const isPlayerId = v => PLAYER_RE.test(v);

// ---------- Vérification de l'ID joueur (Shop2Topup) ----------

// Retourne { status, player_name } avec status : valid | invalid | not_recognized | unavailable.
export async function checkPlayerWithProvider(env, playerId, fetchImpl = fetch) {
  const key = env.SHOP2TOPUP_API_KEY || '';
  if (!key) return { status: 'unavailable' };
  const base = (env.SHOP2TOPUP_API_BASE || 'https://shop2topup.com/api/endpoints/v1').replace(/\/+$/, '');
  const subCategoryId = Number(env.SHOP2TOPUP_BS_SUB_CATEGORY_ID || '1638');
  try {
    const response = await fetchImpl(base + '/player/validate', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sub_category_id: subCategoryId, player_id: playerId })
    });
    let data = null;
    try { data = await response.json(); } catch { /* réponse vide */ }
    if (response.ok && data?.success === true) {
      const candidates = [data?.player, data?.data?.player, data?.data, data?.result?.player, data?.result];
      const player = candidates.find(v => v && typeof v === 'object' && !Array.isArray(v)
        && typeof v.player_name === 'string' && v.player_name.trim());
      const name = cleanName(player?.player_name);
      return name ? { status: 'valid', player_name: name } : { status: 'unavailable' };
    }
    const code = String(data?.error?.code || '');
    if (code === 'PLAYER_NOT_FOUND') return { status: 'invalid' };
    if (code === 'PLAYER_CHECK_UNAVAILABLE') return { status: 'not_recognized' };
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

// ---------- Livraison (FazerCards) ----------

class FzError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function fz(env, fetchImpl, method, path, body, idem) {
  const key = env.FAZERCARDS_API_KEY || '';
  if (!key) throw new FzError(401, 'FAZERCARDS_API_KEY manquante');
  const headers = { 'X-API-Key': key, 'Content-Type': 'application/json' };
  if (idem) headers['Idempotency-Key'] = idem;
  let res;
  try {
    res = await fetchImpl(FZ_API + path, {
      method, headers, signal: AbortSignal.timeout(20000),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (e) { throw new FzError(0, String(e?.message || e)); }
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok || data?.ok === false) throw new FzError(res.status, String(data?.error || 'HTTP ' + res.status));
  return data;
}

// Catégorie Blood Strike mondiale uniquement (category_id « blood_strike »), jamais une autre région ni un autre jeu.
async function getCategory(env, fetchImpl) {
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const d = await fz(env, fetchImpl, 'GET', '/topups?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    const exact = (d.items || []).find(c => String(c.category_id) === 'blood_strike');
    if (exact) return exact;
    if (!d.meta?.has_more || !d.meta?.next_cursor) break;
    cursor = d.meta.next_cursor;
  }
  return null;
}

// Garde-fou : l'offre fournisseur doit correspondre au pack acheté (jamais livrer un autre montant).
function offerMatchesPack(offerName, job) {
  const n = String(offerName || '');
  if (job.pack_kind === 'bc') {
    const want = String(job.pack_label || '').match(/\d+/)?.[0];
    const got = n.match(/\d+/)?.[0];
    return !!want && want === got && !/pass|bag/i.test(n);
  }
  const a = norm(n), b = norm(job.fazer_product || job.pack_label);
  return !!a && !!b && (a.includes(b) || b.includes(a));
}

const hold = (sql, job, reason) => sql`SELECT public.nova_bs_hold(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ held: true, reason }));
const fail = (sql, job, reason) => sql`SELECT public.nova_bs_fail(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ refunded: true, reason }));
const complete = (sql, job, ref) => sql`SELECT public.nova_bs_complete(${job.order_id}::uuid, ${ref}) AS r`.then(() => ({ done: true }));

async function checkOrder(env, sql, fetchImpl, job, ref) {
  try {
    const d = await fz(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref));
    const st = String(d.order?.status || '').toLowerCase();
    if (st === 'completed') return complete(sql, job, ref);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    return { done: false, status: st || 'processing' };
  } catch (e) {
    return { done: false, status: 'check_error' };
  }
}

async function fulfil(env, sql, fetchImpl, job) {
  if (!job.pack_code || !Number(job.cost_usd)) return hold(sql, job, 'Pack ou coût FazerCards non configuré');
  const pid = cleanPlayerId(job.player_id);
  if (!isPlayerId(pid)) return fail(sql, job, 'ID joueur Blood Strike invalide');

  let cat;
  try { cat = await getCategory(env, fetchImpl); } catch (e) { return hold(sql, job, 'Catalogue FazerCards indisponible : ' + e.message); }
  if (!cat) return hold(sql, job, 'Catégorie Blood Strike (blood_strike) introuvable chez FazerCards');

  let catalog;
  try { catalog = await fz(env, fetchImpl, 'GET', '/topups/offers?category_id=' + encodeURIComponent(String(cat.category_id))); }
  catch (e) { return hold(sql, job, 'Offres Blood Strike indisponibles : ' + e.message); }
  const offers = catalog.offers || [];
  let offer = job.fazer_offer_id ? offers.find(x => String(x.offer_id) === String(job.fazer_offer_id)) : null;
  if (!offer && job.fazer_product) offer = offers.find(x => norm(x.name) === norm(job.fazer_product));
  if (!offer) return hold(sql, job, 'Offre FazerCards introuvable pour ' + job.pack_label + ' ; configuration manuelle requise');
  if (!offerMatchesPack(offer.name, job)) return hold(sql, job, 'Offre « ' + offer.name + ' » ne correspond pas au pack ' + job.pack_label + ' ; commande suspendue');

  const price = Number(offer.price_usd);
  if (!Number.isFinite(price) || price <= 0) return hold(sql, job, 'Prix FazerCards invalide pour ' + job.pack_label);
  if (price > Number(job.cost_usd) * MAX_DRIFT) return hold(sql, job, 'Prix FazerCards ' + price + ' USD supérieur au seuil autorisé pour ' + job.pack_label);

  // Le solde fournisseur doit couvrir la commande : sinon on attend au lieu d'échouer et de rembourser le client.
  let balance;
  try { balance = Number((await fz(env, fetchImpl, 'GET', '/balance')).balance); }
  catch (e) { return hold(sql, job, 'Solde FazerCards illisible : ' + e.message); }
  if (!Number.isFinite(balance) || balance < price) return hold(sql, job, 'Solde FazerCards insuffisant pour ' + price + ' USD');

  const fieldKey = (catalog.fields || []).find(f => /player|game|account|uid|id/i.test(String(f.key || '')))?.key || 'player_id';
  try {
    // Clé d'idempotence = id de la commande : FazerCards ne livre jamais deux fois la même commande.
    const r = await fz(env, fetchImpl, 'POST', '/topups/order',
      { category_id: cat.category_id, offer_id: offer.offer_id, fields: { [fieldKey]: pid } }, job.order_id);
    const ref = String(r.order?.id || '');
    if (!ref) return hold(sql, job, 'Réponse FazerCards sans identifiant de commande');
    await sql`SELECT public.nova_bs_set_ref(${job.order_id}::uuid, ${ref}) AS r`;
    if (String(r.order?.status || '').toLowerCase() === 'completed') return complete(sql, job, ref);
    for (let i = 0; i < 4; i++) {
      await sleep(2500);
      const res = await checkOrder(env, sql, fetchImpl, job, ref);
      if (res.done || res.refunded) return res;
    }
    return { done: false, status: 'processing', ref };
  } catch (e) {
    if (e.status === 400 || e.status === 404) return fail(sql, job, 'FazerCards a refusé la commande : ' + e.message);
    return hold(sql, job, 'Erreur FazerCards (' + (e.status || 'réseau') + ') : ' + e.message);
  }
}

// Balayage appelé par le cron (et utilisable à la main). Ne fait rien tant que BLOODSTRIKE_AUTOFULFIL !== 'true'.
export async function sweepBloodStrike(env, fetchImpl = fetch, sqlImpl = null) {
  if (env.BLOODSTRIKE_AUTOFULFIL !== 'true' || env.BLOODSTRIKE_AUTOFULFIL_APPROVED !== 'true') return { skipped: 'disabled' };
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!databaseUrl || !env.FAZERCARDS_API_KEY) return { skipped: 'not_configured' };
  const sql = sqlImpl || neon(databaseUrl);
  const rows = await sql`SELECT public.nova_bs_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) {
    try { out.push({ id: job.order_id, ...(await fulfil(env, sql, fetchImpl, job)) }); }
    catch (e) { console.error('Blood Strike livraison :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  for (const job of work.track || []) {
    try { out.push({ id: job.order_id, ...(await checkOrder(env, sql, fetchImpl, job, job.provider_reference)) }); }
    catch (e) { console.error('Blood Strike suivi :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  return { ok: true, processed: out.length };
}
