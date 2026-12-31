// Season Pass Blood Strike acheté chez lvlkey (https://lvlkey.com/api-docs).
// L'API n'a pas de clé anti-doublon : la commande est marquée AVANT l'achat et n'est jamais rachetée.
// Solde lvlkey à recharger à la main (USDT).
import { saveLvlToken } from './lvlkey-suivi.js';
import { isTemporary, retryLater } from './lvlkey-refus.js';

const API = 'https://lvlkey.com/api/v1';
const MAX_DRIFT = 1.15;
export const LVL_PACK = 'bs-season';
export const LVL_REF = 'lvl:';

async function call(env, fetchImpl, path, body) {
  const res = await fetchImpl(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-Key': env.LVLKEY_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok !== true) throw Object.assign(new Error(String(data?.error || 'HTTP ' + res.status)), { status: res.status });
  return data;
}

// Une seule offre « Season Pass » Blood Strike (serveur Global), sinon rien.
async function findOffer(env, fetchImpl) {
  const list = await call(env, fetchImpl, '/topups');
  const cats = (list.items || []).filter(c => /blood\s*strike/i.test(c.name));
  const found = [];
  for (const c of cats) {
    const d = await call(env, fetchImpl, '/topups/' + encodeURIComponent(c.category_id));
    for (const o of d.offers || []) {
      if (/^season\s*pass$/i.test(String(o.name).trim())) found.push({ category: c, offer: o, fields: d.fields || [] });
    }
  }
  if (found.length < 2) return found[0] || null;
  const global = found.filter(f => /global/i.test(f.category.name));
  return global.length === 1 ? global[0] : null;
}

export async function fulfilLvlkey(env, sql, fetchImpl, job) {
  const id = job.order_id;
  const hold = async reason => { await sql`SELECT public.nova_bs_hold(${id}::uuid, ${reason}) AS r`; return { held: true, reason }; };
  const playerId = String(job.player_id ?? '').replace(/\s/g, '');
  if (!/^[0-9]{5,20}$/.test(playerId)) {
    await sql`SELECT public.nova_bs_fail(${id}::uuid, ${'ID joueur Blood Strike invalide'}) AS r`;
    return { refunded: true };
  }
  let found, balance;
  try {
    found = await findOffer(env, fetchImpl);
    balance = Number((await call(env, fetchImpl, '/balance')).balance);
  } catch (e) { return hold('lvlkey indisponible : ' + e.message); }
  if (!found) return hold('Offre Season Pass introuvable ou ambiguë chez lvlkey');
  const price = Number(found.offer.price);
  if (!(price > 0 && price <= Number(job.cost_usd) * MAX_DRIFT)) return hold('Prix lvlkey anormal : ' + found.offer.price);
  if (!(balance >= price)) return hold('Solde lvlkey insuffisant');
  if (found.fields.length !== 1) return hold('Champs lvlkey inattendus pour le Season Pass');

  const marked = (await sql`SELECT public.nova_bs_set_ref(${id}::uuid, ${LVL_REF + id}) AS r`)[0]?.r;
  if (!marked?.ok) return { skipped: 'not_marked' };
  try {
    const { order } = await call(env, fetchImpl, '/orders', { client_ref: id, items: [{
      kind: 'topup', category_id: found.category.category_id, offer_id: found.offer.offer_id,
      quantity: 1, fields: { [found.fields[0].key]: playerId }
    }] });
    await saveLvlToken(sql, id, order?.token, 'bs');
    if (order?.status === 'delivered') {
      await sql`SELECT public.nova_bs_complete(${id}::uuid, ${LVL_REF + id}) AS r`;
      return { done: true };
    }
    console.error('lvlkey à vérifier à la main :', id, order?.status, order?.token);
    return { done: false, status: order?.status || 'unknown' };
  } catch (e) {
    if (isTemporary(e.status) && await retryLater(sql, id, e.status)) return { held: true };
    // 400/402/409 : refus explicite, rien n'a été débité chez lvlkey.
    if (e.status === 400 || e.status === 402 || e.status === 409) {
      await sql`SELECT public.nova_bs_fail(${id}::uuid, ${'lvlkey a refusé : ' + e.message}) AS r`;
      return { refunded: true };
    }
    console.error('lvlkey résultat incertain, à vérifier à la main :', id, e.message);
    return { done: false, status: 'uncertain' };
  }
}
