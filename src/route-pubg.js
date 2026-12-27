// PUBG Mobile : choix entre FowGame et lvlkey (https://lvlkey.com/api-docs), comme pour Roblox.
// Le moins cher qui a l'article et le solde, au plus 15 % au-dessus du coût enregistré.
// lvlkey n'a pas de clé anti-doublon : la commande est marquée AVANT l'achat et n'est jamais rachetée.
import { offerUcCount } from './pubg.js';
import { fulfilFowgame } from './fowgame.js';
import { saveLvlToken } from './lvlkey-suivi.js';
import { ntfyTopic } from './alerts.js';

const FOW_API = 'https://b2b.fowgame.net/api/v1';
const LVL_API = 'https://lvlkey.com/api/v1';
const MAX = 1.15;
const FOW_MIN = 0.9; // prix trop bas = probablement le mauvais article
const REGIONAL = /\b(kr|korea|japan|jp|vietnam|vn|tw|taiwan|bgmi|india)\b/i;

async function fow(env, fetchImpl, path) {
  const res = await fetchImpl(FOW_API + path, { headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY }, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(String(data?.code || 'HTTP ' + res.status));
  return data;
}

async function lvl(env, fetchImpl, path, body) {
  const res = await fetchImpl(LVL_API + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-Key': env.LVLKEY_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000)
  });
  const data = await res.json().catch(() => null);
  // refused : « ok: false » explicite hors 5xx, rien n'a été débité.
  if (!res.ok || data?.ok !== true) throw Object.assign(new Error(String(data?.error || 'HTTP ' + res.status)), { refused: data?.ok === false && !(res.status >= 500) });
  return data;
}

async function fowQuote(env, fetchImpl, itemId) {
  if (!itemId) return { reason: 'article non configuré' };
  const { item } = await fow(env, fetchImpl, '/catalog/' + encodeURIComponent(itemId));
  if (!item || item.purchasable === false || item.inStock === false) return { reason: 'article indisponible' };
  const price = Number(item.priceUsd);
  const balance = await fow(env, fetchImpl, '/balance');
  if (balance.paused || !(Number(balance.availableUsd) >= price)) return { reason: 'solde insuffisant' };
  return { price };
}

// Lecture seule : offre « N UC » PUBG Mobile (Global), prix et solde lvlkey.
async function lvlQuote(env, fetchImpl, job) {
  const uc = Number(job.pack_quantity);
  const list = await lvl(env, fetchImpl, '/topups');
  const cats = (list.items || []).filter(c => /pubg\s*mobile/i.test(c.name) && !REGIONAL.test(c.name));
  let found = [];
  for (const category of cats) {
    const d = await lvl(env, fetchImpl, '/topups/' + encodeURIComponent(category.category_id));
    for (const offer of d.offers || []) {
      if (offerUcCount(String(offer.name).replace(/(\d),(\d)/g, '$1$2')) === uc) found.push({ category, offer, fields: d.fields || [] });
    }
  }
  if (found.length > 1) found = found.filter(f => f.category.category_id === 'pubg_mobile_auto');
  if (found.length !== 1) return { reason: 'offre introuvable ou ambiguë' };
  const { category, offer, fields } = found[0];
  if (fields.length !== 1 || fields[0].key !== 'player_id') return { reason: 'champs inattendus' };
  const balance = Number((await lvl(env, fetchImpl, '/balance')).balance);
  const price = Number(offer.price);
  if (!(balance >= price)) return { reason: 'solde insuffisant' };
  return { price, category, offer };
}

