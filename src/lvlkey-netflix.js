// Cartes achetées chez lvlkey : Netflix et Roblox quand il est le moins cher, et Xbox 1 USD. API : https://lvlkey.com/api-docs
// Pas de clé anti-doublon : la commande est marquée AVANT l'achat et n'est jamais rachetée.
import { neon } from '@neondatabase/serverless';
import { saveLvlToken } from './lvlkey-suivi.js';
import { isTemporary, retryLater } from './lvlkey-refus.js';

const API = 'https://lvlkey.com/api/v1';
const REF = 'lvl:';
const STOCK_WAIT_MS = 10 * 60 * 1000;

export const isLvlRef = job => String(job.provider_reference || '').startsWith(REF);
const usd = (brand, value) => ({ brand, category: brand === 'Netflix' ? /netflix/i : /^(?!.*game ?pass).*xbox/i,
  region: /\((us|usa|united states)\)/i, offer: new RegExp('^\\s*(\\$\\s*' + value + '|' + value + '\\s*(USD|\\$))\\s*$', 'i'), label: value + ' USD' });
const robux = value => ({ brand: 'Roblox', category: /^roblox(?!\s*robux)/i, region: /\(global\)/i,
  offer: new RegExp('^\\s*' + value + '\\s*Robux\\s*$', 'i'), label: value + ' Robux' });
const CARDS = {
  'xbox_usa:xbox_1_usd': usd('Xbox', 1),
  'roblox_global:robux_100': robux(100),
  'roblox_global:robux_300': robux(300),
  'roblox_global:robux_800': robux(800),
  'roblox_global:robux_1000': robux(1000),
  'roblox_global:robux_2500': robux(2500)
};
// Netflix : tout montant « nf<valeur> ».
export const netflixCard = job => {
  const m = job.service_code === 'netflix_card_usd' && String(job.pack_code || '').match(/^nf(\d+)$/);
  return m ? usd('Netflix', Number(m[1])) : undefined;
};
export const cardOf = job => CARDS[job.service_code + ':' + job.pack_code] || netflixCard(job);
export const isLvlCard = (env, job) => !!env.LVLKEY_API_KEY && !!cardOf(job);
// Roblox : tout montant peut venir de lvlkey quand il est le moins cher à l'achat.
export const robloxCard = job => {
  const m = job.service_code === 'roblox_global' && String(job.pack_code || '').match(/^robux_(\d+)$/);
  return m ? robux(Number(m[1])) : undefined;
};
// Cartes dont le fournisseur est choisi au prix (nova_gc_claim).
export const isRouted = job => job.service_code === 'roblox_global' || job.service_code === 'netflix_card_usd';

async function call(env, fetchImpl, path, body) {
  const res = await fetchImpl(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-Key': env.LVLKEY_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000)
  });
  const data = await res.json().catch(() => null);
  // refused : réponse « ok: false » explicite, lvlkey ne débite jamais dans ce cas.
  // Une erreur 5xx n'est jamais un refus sûr : la commande a pu être créée quand même.
  if (!res.ok || data?.ok !== true) throw Object.assign(new Error(String(data?.error || 'HTTP ' + res.status)), { status: res.status, refused: data?.ok === false && !(res.status >= 500) });
  return data;
}

// Lecture seule : carte, prix, stock et solde, sans rien acheter.
export async function quoteLvlkeyCard(env, fetchImpl, card) {
  const { brand } = card;
  const list = await call(env, fetchImpl, '/giftcards');
  const seen = (list.items || []).filter(c => card.category.test(c.name));
  const us = seen.filter(c => card.region.test(c.name));
  if (us.length !== 1) return { reason: brand + ' lvlkey introuvable ou ambigu (vu : ' + (seen.map(c => c.name).join(', ') || 'aucun') + ')' };
  const category = us[0];
  const d = await call(env, fetchImpl, '/giftcards/' + encodeURIComponent(category.category_id));
  const offers = (d.offers || []).filter(o => card.offer.test(o.name));
  if (offers.length !== 1) return { reason: 'Carte ' + card.label + ' lvlkey introuvable ou ambiguë' };
  const balance = Number((await call(env, fetchImpl, '/balance')).balance);
  return { category, offer: offers[0], balance };
}

