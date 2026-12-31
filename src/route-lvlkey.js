// Free Fire et PUBG Mobile : choix entre FowGame et lvlkey (https://lvlkey.com/api-docs), comme pour Roblox.
// Le moins cher qui a l'article et le solde, au plus 15 % au-dessus du coût enregistré.
// lvlkey n'a pas de clé anti-doublon : la commande est marquée AVANT l'achat et n'est jamais rachetée.
import { offerUcCount } from './pubg.js';
import { fulfilFowgame, sweepFreeFireFowgame, REF } from './fowgame.js';
import { saveLvlToken } from './lvlkey-suivi.js';
import { gameOf } from './lvlkey-retrouve.js';
import { ntfyTopic } from './alerts.js';
import { isTemporary, retryLater } from './lvlkey-refus.js';

const FOW_API = 'https://b2b.fowgame.net/api/v1';
const LVL_API = 'https://lvlkey.com/api/v1';
const MAX = 1.15;
const FOW_MIN = 0.9; // prix trop bas = probablement le mauvais article
const REFUND_AFTER = 10 * 60 * 1000; // rupture chez tous les fournisseurs : remboursement après 10 minutes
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
  if (!res.ok || data?.ok !== true) throw Object.assign(new Error(String(data?.error || 'HTTP ' + res.status)), { status: res.status, refused: data?.ok === false && !(res.status >= 500) });
  return data;
}

async function fowQuote(env, fetchImpl, itemId) {
  if (!itemId) return { reason: 'article non configuré', none: true };
  const { item } = await fow(env, fetchImpl, '/catalog/' + encodeURIComponent(itemId));
  if (!item || item.purchasable === false || item.inStock === false) return { reason: 'article indisponible', gone: true };
  const price = Number(item.priceUsd);
  const balance = await fow(env, fetchImpl, '/balance');
  if (balance.paused) return { reason: 'achats suspendus' };
  if (!(Number(balance.availableUsd) >= price)) return { reason: 'solde insuffisant', short: price };
  return { price };
}

const plain = name => String(name).replace(/(\d),(\d)/g, '$1$2');
const PUBG = {
  label: 'PUBG', preferred: 'pubg_mobile_auto',
  category: name => /pubg\s*mobile/i.test(name) && !REGIONAL.test(name),
  offer: (name, job) => offerUcCount(plain(name)) === Number(job.pack_quantity)
};
// Comptes NA : édition « Latin America » (LATAM). Diamants au montant exact ; les abonnements restent chez FowGame.
const FREE_FIRE = {
  label: 'Free Fire',
  category: name => /free\s*fire/i.test(name) && /latam|latin\s*america/i.test(name),
  offer: (name, job) => job.pack_kind === 'diamonds'
    && Number(plain(name).match(/^\s*(\d+)\s*diamonds?\s*$/i)?.[1]) === Number(job.pack_quantity)
};

// Lecture seule : offre, prix et solde lvlkey.
async function lvlQuote(env, fetchImpl, job, game) {
  // Les abonnements Free Fire ne sont jamais achetés chez lvlkey.
  if (game === FREE_FIRE && job.pack_kind !== 'diamonds') return { reason: 'non vendu', none: true };
  const list = await lvl(env, fetchImpl, '/topups');
  const cats = (list.items || []).filter(c => game.category(String(c.name)));
  let found = [];
  for (const category of cats) {
    const d = await lvl(env, fetchImpl, '/topups/' + encodeURIComponent(category.category_id));
    for (const offer of d.offers || []) {
      if (game.offer(offer.name, job)) found.push({ category, offer, fields: d.fields || [] });
    }
  }
  if (found.length > 1) found = found.filter(f => f.category.category_id === game.preferred);
  if (found.length !== 1) return { reason: 'offre introuvable ou ambiguë', gone: cats.length > 0 && !found.length };
  const { category, offer, fields } = found[0];
  if (fields.length !== 1 || fields[0].key !== 'player_id') return { reason: 'champs inattendus' };
  const balance = Number((await lvl(env, fetchImpl, '/balance')).balance);
  const price = Number(offer.price);
  if (!(balance >= price)) return { reason: 'solde insuffisant', short: price };
  return { price, category, offer };
}