async function alertUncertain(env, fetchImpl, id, detail) {
  console.error('lvlkey PUBG à vérifier à la main :', id, detail);
  const topic = ntfyTopic(env.NTFY_TOPIC);
  if (!topic) return;
  const token = String(env.NTFY_TOKEN || '').trim();
  try {
    await fetchImpl('https://ntfy.sh/' + encodeURIComponent(topic) + '?title=' + encodeURIComponent('Nova Boost - PUBG') + '&priority=5&tags=warning', {
      method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, signal: AbortSignal.timeout(10000),
      body: 'Commande ' + String(id).slice(0, 8) + " : résultat lvlkey à vérifier sur lvlkey. Ne refais pas l'achat s'il existe."
    });
  } catch { /* alerte non envoyée */ }
}

async function buyLvlkey(env, sql, fetchImpl, job, { category, offer }) {
  const id = job.order_id;
  const ref = 'lvl:' + id;
  const marked = (await sql`SELECT public.nova_ff_set_ref(${id}::uuid, ${ref}) AS r`)[0]?.r;
  if (!marked?.ok) return { skipped: 'not_marked' };
  let token = '', saved = false;
  try {
    const { order } = await lvl(env, fetchImpl, '/orders', { items: [{
      kind: 'topup', category_id: category.category_id, offer_id: offer.offer_id, quantity: 1, fields: { player_id: String(job.player_id) }
    }] });
    token = order?.token || '';
    saved = await saveLvlToken(sql, id, token, 'pubg');
    if (order?.status === 'delivered') {
      await sql`SELECT public.nova_ff_complete(${id}::uuid, ${ref}) AS r`;
      return { done: true };
    }
    // Pas encore livré : lvlkey-suivi.js relit la commande.
    if (!saved) await alertUncertain(env, fetchImpl, id, order?.status);
    return { done: false, status: saved ? 'en_attente' : 'uncertain' };
  } catch (e) {
    if (e.refused && !token) {
      await sql`SELECT public.nova_ff_fail(${id}::uuid, ${'lvlkey a refusé : ' + e.message}) AS r`;
      return { refunded: true };
    }
    if (!saved) await alertUncertain(env, fetchImpl, id, e.message);
    return { done: false, status: saved ? 'en_attente' : 'uncertain' };
  }
}

// env.FOWGAME_FF_ITEMS contient ici les articles PUBG. checkAccount : joueur seul ; checkFow : joueur et prix FowGame.
export async function routePubg(env, sql, fetchImpl, job, checkAccount, checkFow) {
  const cost = Number(job.cost_usd);
  const viaFow = validate => fulfilFowgame(env, sql, fetchImpl, job, validate);
  if (!env.LVLKEY_API_KEY || !(cost > 0)) return viaFow(checkFow);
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
  const checked = async () => account;
  try {
    // Commande FowGame déjà créée : on la reprend, sans racheter ailleurs.
    const found = await fow(env, fetchImpl, '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) return viaFow(checked);
  } catch { /* FowGame injoignable : lvlkey peut prendre la commande. */ }

  const itemId = JSON.parse(env.FOWGAME_FF_ITEMS || '{}')[job.pack_code];
  const down = e => ({ reason: 'indisponible (' + e.message + ')' });
  const fits = min => q => q.price >= cost * min && q.price <= cost * MAX ? q
    : { reason: q.reason || 'prix trop élevé ou anormal (' + q.price + ')' };
  const [f, l] = await Promise.all([
    claimed === 'lvl' ? { reason: 'non consulté' } : fowQuote(env, fetchImpl, itemId).then(fits(FOW_MIN)).catch(down),
    lvlQuote(env, fetchImpl, job).then(fits(FOW_MIN)).catch(down)
  ]);
  // À prix égal, FowGame : sa clé anti-doublon est plus sûre.
  if (f.price && !(l.price < f.price)) return (await claim('fow')) === 'fow' ? viaFow(checked) : { skipped: 'other_supplier' };
  if (l.price) return (await claim('lvl')) === 'lvl' ? buyLvlkey(env, sql, fetchImpl, job, l) : { skipped: 'other_supplier' };
  return hold(('Aucun fournisseur disponible. FowGame : ' + f.reason + ' ; lvlkey : ' + l.reason).slice(0, 300));
}