export async function fulfilLvlkeyCard(env, sql, fetchImpl, job) {
  const id = job.order_id;
  const card = cardOf(job) || robloxCard(job);
  const hold = async reason => { await sql`SELECT public.nova_gc_hold(${id}::uuid, ${reason.slice(0, 300)}) AS r`; return { held: true, reason }; };
  const fail = async reason => { await sql`SELECT public.nova_gc_fail(${id}::uuid, ${reason.slice(0, 300)}) AS r`; return { refunded: true, reason }; };
  const flag = async reason => { await sql`SELECT public.nova_gc_flag(${id}::uuid, ${reason.slice(0, 300)}) AS r`; return { done: false, status: 'a_verifier' }; };
  const cost = Number(job.cost_usd);
  let category, offer, balance;
  try {
    const quote = await quoteLvlkeyCard(env, fetchImpl, card);
    if (quote.reason) return hold(quote.reason);
    ({ category, offer, balance } = quote);
  } catch (e) { return hold('lvlkey indisponible : ' + e.message); }
  const price = Number(offer.price);
  if (!(cost > 0 && price >= cost * 0.9 && price <= cost * 1.15)) return hold('Prix lvlkey anormal : ' + offer.price);
  if (!(Number(offer.stock) >= 1)) {
    if (Date.now() - new Date(job.created_at).getTime() > STOCK_WAIT_MS) return fail('Rupture de stock chez lvlkey');
    return hold('Rupture de stock chez lvlkey');
  }
  if (!(balance >= price)) return hold('Solde lvlkey insuffisant');

  if (isRouted(job)) {
    const owner = (await sql`SELECT public.nova_gc_claim(${id}::uuid, ${'lvl'}) AS r`)[0]?.r;
    if (owner !== 'lvl') return { skipped: 'other_supplier' };
  }
  const marked = (await sql`SELECT public.nova_gc_set_ref(${id}::uuid, ${REF + id}) AS r`)[0]?.r;
  if (!marked?.ok) return { skipped: 'not_marked' };
  let token = '', saved = false;
  try {
    let { order } = await call(env, fetchImpl, '/orders', { client_ref: id, items: [{ category_id: category.category_id, card_id: offer.card_id, quantity: 1 }] });
    token = order?.token || '';
    saved = await saveLvlToken(sql, id, token, 'gc');
    const codesOf = o => (o?.lines || []).flatMap(l => l.codes || []).map(c => String(c).trim()).filter(c => c && c.length <= 200);
    // « paid » : relire la commande termine une livraison interrompue.
    if (token && !codesOf(order).length) order = (await call(env, fetchImpl, '/orders/' + encodeURIComponent(token))).order;
    const codes = codesOf(order);
    if (!codes.length && saved) return { done: false, status: 'en_attente' };
    if (!codes.length) return flag('Commande lvlkey sans code, à vérifier : ' + token);
    const r = (await sql`SELECT public.nova_gc_complete(${id}::uuid, ${REF + id}, ${JSON.stringify(codes)}::jsonb) AS r`)[0]?.r;
    return r?.ok ? { done: true } : flag('Code lvlkey non enregistré, commande : ' + token);
  } catch (e) {
    if (!token && isTemporary(e.status) && await retryLater(sql, id, e.status)) return { held: true };
    if (e.refused && !token) return fail('lvlkey a refusé : ' + e.message);
    if (saved) return { done: false, status: 'en_attente' };
    return flag('Résultat lvlkey incertain, à vérifier : ' + (token || e.message));
  }
}

const connect = env => neon(env.BACKEND_DATABASE_URL || env.DATABASE_URL);

// La recharge du solde lvlkey doit aussi compter les cartes en attente (Netflix 75, Xbox 1).
export function lvlSqlWithNetflix75(env, base = null) {
  const sql = base || connect(env);
  return (strings, ...values) => {
    if (!strings[0].includes('nova_lvl_needed')) return sql(strings, ...values);
    return (async () => {
      const [bs, nf, games] = await Promise.all([
        sql(strings, ...values),
        sql`SELECT public.nova_lvl_netflix_needed() AS r`,
        // Free Fire et PUBG ; 0 si la fonction n'existe pas encore.
        Promise.resolve(sql`SELECT public.nova_lvl_jeux_needed() AS r`).catch(() => [])
      ]);
      return [{ r: (Number(bs[0]?.r) || 0) + (Number(nf[0]?.r) || 0) + (Number(games[0]?.r) || 0) }];
    })();
  };
}
