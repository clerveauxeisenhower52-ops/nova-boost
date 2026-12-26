// Livraison Free Fire par Fowgame. Inactive tant que FREEFIRE_PROVIDER !== 'fowgame'.
// Réglage FOWGAME_FF_ITEMS : JSON { "110": "itemId Fowgame", ... } (clé = nombre de diamants, ou pack_code).
// La vérification du compte NA est faite avant, par la fonction reçue en paramètre (FazerCards).

const API = 'https://b2b.fowgame.net/api/v1';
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

// Applique l'état d'une commande Fowgame à la commande Cash Boost.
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

export async function sweepFreeFireFowgame(env, sql, validate, fetchImpl = fetch) {
  const rows = await sql`SELECT public.nova_ff_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) out.push({ id: job.order_id, ...(await fulfilFowgame(env, sql, fetchImpl, job, validate)) });
  for (const job of work.track || []) {
    const ref = String(job.provider_reference || '');
    if (!ref.startsWith(REF)) { console.warn('Free Fire : commande FazerCards encore en cours', job.order_id); continue; }
    try { out.push({ id: job.order_id, ...(await settle(sql, job, await fow(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref.slice(REF.length))))) }); }
    catch (e) { console.warn('Free Fire suivi Fowgame :', job.order_id, e.message); }
  }
  return { ok: true, processed: out.length };
}
