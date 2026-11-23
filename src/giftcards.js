import { neon } from '@neondatabase/serverless';

// Cartes cadeaux (Netflix, Apple, Nintendo) : livraison automatique via FazerCards.
// Porté de la fonction netflixtopup de Cash Boost. Balayage (cron + Worker) qui lit les commandes via les
// fonctions SQL nova_gc_* du rôle nova_boost_backend (secret BACKEND_DATABASE_URL ou DATABASE_URL).
// Inactif tant que GIFTCARDS_AUTOFULFIL et GIFTCARDS_AUTOFULFIL_APPROVED ne valent pas tous deux 'true'.
// Garde-fous : coût configuré (gift_pack_costs.cost_usd), prix fournisseur <= coût x 1,15, stock lisible et >= 1,
// solde fournisseur suffisant, clé d'idempotence = id de la commande (jamais deux achats), remboursement
// uniquement si FazerCards refuse ou échoue la commande.

const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX_DRIFT = 1.15;
const STOCK_WAIT_MS = 10 * 60 * 1000;
const LONG_ORDER_MS = 10 * 60 * 1000;
const FAIL_STATUSES = new Set(['failed', 'failure', 'refund', 'refunded', 'canceled', 'cancelled', 'rejected', 'error', 'declined', 'expired']);

const sleep = ms => new Promise(r => setTimeout(r, ms));

class FzError extends Error {
  constructor(status, message, body) { super(message); this.status = status; this.body = body; }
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
  if (!res.ok || data?.ok === false) throw new FzError(res.status, String(data?.error || 'HTTP ' + res.status), data);
  return data;
}

// Codes reçus -> tableau de chaînes (1 à 200 caractères), format attendu par nova_gc_complete.
export function normalizeCards(cards) {
  if (!Array.isArray(cards)) return [];
  return cards
    .map(c => {
      if (typeof c === 'string') return c.trim();
      if (c && typeof c === 'object') {
        const vals = Object.values(c).filter(v => typeof v === 'string' || typeof v === 'number').map(String);
        return (vals.length ? vals.join(' / ') : JSON.stringify(c)).trim();
      }
      return c == null ? '' : String(c).trim();
    })
    .filter(Boolean)
    .map(s => s.slice(0, 200))
    .slice(0, 20);
}

