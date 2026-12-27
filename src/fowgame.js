// Livraison Free Fire par Fowgame. Inactive tant que FREEFIRE_PROVIDER !== 'fowgame'.
// Réglage FOWGAME_FF_ITEMS : JSON { "110": "itemId Fowgame", ... } (clé = nombre de diamants, ou pack_code).
// La vérification du compte NA est faite avant, par la fonction reçue en paramètre (FazerCards).

import { fulfil as fulfilFazer, offerMatchesPack, sweepFreeFire } from './freefire.js';

const API = 'https://b2b.fowgame.net/api/v1';
const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX_DRIFT = 1.15;
export const REF = 'fow:';

async function fow(env, fetchImpl, method, path, body) {
  let res;
  try {
    res = await fetchImpl(API + path, {
      method, signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (e) { throw Object.assign(new Error(String(e?.message || e)), { status: 0 }); }
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok || !data) throw Object.assign(new Error(String(data?.code || 'HTTP ' + res.status)), { status: res.status, code: data?.code });
  return data;
}

const call = (sql, q) => q.then(() => true);
const hold = async (sql, job, reason) => { await call(sql, sql`SELECT public.nova_ff_hold(${job.order_id}::uuid, ${reason}) AS r`); return { held: true, reason }; };
const fail = async (sql, job, reason) => { await call(sql, sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${reason}) AS r`); return { refunded: true, reason }; };

// Applique l'état d'une commande Fowgame à la commande Nova Boost.
async function settle(sql, job, order) {
  const ref = REF + order.id;
  if (order.state === 'done') {
    await call(sql, sql`SELECT public.nova_ff_complete(${job.order_id}::uuid, ${ref}) AS r`);
    return { done: true };
  }
  // failed, rejected, price_changed : Fowgame a rendu l'argent, on rembourse le client.
  if (['failed', 'rejected', 'price_changed'].includes(order.state)) return fail(sql, job, 'Fowgame : ' + order.state);
  return { done: false, status: 'processing', ref };
}

const setRef = (sql, job, order) => call(sql, sql`SELECT public.nova_ff_set_ref(${job.order_id}::uuid, ${REF + order.id}) AS r`);

export async function fulfilFowgame(env, sql, fetchImpl, job, validate) {
  try {
    // Commande déjà créée (coupure réseau au passage précédent) : on la reprend, sans racheter.
    const found = await fow(env, fetchImpl, 'GET', '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) { await setRef(sql, job, found.orders[0]); return settle(sql, job, found.orders[0]); }

    let items;
    try { items = JSON.parse(env.FOWGAME_FF_ITEMS || '{}'); } catch { return hold(sql, job, 'FOWGAME_FF_ITEMS illisible'); }
    const itemId = items[job.pack_kind === 'diamonds' ? String(job.pack_quantity) : job.pack_code];
    if (!itemId) return hold(sql, job, 'Article Fowgame non configuré pour ' + job.pack_label);
    if (!Number(job.cost_usd)) return hold(sql, job, 'Coût non configuré pour ' + job.pack_label);

    const account = await validate(job);
    if (account.invalid) return fail(sql, job, account.invalid);
    if (account.wait) return hold(sql, job, account.wait);

    const { item } = await fow(env, fetchImpl, 'GET', '/catalog/' + encodeURIComponent(itemId));
    const fields = item?.fields || [];
    if (fields.length !== 1 || !['userId', 'playerId'].includes(fields[0])) return hold(sql, job, 'Champs Fowgame inattendus : ' + fields.join(', '));
    const price = Number(item.priceUsd);
    if (!(price > 0) || item.purchasable === false || item.inStock === false) return hold(sql, job, 'Article Fowgame indisponible');
    if (price > Number(job.cost_usd) * MAX_DRIFT) return hold(sql, job, 'Prix Fowgame ' + price + ' USD au-dessus du seuil');

    const balance = await fow(env, fetchImpl, 'GET', '/balance');
    if (balance.paused || !(Number(balance.availableUsd) >= price)) return hold(sql, job, 'Solde Fowgame insuffisant ou achats suspendus');

    // Une commande déjà confiée à FazerCards n'est jamais rachetée ici.
    const owner = (await sql`SELECT public.nova_gc_claim(${job.order_id}::uuid, ${'fow'}) AS r`)[0]?.r;
    if (owner !== 'fow') return { skipped: 'other_supplier' };

    const order = await fow(env, fetchImpl, 'POST', '/orders', {
      itemId, qty: 1, fields: { [fields[0]]: job.player_id }, clientOrderId: job.order_id, expectedPriceUsd: price
    });
    if (!order.id) return hold(sql, job, 'Réponse Fowgame sans numéro de commande');
    await setRef(sql, job, order);
    return settle(sql, job, order);
  } catch (e) {
    if (e.status === 400 && e.code === 'VALIDATION') return fail(sql, job, 'Fowgame a refusé la commande');
    return hold(sql, job, 'Erreur Fowgame (' + (e.code || e.status || 'réseau') + ')');
  }
}

// ---------- Choix du fournisseur : FowGame ou FazerCards ----------
// Le moins cher qui a l'article et le solde, au plus 10 % au-dessus du coût de référence.
// Une fois l'achat tenté chez un fournisseur (nova_gc_claim), la commande n'en change plus.
const ROUTE_MAX = 1.10;

async function fazerGet(env, fetchImpl, path) {
  const res = await fetchImpl(FZ_API + path, { method: 'GET', headers: { 'X-API-Key': env.FAZERCARDS_API_KEY }, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) throw Object.assign(new Error(String(data?.error || 'HTTP ' + res.status)), { status: res.status });
  return data;
}

// Lecture seule : offre Free Fire (LATAM), prix et solde FazerCards.
async function fazerQuote(env, fetchImpl, job) {
  let cursor = null, category = null;
  for (let i = 0; i < 10 && !category; i++) {
    const d = await fazerGet(env, fetchImpl, '/topups?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    category = (d.items || []).find(c => /free\s*fire/i.test(c.name || '') && /latam/i.test(c.name || '')) || null;
    if (!d.meta?.has_more || !d.meta?.next_cursor) break;
    cursor = d.meta.next_cursor;
  }
  if (!category) return { reason: 'catégorie introuvable' };
  const offers = (await fazerGet(env, fetchImpl, '/topups/offers?category_id=' + encodeURIComponent(category.category_id))).offers || [];
  const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const offer = offers.find(o => job.fazer_offer_id && String(o.offer_id) === String(job.fazer_offer_id))
    || offers.find(o => job.fazer_product && norm(o.name) === norm(job.fazer_product));
  if (!offer) return { reason: 'offre introuvable' };
  // Même contrôle qu'à la livraison : sinon la commande resterait bloquée chez FazerCards.
  if (!offerMatchesPack(offer.name, job)) return { reason: 'offre différente du pack' };
  const price = Number(offer.price_usd);
  const balance = Number((await fazerGet(env, fetchImpl, '/balance')).balance);
  if (!(balance >= price)) return { reason: 'solde insuffisant' };
  return { price };
}

async function fowQuote(env, fetchImpl, job) {
  let items = {};
  try { items = JSON.parse(env.FOWGAME_FF_ITEMS || '{}'); } catch { return { reason: 'réglage illisible' }; }
  const itemId = items[job.pack_kind === 'diamonds' ? String(job.pack_quantity) : job.pack_code];
  if (!itemId) return { reason: 'article non configuré' };
  const { item } = await fow(env, fetchImpl, 'GET', '/catalog/' + encodeURIComponent(itemId));
  if (!item || item.purchasable === false || item.inStock === false) return { reason: 'article indisponible' };
  const price = Number(item.priceUsd);
  const balance = await fow(env, fetchImpl, 'GET', '/balance');
  if (balance.paused || !(Number(balance.availableUsd) >= price)) return { reason: 'solde insuffisant' };
  return { price };
}

// FazerCards redemande la vérification du compte : elle est déjà faite, on lui répond sans rappeler.
const checkedFetch = fetchImpl => (url, options) => {
  if (!String(url).endsWith('/topups/validate-id')) return fetchImpl(url, options);
  const data = options?.method === 'POST' ? { ok: true, valid: true, region: 'NA' }
    : { ok: true, items: [{ name: 'Free Fire (LATAM)', category_id: 'ff', fields: [{ key: 'player_id' }] }] };
  return Promise.resolve({ ok: true, status: 200, json: async () => data });
};

export async function routeFreeFire(env, sql, fetchImpl, job, validate) {
  const cost = Number(job.cost_usd);
  if (!env.FAZERCARDS_API_KEY || !(cost > 0)) return fulfilFowgame(env, sql, fetchImpl, job, validate);
  const claim = async supplier => (await sql`SELECT public.nova_gc_claim(${job.order_id}::uuid, ${supplier}) AS r`)[0]?.r;
  const claimed = await claim(null);
  if (claimed === 'fow') return fulfilFowgame(env, sql, fetchImpl, job, validate);

  const account = await validate(job);
  if (account.invalid) return fail(sql, job, account.invalid);
  if (account.wait) return hold(sql, job, account.wait);
  const checked = async () => account;
  const viaFazer = () => fulfilFazer(env, sql, checkedFetch(fetchImpl), job);
  // Reprise : FazerCards reçoit la même clé anti-doublon, donc jamais deux recharges.
  if (claimed === 'fzr') return viaFazer();

  const down = e => ({ reason: 'indisponible (' + (e.code || e.status || e.message) + ')' });
  const fits = q => q.price > cost * 0.5 && q.price <= cost * ROUTE_MAX ? q
    : { reason: q.reason || 'prix trop élevé ou anormal (' + q.price + ')' };
  try {
    const found = await fow(env, fetchImpl, 'GET', '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) return fulfilFowgame(env, sql, fetchImpl, job, checked);
  } catch { /* FowGame injoignable : son prix le sera aussi, et le verrou protège les achats faits. */ }
  const [f, z] = await Promise.all([
    fowQuote(env, fetchImpl, job).then(fits).catch(down),
    fazerQuote(env, fetchImpl, job).then(fits).catch(down)
  ]);
  if (f.price && !(z.price < f.price)) return fulfilFowgame(env, sql, fetchImpl, job, checked);
  if (z.price) return (await claim('fzr')) === 'fzr' ? viaFazer() : { skipped: 'other_supplier' };
  return hold(sql, job, ('Aucun fournisseur disponible. FowGame : ' + f.reason + ' ; FazerCards : ' + z.reason).slice(0, 300));
}

export async function sweepFreeFireFowgame(env, sql, validate, fetchImpl = fetch) {
  const rows = await sql`SELECT public.nova_ff_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) out.push({ id: job.order_id, ...(await routeFreeFire(env, sql, fetchImpl, job, validate)) });
  // Les commandes passées chez FazerCards sont suivies par freefire.js.
  const fazerTrack = (work.track || []).filter(j => !String(j.provider_reference || '').startsWith(REF));
  if (fazerTrack.length && env.FAZERCARDS_API_KEY) {
    const only = (strings, ...values) => strings[0].includes('nova_ff_work')
      ? Promise.resolve([{ r: { new: [], track: fazerTrack } }]) : sql(strings, ...values);
    await sweepFreeFire({ ...env, FREEFIRE_AUTOFULFIL: 'true', FREEFIRE_AUTOFULFIL_APPROVED: 'true' }, fetchImpl, only);
  }
  for (const job of work.track || []) {
    const ref = String(job.provider_reference || '');
    if (!ref.startsWith(REF)) continue;
    try { out.push({ id: job.order_id, ...(await settle(sql, job, await fow(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref.slice(REF.length))))) }); }
    catch (e) { console.warn('Free Fire suivi Fowgame :', job.order_id, e.message); }
  }
  return { ok: true, processed: out.length };
}