async function alertUncertain(env, fetchImpl, id, detail) {
  console.error('lvlkey à vérifier à la main :', id, detail);
  const topic = ntfyTopic(env.NTFY_TOPIC);
  if (!topic) return;
  const token = String(env.NTFY_TOKEN || '').trim();
  try {
    await fetchImpl('https://ntfy.sh/' + encodeURIComponent(topic) + '?title=' + encodeURIComponent('Nova Boost - lvlkey') + '&priority=5&tags=warning', {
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
    const { order } = await lvl(env, fetchImpl, '/orders', { client_ref: id, items: [{
      kind: 'topup', category_id: category.category_id, offer_id: offer.offer_id, quantity: 1, fields: { player_id: String(job.player_id) }
    }] });
    token = order?.token || '';
    // « pubg » : suivi clos par nova_ff_complete, valable aussi pour Free Fire.
    saved = await saveLvlToken(sql, id, token, 'pubg');
    if (order?.status === 'delivered') {
      await sql`SELECT public.nova_ff_complete(${id}::uuid, ${ref}) AS r`;
      return { done: true };
    }
    // Pas encore livré : lvlkey-suivi.js relit la commande.
    if (!saved) await alertUncertain(env, fetchImpl, id, order?.status);
    return { done: false, status: saved ? 'en_attente' : 'uncertain' };
  } catch (e) {
    if (!token && isTemporary(e.status) && await retryLater(sql, id, e.status)) {
      // Solde insuffisant : noté pour que la recharge envoie le manque.
      if (e.status === 402) await sql`SELECT public.nova_lvl_missed(${id}::uuid, ${Number(offer.price)}) AS r`;
      return { held: true };
    }
    if (e.refused && !token) {
      await sql`SELECT public.nova_ff_fail(${id}::uuid, ${'lvlkey a refusé : ' + e.message}) AS r`;
      return { refunded: true };
    }
    if (!saved) await alertUncertain(env, fetchImpl, id, e.message);
    return { done: false, status: saved ? 'en_attente' : 'uncertain' };
  }
}

// env.FOWGAME_FF_ITEMS contient les articles FowGame du jeu. checkAccount : joueur seul ; checkFow : joueur et prix FowGame.
async function route(env, sql, fetchImpl, job, checkAccount, checkFow, game) {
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
  let noFowOrder = false;
  try {
    // Commande FowGame déjà créée : on la reprend, sans racheter ailleurs.
    const found = await fow(env, fetchImpl, '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) return viaFow(checked);
    noFowOrder = true;
  } catch { /* FowGame injoignable : lvlkey peut prendre la commande. */ }

  const itemId = JSON.parse(env.FOWGAME_FF_ITEMS || '{}')[job.pack_kind === 'diamonds' ? String(job.pack_quantity) : job.pack_code];
  const down = e => ({ reason: 'indisponible (' + e.message + ')' });
  const fits = min => q => q.price >= cost * min && q.price <= cost * MAX ? q
    : q.gone || q.none ? q : { reason: q.reason || 'prix trop élevé ou anormal (' + q.price + ')', short: q.short };
  const [f, l] = await Promise.all([
    claimed === 'lvl' ? { reason: 'non consulté' } : fowQuote(env, fetchImpl, itemId).then(fits(FOW_MIN)).catch(down),
    lvlQuote(env, fetchImpl, job, game).then(fits(FOW_MIN)).catch(down)
  ]);
  // lvlkey serait choisi mais son solde manque : on le note pour la recharge, sans faire attendre le client.
  // Jamais quand FowGame est moins cher ou égal, même si son solde manque aussi : la recharge va au moins cher.
  const fowCheaper = f.price <= l.short || (f.short >= cost * FOW_MIN && f.short <= l.short);
  if (l.short >= cost * FOW_MIN && l.short <= cost * MAX && !fowCheaper) {
    try { await sql`SELECT public.nova_lvl_missed(${job.order_id}::uuid, ${l.short}) AS r`; }
    catch (e) { console.error('lvlkey manque non noté :', e?.message || e); }
  }
  // À prix égal, FowGame : sa clé anti-doublon est plus sûre.
  if (f.price && !(l.price < f.price)) return (await claim('fow')) === 'fow' ? viaFow(checked) : { skipped: 'other_supplier' };
  if (l.price) return (await claim('lvl')) === 'lvl' ? buyLvlkey(env, sql, fetchImpl, job, l) : { skipped: 'other_supplier' };
  // Rupture sûre partout (ni solde, ni prix, ni panne) et aucun achat en cours : le client est remboursé.
  const out = q => q.gone || q.none;
  if (noFowOrder && out(f) && out(l) && (f.gone || l.gone) && Date.now() - Date.parse(job.created_at) > REFUND_AFTER) {
    await sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${'Rupture de stock chez les fournisseurs'}) AS r`;
    return { refunded: true, reason: 'rupture de stock' };
  }
  return hold(('Aucun fournisseur disponible. FowGame : ' + f.reason + ' ; lvlkey : ' + l.reason).slice(0, 300));
}

export const routePubg = (env, sql, fetchImpl, job, checkAccount, checkFow) => route(env, sql, fetchImpl, job, checkAccount, checkFow, PUBG);
export const routeFreeFire = (env, sql, fetchImpl, job, validate) => route(env, sql, fetchImpl, job, validate, validate, FREE_FIRE);

// Free Fire MENA et Europe : lvlkey seul, mêmes garde-fous de prix et de solde.
export async function routeFreeFireMena(env, sql, fetchImpl, job, checkAccount) {
  const cost = Number(job.cost_usd);
  const hold = async reason => { await sql`SELECT public.nova_ff_hold(${job.order_id}::uuid, ${reason}) AS r`; return { held: true, reason }; };
  const refund = async reason => { await sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${reason}) AS r`; return { refunded: true, reason }; };
  const known = gameOf(job);
  if (!env.LVLKEY_API_KEY || !(cost > 0) || !known) return hold('Livraison lvlkey non configurée');
  const account = await checkAccount(job);
  if (account.invalid) return refund(account.invalid);
  if (account.wait) return hold(account.wait);

  const game = { category: name => known.category.test(name), offer: name => known.offer.test(name) };
  const q = await lvlQuote(env, fetchImpl, job, game).catch(e => ({ reason: 'indisponible (' + e.message + ')' }));
  const fits = price => price >= cost * FOW_MIN && price <= cost * MAX;
  if (fits(q.price)) return buyLvlkey(env, sql, fetchImpl, job, q);
  if (fits(q.short)) {
    try { await sql`SELECT public.nova_lvl_missed(${job.order_id}::uuid, ${q.short}) AS r`; }
    catch (e) { console.error('lvlkey manque non noté :', e?.message || e); }
  }
  // Offre absente d'une catégorie existante depuis plus de 10 minutes : le client est remboursé.
  if (q.gone && Date.now() - Date.parse(job.created_at) > REFUND_AFTER) return refund('Rupture de stock chez le fournisseur');
  return hold(('lvlkey : ' + (q.reason || 'prix trop élevé ou anormal (' + q.price + ')')).slice(0, 300));
}

// Nouvelles commandes MENA seulement ; le suivi est fait par lvlkey-suivi.js.
export async function sweepFreeFireMena(env, sql, checkAccount, fetchImpl = fetch) {
  const work = (await sql`SELECT public.nova_ffm_work(5) AS r`)[0]?.r || {};
  const out = [];
  for (const job of work.new || []) out.push({ id: job.order_id, ...(await routeFreeFireMena(env, sql, fetchImpl, job, checkAccount)) });
  return { ok: true, processed: out.length, results: out };
}

// Même livraison que MENA, sur les commandes Europe.
export async function sweepFreeFireEu(env, sql, checkAccount, fetchImpl = fetch) {
  const work = (await sql`SELECT public.nova_ffe_work(5) AS r`)[0]?.r || {};
  const out = [];
  for (const job of work.new || []) out.push({ id: job.order_id, ...(await routeFreeFireMena(env, sql, fetchImpl, job, checkAccount)) });
  return { ok: true, processed: out.length, results: out };
}

// Remplace sweepFreeFireFowgame dans entry-fow.js : nouvelles commandes routées, suivi FowGame inchangé.
export async function sweepFreeFireRouted(env, sql, validate, fetchImpl = fetch) {
  const work = (await sql`SELECT public.nova_ff_work(5) AS r`)[0]?.r || {};
  const out = [];
  for (const job of work.new || []) out.push({ id: job.order_id, ...(await routeFreeFire(env, sql, fetchImpl, job, validate)) });
  // Les commandes « lvl: » sont suivies par lvlkey-suivi.js.
  const track = (work.track || []).filter(j => String(j.provider_reference || '').startsWith(REF));
  if (track.length) {
    const followOnly = (strings, ...values) => strings[0].includes('nova_ff_work')
      ? Promise.resolve([{ r: { new: [], track } }]) : sql(strings, ...values);
    await sweepFreeFireFowgame(env, followOnly, validate, fetchImpl);
  }
  return { ok: true, processed: out.length + track.length, results: out };
}
