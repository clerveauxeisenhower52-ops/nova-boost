import { neon } from '@neondatabase/serverless';

// Poppo Live (User) : livraison automatique des coins par FazerCards (portée de la fonction Supabase poppo-topup de Cash Boost).
// FazerCards ne permet pas de vérifier un ID Poppo : le client saisit deux fois son ID (contrôlé à l'achat par
// nova_wallet_purchase_pack) et coche une confirmation. Ici, on contrôle seulement le format avant l'envoi.
// Balayage (cron) via nova_poppo_work et les fonctions communes nova_ff_hold / set_ref / complete / fail (rôle nova_boost_backend).
// Inactif tant que POPPO_AUTOFULFIL et POPPO_AUTOFULFIL_APPROVED ne valent pas tous deux 'true'.

const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX_DRIFT = 1.15; // refus si le prix FazerCards dépasse de plus de 15 % le coût prévu
const USER_RE = /^[0-9]{5,20}$/;
const FAIL_STATUSES = new Set(['failed', 'failure', 'canceled', 'cancelled', 'rejected', 'refund', 'refunded', 'error', 'declined', 'expired']);

const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const cleanUserId = v => String(v ?? '').replace(/\s/g, '');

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

// Catégorie d'achat Poppo Live (Global en priorité), jamais un autre jeu ni une version régionale.
async function getCategory(env, fetchImpl) {
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const d = await fz(env, fetchImpl, 'GET', '/topups?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    const hits = (d.items || []).filter(c => /poppo/i.test(c.name || ''));
    const hit = hits.find(c => /global/i.test(c.name || ''))
      || hits.find(c => !/kr|korea|japan|vietnam|tw|taiwan|india|indonesia/i.test(c.name || ''))
      || hits[0];
    if (hit) return hit;
    if (!d.meta?.has_more || !d.meta?.next_cursor) break;
    cursor = d.meta.next_cursor;
  }
  return null;
}

