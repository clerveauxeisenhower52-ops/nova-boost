// PUBG Mobile : choix entre FowGame et FazerCards.
// Le moins cher qui a l'article et le solde, au plus 15 % au-dessus du coût enregistré (même seuil qu'à la livraison).
// Une fois l'achat tenté chez un fournisseur (nova_gc_claim), la commande n'en change plus.
import { fulfil as fulfilFazer, getCategory, offerUcCount } from './pubg.js';
import { fulfilFowgame } from './fowgame.js';

const FOW_API = 'https://b2b.fowgame.net/api/v1';
const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX = 1.15;
const FOW_MIN = 0.9; // prix FowGame trop bas = probablement le mauvais article

async function get(fetchImpl, url, headers) {
  const res = await fetchImpl(url, { method: 'GET', headers, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) throw new Error(String(data?.code || data?.error || 'HTTP ' + res.status));
  return data;
}
const fow = (env, fetchImpl, path) => get(fetchImpl, FOW_API + path, { Authorization: 'Bearer ' + env.FOWGAME_API_KEY });
const fz = (env, fetchImpl, path) => get(fetchImpl, FZ_API + path, { 'X-API-Key': env.FAZERCARDS_API_KEY });

async function fowQuote(env, fetchImpl, itemId) {
  if (!itemId) return { reason: 'article non configuré' };
  const { item } = await fow(env, fetchImpl, '/catalog/' + encodeURIComponent(itemId));
  if (!item || item.purchasable === false || item.inStock === false) return { reason: 'article indisponible' };
  const price = Number(item.priceUsd);
  const balance = await fow(env, fetchImpl, '/balance');
  if (balance.paused || !(Number(balance.availableUsd) >= price)) return { reason: 'solde insuffisant' };
  return { price };
}

async function fazerQuote(env, fetchImpl, job) {
  const category = await getCategory(env, fetchImpl);
  if (!category) return { reason: 'catégorie introuvable' };
  const offers = (await fz(env, fetchImpl, '/topups/offers?category_id=' + encodeURIComponent(category.category_id))).offers || [];
  const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const uc = Number(job.pack_quantity);
  const byUc = offers.filter(o => offerUcCount(o.name) === uc);
  const offer = offers.find(o => job.fazer_offer_id && String(o.offer_id) === String(job.fazer_offer_id))
    || offers.find(o => job.fazer_product && norm(o.name) === norm(job.fazer_product))
    || (byUc.length === 1 ? byUc[0] : null);
  // Même contrôle qu'à la livraison : sinon la commande resterait bloquée chez FazerCards.
  if (!offer || offerUcCount(offer.name) !== uc) return { reason: 'offre introuvable ou différente du pack' };
  const price = Number(offer.price_usd);
  const balance = Number((await fz(env, fetchImpl, '/balance')).balance);
  if (!(balance >= price)) return { reason: 'solde insuffisant' };
  return { price };
}

// FazerCards redemande la vérification du compte : elle est déjà faite (G2Bulk), on lui répond sans rappeler.
const checkedFetch = fetchImpl => (url, options) => {
  if (!String(url).endsWith('/topups/validate-id')) return fetchImpl(url, options);
  const data = options?.method === 'POST' ? { ok: true, valid: true }
    : { ok: true, items: [{ name: 'PUBG Mobile', category_id: 'pubg', fields: [{ key: 'player_id' }] }] };
  return Promise.resolve({ ok: true, status: 200, json: async () => data });
};

// env.FOWGAME_FF_ITEMS contient ici les articles PUBG. checkAccount : joueur seul ; checkFow : joueur et prix FowGame.
export async function routePubg(env, sql, fetchImpl, job, checkAccount, checkFow) {
  const cost = Number(job.cost_usd);
  const viaFow = validate => fulfilFowgame(env, sql, fetchImpl, job, validate);
  if (!env.FAZERCARDS_API_KEY || !(cost > 0)) return viaFow(checkFow);
  const claim = async supplier => (await sql`SELECT public.nova_gc_claim(${job.order_id}::uuid, ${supplier}) AS r`)[0]?.r;
  const hold = async reason => { await sql`SELECT public.nova_ff_hold(${job.order_id}::uuid, ${reason}) AS r`; return { held: true, reason }; };
  const claimed = await claim(null);
  if (claimed === 'fow') return viaFow(checkFow);

  const account = await checkAccount(job);
  if (account.invalid) {
    await sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${account.invalid}) AS r`;
    return { refunded: true, reason: account.invalid };
  }
  if (account.wait) return hold(account.wait);
  const viaFazer = () => fulfilFazer(env, sql, checkedFetch(fetchImpl), job);
  // Reprise : FazerCards reçoit la même clé anti-doublon, donc jamais deux recharges.
  if (claimed === 'fzr') return viaFazer();

  const checked = async () => account;
  try {
    const found = await fow(env, fetchImpl, '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) return viaFow(checked);
  } catch { /* FowGame injoignable : FazerCards peut prendre la commande, le verrou protège les achats faits. */ }

  const itemId = JSON.parse(env.FOWGAME_FF_ITEMS || '{}')[job.pack_code];
  const down = e => ({ reason: 'indisponible (' + e.message + ')' });
  const fits = min => q => q.price >= cost * min && q.price <= cost * MAX ? q
    : { reason: q.reason || 'prix trop élevé ou anormal (' + q.price + ')' };
  const [f, z] = await Promise.all([
    fowQuote(env, fetchImpl, itemId).then(fits(FOW_MIN)).catch(down),
    fazerQuote(env, fetchImpl, job).then(fits(0.5)).catch(down)
  ]);
  if (f.price && !(z.price < f.price)) return viaFow(checked);
  if (z.price) return (await claim('fzr')) === 'fzr' ? viaFazer() : { skipped: 'other_supplier' };
  return hold(('Aucun fournisseur disponible. FowGame : ' + f.reason + ' ; FazerCards : ' + z.reason).slice(0, 300));
}
