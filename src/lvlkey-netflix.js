// Netflix 75 USD acheté chez lvlkey (FowGame ne le vend pas). API : https://lvlkey.com/api-docs
// Pas de clé anti-doublon : la commande est marquée AVANT l'achat et n'est jamais rachetée.
import { neon } from '@neondatabase/serverless';

const API = 'https://lvlkey.com/api/v1';
const REF = 'lvl:';
const STOCK_WAIT_MS = 10 * 60 * 1000;

export const isLvlRef = job => String(job.provider_reference || '').startsWith(REF);
export const isLvlNetflix = (env, job) => !!env.LVLKEY_API_KEY
  && job.service_code === 'netflix_card_usd' && job.pack_code === 'nf75';

async function call(env, fetchImpl, path, body) {
  const res = await fetchImpl(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-Key': env.LVLKEY_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000)
  });
  const data = await res.json().catch(() => null);
  // refused : réponse « ok: false » explicite, lvlkey ne débite jamais dans ce cas.
  if (!res.ok || data?.ok !== true) throw Object.assign(new Error(String(data?.error || 'HTTP ' + res.status)), { refused: data?.ok === false });
  return data;
}

export async function fulfilLvlkeyNetflix(env, sql, fetchImpl, job) {
  const id = job.order_id;
  const hold = async reason => { await sql`SELECT public.nova_gc_hold(${id}::uuid, ${reason.slice(0, 300)}) AS r`; return { held: true, reason }; };
  const fail = async reason => { await sql`SELECT public.nova_gc_fail(${id}::uuid, ${reason.slice(0, 300)}) AS r`; return { refunded: true, reason }; };
  const flag = async reason => { await sql`SELECT public.nova_gc_flag(${id}::uuid, ${reason.slice(0, 300)}) AS r`; return { done: false, status: 'a_verifier' }; };
  const cost = Number(job.cost_usd);
  let category, offer, balance;
  try {
    const list = await call(env, fetchImpl, '/giftcards');
    const netflix = (list.items || []).filter(c => /netflix/i.test(c.name));
    const us = netflix.filter(c => /\((us|usa|united states)\)/i.test(c.name));
    if (us.length !== 1) return hold('Netflix US lvlkey introuvable ou ambigu (vu : ' + (netflix.map(c => c.name).join(', ') || 'aucun') + ')');
    category = us[0];
    const d = await call(env, fetchImpl, '/giftcards/' + encodeURIComponent(category.category_id));
    const offers = (d.offers || []).filter(o => /^\s*(\$\s*75|75\s*(USD|\$))\s*$/i.test(o.name));
    if (offers.length !== 1) return hold('Carte 75 USD lvlkey introuvable ou ambiguë');
    offer = offers[0];
    balance = Number((await call(env, fetchImpl, '/balance')).balance);
  } catch (e) { return hold('lvlkey indisponible : ' + e.message); }
  const price = Number(offer.price);
  if (!(cost > 0 && price >= cost * 0.9 && price <= cost * 1.15)) return hold('Prix lvlkey anormal : ' + offer.price);
  if (!(Number(offer.stock) >= 1)) {
    if (Date.now() - new Date(job.created_at).getTime() > STOCK_WAIT_MS) return fail('Rupture de stock chez lvlkey');
    return hold('Rupture de stock chez lvlkey');
  }
  if (!(balance >= price)) return hold('Solde lvlkey insuffisant');

  const marked = (await sql`SELECT public.nova_gc_set_ref(${id}::uuid, ${REF + id}) AS r`)[0]?.r;
  if (!marked?.ok) return { skipped: 'not_marked' };
  let token = '';
  try {
    let { order } = await call(env, fetchImpl, '/orders', { items: [{ category_id: category.category_id, card_id: offer.card_id, quantity: 1 }] });
    token = order?.token || '';
    const codesOf = o => (o?.lines || []).flatMap(l => l.codes || []).map(c => String(c).trim()).filter(c => c && c.length <= 200);
    // « paid » : relire la commande termine une livraison interrompue.
    if (token && !codesOf(order).length) order = (await call(env, fetchImpl, '/orders/' + encodeURIComponent(token))).order;
    const codes = codesOf(order);
    if (!codes.length) return flag('Commande lvlkey sans code, à vérifier : ' + token);
    const r = (await sql`SELECT public.nova_gc_complete(${id}::uuid, ${REF + id}, ${JSON.stringify(codes)}::jsonb) AS r`)[0]?.r;
    return r?.ok ? { done: true } : flag('Code lvlkey non enregistré, commande : ' + token);
  } catch (e) {
    if (e.refused && !token) return fail('lvlkey a refusé : ' + e.message);
    return flag('Résultat lvlkey incertain, à vérifier : ' + (token || e.message));
  }
}

const connect = env => neon(env.BACKEND_DATABASE_URL || env.DATABASE_URL);

// La recharge du solde lvlkey doit aussi compter les Netflix 75 en attente.
export function lvlSqlWithNetflix75(env, base = null) {
  const sql = base || connect(env);
  return (strings, ...values) => {
    if (!strings[0].includes('nova_lvl_needed')) return sql(strings, ...values);
    return (async () => {
      const [bs, nf] = await Promise.all([sql(strings, ...values), sql`SELECT public.nova_lvl_netflix_needed() AS r`]);
      return [{ r: (Number(bs[0]?.r) || 0) + (Number(nf[0]?.r) || 0) }];
    })();
  };
}