const hold = (sql, job, reason) => sql`SELECT public.nova_gc_hold(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ held: true, reason }));
const fail = (sql, job, reason) => sql`SELECT public.nova_gc_fail(${job.order_id}::uuid, ${reason}) AS r`.then(rows => ({ refunded: rows[0]?.r?.ok === true, reason }));
const flag = (sql, id, reason) => sql`SELECT public.nova_gc_flag(${id}::uuid, ${reason}) AS r`.catch(() => null);

async function finish(sql, orderId, ref, order) {
  const cards = normalizeCards(order?.cards);
  if (!cards.length) {
    await flag(sql, orderId, 'Commande terminée chez FazerCards (réf. ' + ref + ') mais aucun code reçu : à récupérer sur FazerCards');
    return { done: false, status: 'completed_no_cards' };
  }
  const rows = await sql`SELECT public.nova_gc_complete(${orderId}::uuid, ${ref}, ${JSON.stringify(cards)}::jsonb) AS r`;
  return rows[0]?.r?.ok === true ? { done: true } : { done: false, status: rows[0]?.r?.status || 'complete_error' };
}

async function checkOrder(env, sql, fetchImpl, job, ref) {
  try {
    const d = await fz(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref));
    const order = d.order ?? d;
    const st = String(order?.status || '').toLowerCase();
    if (st === 'completed') return finish(sql, job.order_id, ref, order);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    if (job.created_at && Date.now() - new Date(job.created_at).getTime() > LONG_ORDER_MS) {
      await flag(sql, job.order_id, 'Commande en cours depuis plus de 10 min chez FazerCards (statut ' + (st || 'inconnu') + ', réf. ' + ref + ')');
    }
    return { done: false, status: st || 'processing' };
  } catch {
    return { done: false, status: 'check_error' };
  }
}

// Apple : si aucune catégorie n'est configurée, on n'accepte que l'unique catégorie Apple/iTunes US du catalogue.
async function resolveCategory(env, fetchImpl, job) {
  if (job.provider_category) return job.provider_category;
  if (job.service_code !== 'apple_gift_card') return null;
  const found = [];
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const d = await fz(env, fetchImpl, 'GET', '/giftcards?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    for (const item of d.items || []) {
      const name = String(item.name || '').toLowerCase();
      const id = String(item.category_id || '').toLowerCase();
      const apple = name.includes('apple') || name.includes('itunes') || id.includes('apple') || id.includes('itunes');
      const us = /\b(us|usa|united states)\b/.test(name) || /_us(a)?$/.test(id);
      if (apple && us && item.category_id) found.push(String(item.category_id));
    }
    if (!d.meta?.has_more || !d.meta?.next_cursor) break;
    cursor = d.meta.next_cursor;
  }
  return found.length === 1 ? found[0] : null;
}

export async function fulfil(env, sql, fetchImpl, job) {
  if (!job.provider_offer_id || !Number(job.cost_usd)) return hold(sql, job, 'Pack ou coût FazerCards non configuré (gift_pack_costs)');
  const age = Date.now() - new Date(job.created_at).getTime();

  let category;
  try { category = await resolveCategory(env, fetchImpl, job); }
  catch (e) { return hold(sql, job, 'Catalogue FazerCards indisponible : ' + e.message); }
  if (!category) return hold(sql, job, 'Catégorie FazerCards introuvable ou ambiguë pour ' + job.service_code);

  let catalog;
  try { catalog = await fz(env, fetchImpl, 'GET', '/giftcards/cards?category_id=' + encodeURIComponent(category)); }
  catch (e) { return hold(sql, job, 'Cartes FazerCards indisponibles : ' + e.message); }
  const offer = (catalog.offers || []).find(x => String(x.card_id) === String(job.provider_offer_id));
  if (!offer) return hold(sql, job, 'Carte « ' + job.provider_offer_id + ' » introuvable chez FazerCards');

  const stock = offer.stock === null || offer.stock === undefined || offer.stock === '' ? NaN : Number(offer.stock);
  if (!Number.isFinite(stock) || stock < 0) return hold(sql, job, 'Stock FazerCards absent ou illisible : achat bloqué par sécurité');
  if (stock < 1) {
    if (age > STOCK_WAIT_MS) return fail(sql, job, 'Rupture de stock chez FazerCards');
    return hold(sql, job, 'Rupture de stock chez FazerCards : nouvelle tentative automatique');
  }
  const price = Number(offer.price_usd);
  if (!Number.isFinite(price) || price <= 0) return hold(sql, job, 'Prix FazerCards invalide pour ' + job.pack_label);
  if (price > Number(job.cost_usd) * MAX_DRIFT) return hold(sql, job, 'Prix FazerCards ' + price + ' USD supérieur au seuil autorisé (coût ' + job.cost_usd + ' USD)');

  let balance;
  try { balance = Number((await fz(env, fetchImpl, 'GET', '/balance')).balance); }
  catch (e) { return hold(sql, job, 'Solde FazerCards illisible : ' + e.message); }
  if (!Number.isFinite(balance) || balance < price) return hold(sql, job, 'Solde FazerCards insuffisant pour ' + price + ' USD');

  try {
    const r = await fz(env, fetchImpl, 'POST', '/giftcards/order',
      { category_id: category, card_id: job.provider_offer_id, quantity: 1 }, job.order_id);
    const order = r.order ?? r;
    const ref = String(order?.id || '');
    if (!ref) return hold(sql, job, 'Réponse FazerCards sans identifiant de commande');
    await sql`SELECT public.nova_gc_set_ref(${job.order_id}::uuid, ${ref}) AS r`;
    const st = String(order?.status || '').toLowerCase();
    if (st === 'completed') return finish(sql, job.order_id, ref, order);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    for (let i = 0; i < 4; i++) {
      await sleep(2500);
      const res = await checkOrder(env, sql, fetchImpl, job, ref);
      if (res.done || res.refunded) return res;
    }
    return { done: false, status: 'processing', ref };
  } catch (e) {
    const blob = (String(e?.message || '') + ' ' + JSON.stringify(e?.body || {})).toLowerCase();
    if (/balance|insufficient|funds|top.?up|solde/.test(blob)) return hold(sql, job, 'Solde FazerCards insuffisant : recharge ton compte FazerCards');
    if (e.status === 401 || e.status === 403) return hold(sql, job, 'Accès FazerCards refusé (' + e.status + ') : vérifie la clé API et le plan');
    if (e.status === 400 || e.status === 404) return fail(sql, job, 'FazerCards a refusé la commande : ' + e.message);
    return hold(sql, job, 'Erreur FazerCards (' + (e.status || 'réseau') + ') : nouvelle tentative automatique');
  }
}

// Balayage appelé par le cron. Ne fait rien tant que les deux interrupteurs ne sont pas activés.
export async function sweepGiftCards(env, fetchImpl = fetch, sqlImpl = null) {
  if (env.GIFTCARDS_AUTOFULFIL !== 'true' || env.GIFTCARDS_AUTOFULFIL_APPROVED !== 'true') return { skipped: 'disabled' };
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!sqlImpl && (!databaseUrl || !env.FAZERCARDS_API_KEY)) return { skipped: 'not_configured' };
  const sql = sqlImpl || neon(databaseUrl);
  const rows = await sql`SELECT public.nova_gc_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) {
    try { out.push({ id: job.order_id, ...(await fulfil(env, sql, fetchImpl, job)) }); }
    catch (e) { console.error('Cartes cadeaux livraison :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  for (const job of work.track || []) {
    try { out.push({ id: job.order_id, ...(await checkOrder(env, sql, fetchImpl, job, job.provider_reference)) }); }
    catch (e) { console.error('Cartes cadeaux suivi :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  return { ok: true, processed: out.length };
}