// Seules les offres « N Coins » sont acceptées (ex. « 7,000 Coins »), et N doit être celui du pack acheté.
export function offerCoinCount(name) {
  const m = String(name || '').match(/^\s*([0-9][0-9.,\s ]*)\s*coins?\s*$/i);
  if (!m) return null;
  const n = Number(m[1].replace(/[^0-9]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const hold = (sql, job, reason) => sql`SELECT public.nova_ff_hold(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ held: true, reason }));
const fail = (sql, job, reason) => sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ refunded: true, reason }));
const complete = (sql, job, ref) => sql`SELECT public.nova_ff_complete(${job.order_id}::uuid, ${ref}) AS r`.then(() => ({ done: true }));

async function checkOrder(env, sql, fetchImpl, job, ref) {
  try {
    const d = await fz(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref));
    const st = String(d.order?.status || '').toLowerCase();
    if (st === 'completed') return complete(sql, job, ref);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    return { done: false, status: st || 'processing' };
  } catch {
    return { done: false, status: 'check_error' };
  }
}

export async function fulfil(env, sql, fetchImpl, job) {
  if (!job.pack_code || !Number(job.cost_usd)) return hold(sql, job, 'Pack ou coût FazerCards non configuré (poppo_pack_costs)');
  const coins = Number(job.pack_quantity);
  if (!Number.isInteger(coins) || coins <= 0) return hold(sql, job, 'Nombre de coins inconnu pour ' + job.pack_label);
  const uid = cleanUserId(job.player_id);
  if (!USER_RE.test(uid)) return fail(sql, job, 'ID utilisateur Poppo invalide');

  // 1) Catégorie et offre
  let cat;
  try { cat = await getCategory(env, fetchImpl); } catch (e) { return hold(sql, job, 'Catalogue FazerCards indisponible : ' + e.message); }
  if (!cat) return hold(sql, job, 'Catégorie Poppo Live introuvable chez FazerCards');

  let catalog;
  try { catalog = await fz(env, fetchImpl, 'GET', '/topups/offers?category_id=' + encodeURIComponent(String(cat.category_id))); }
  catch (e) { return hold(sql, job, 'Offres Poppo indisponibles : ' + e.message); }
  const offers = catalog.offers || [];
  let offer = job.fazer_offer_id ? offers.find(x => String(x.offer_id) === String(job.fazer_offer_id)) : null;
  if (!offer && job.fazer_product) offer = offers.find(x => norm(x.name) === norm(job.fazer_product));
  if (!offer) {
    const byCoins = offers.filter(x => offerCoinCount(x.name) === coins);
    if (byCoins.length === 1) offer = byCoins[0];
  }
  if (!offer) return hold(sql, job, 'Offre FazerCards introuvable ou ambiguë pour ' + job.pack_label + ' ; configuration manuelle requise');
  if (offerCoinCount(offer.name) !== coins) return hold(sql, job, 'Offre « ' + offer.name + ' » ne correspond pas au pack ' + job.pack_label + ' ; commande suspendue');

  // 2) Garde-fou prix
  const price = Number(offer.price_usd);
  if (!Number.isFinite(price) || price <= 0) return hold(sql, job, 'Prix FazerCards invalide pour ' + job.pack_label);
  if (price > Number(job.cost_usd) * MAX_DRIFT) return hold(sql, job, 'Prix FazerCards ' + price + ' USD supérieur au seuil autorisé (coût ' + job.cost_usd + ' USD)');

  // Solde fournisseur insuffisant : on attend au lieu d'échouer et de rembourser.
  let balance;
  try { balance = Number((await fz(env, fetchImpl, 'GET', '/balance')).balance); }
  catch (e) { return hold(sql, job, 'Solde FazerCards illisible : ' + e.message); }
  if (!Number.isFinite(balance) || balance < price) return hold(sql, job, 'Solde FazerCards insuffisant pour ' + price + ' USD');

  // 3) Commande (clé d'idempotence = id de la commande : jamais deux recharges pour la même commande)
  const fields = Array.isArray(catalog.fields) ? catalog.fields : [];
  const fieldKey = fields.find(f => /user|player|game|account|uid|id/i.test(String(f.key || '')))?.key || fields[0]?.key || 'user_id';
  try {
    const r = await fz(env, fetchImpl, 'POST', '/topups/order',
      { category_id: cat.category_id, offer_id: offer.offer_id, fields: { [fieldKey]: uid } }, job.order_id);
    const ref = String(r.order?.id || '');
    if (!ref) return hold(sql, job, 'Réponse FazerCards sans identifiant de commande');
    await sql`SELECT public.nova_ff_set_ref(${job.order_id}::uuid, ${ref}) AS r`;
    const st = String(r.order?.status || '').toLowerCase();
    if (st === 'completed') return complete(sql, job, ref);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    for (let i = 0; i < 4; i++) {
      await sleep(2500);
      const res = await checkOrder(env, sql, fetchImpl, job, ref);
      if (res.done || res.refunded) return res;
    }
    return { done: false, status: 'processing', ref };
  } catch (e) {
    const blob = String(e?.message || '').toLowerCase();
    if (/balance|insufficient|funds|top.?up|solde/.test(blob)) return hold(sql, job, 'Solde FazerCards insuffisant : recharge ton compte FazerCards');
    if (e.status === 401 || e.status === 403) return hold(sql, job, 'Accès FazerCards refusé (' + e.status + ') : vérifie la clé API et le plan');
    if (e.status === 400 || e.status === 404) return fail(sql, job, 'FazerCards a refusé la commande : ' + e.message);
    return hold(sql, job, 'Erreur temporaire FazerCards (' + (e.status || 'réseau') + ') : nouvelle tentative automatique');
  }
}

// Balayage appelé par le cron. Inactif tant que POPPO_AUTOFULFIL et POPPO_AUTOFULFIL_APPROVED ne valent pas tous deux 'true'.
export async function sweepPoppo(env, fetchImpl = fetch, sqlImpl = null) {
  if (env.POPPO_AUTOFULFIL !== 'true' || env.POPPO_AUTOFULFIL_APPROVED !== 'true') return { skipped: 'disabled' };
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!sqlImpl && (!databaseUrl || !env.FAZERCARDS_API_KEY)) return { skipped: 'not_configured' };
  const sql = sqlImpl || neon(databaseUrl);
  const rows = await sql`SELECT public.nova_poppo_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) {
    try { out.push({ id: job.order_id, ...(await fulfil(env, sql, fetchImpl, job)) }); }
    catch (e) { console.error('Poppo livraison :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  for (const job of work.track || []) {
    try { out.push({ id: job.order_id, ...(await checkOrder(env, sql, fetchImpl, job, job.provider_reference)) }); }
    catch (e) { console.error('Poppo suivi :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  return { ok: true, processed: out.length };
}
