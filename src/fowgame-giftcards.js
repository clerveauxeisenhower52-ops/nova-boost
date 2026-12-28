// Netflix et Nintendo livrés par FowGame. Inactif tant que GIFTCARDS_PROVIDER !== 'fowgame'. Apple reste chez FazerCards.
// Seule une carte de région US est achetée ; au moindre doute la commande reste en attente.
import { neon } from '@neondatabase/serverless';
import { sweepGiftCards } from './giftcards.js';
import { fulfilLvlkeyCard, isLvlCard, isLvlRef, isRouted, netflixCard, quoteLvlkeyCard, robloxCard } from './lvlkey-netflix.js';

const API = 'https://b2b.fowgame.net/api/v1';
const REF = 'fow:';
const BRANDS = { netflix_card_usd: /netflix/i, nintendo_eshop_usa: /nintendo/i, playstation_usa: /playstation|psn/i, xbox_usa: /^(?!.*game ?pass).*xbox/i, roblox_global: /^(?!.*(xbox|gamepass)).*roblox/i };
const SEARCH = { netflix_card_usd: ['Netflix'], nintendo_eshop_usa: ['Nintendo'], playstation_usa: ['PSN', 'PlayStation'], xbox_usa: ['Xbox'], roblox_global: ['Roblox'] };
const REFILL_MARGIN = 1.08;
const STOCK_WAIT_MS = 10 * 60 * 1000;

export const giftOnFowgame = env => env.GIFTCARDS_PROVIDER === 'fowgame' && !!env.FOWGAME_API_KEY
  && env.GIFTCARDS_AUTOFULFIL === 'true' && env.GIFTCARDS_AUTOFULFIL_APPROVED === 'true';

const dbUrl = env => env.BACKEND_DATABASE_URL || env.DATABASE_URL;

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

// Le catalogue est servi par pages de 200 articles au plus : on les lit toutes.
export async function catalogItems(get, q) {
  const items = [];
  for (let offset = 0; offset < 2000; offset += 200) {
    const page = await get('/catalog?q=' + q + '&limit=200&offset=' + offset);
    const got = page.items || [];
    items.push(...got);
    if (got.length < 200 || items.length >= Number(page.total)) break;
  }
  return items;
}

// Valeur faciale : « 15 USD », « $15 », « 15$ », suivie au plus d'un nom « … gift card ».
export function faceValue(label) {
  const m = String(label || '').match(/^\s*(?:(?:\$|USD)\s*(\d+)|(\d+)\s*(?:USD|\$))(?:\s+\D*gift\s*card)?\s*$/i);
  return m ? Number(m[1] || m[2]) : null;
}

// Roblox : montant en Robux et carte mondiale, au lieu d'une valeur en USD et d'une région US.
export function robuxValue(label) {
  const m = String(label || '').match(/^\s*(\d[\d ,]*?)\s*Robux\s*$/i);
  return m ? Number(m[1].replace(/[ ,]/g, '')) : null;
}
const REGION_US = /^\s*(us|usa|united states)\s*$/i;
const REGION_WORLD = /^\s*(global|worldwide)\s*$/i;

export function sameCards(items, job) {
  if (job.service_code === 'roblox_global') {
    const robux = robuxValue(job.pack_label);
    return items.filter(i => BRANDS.roblox_global.test(i.nameEn || '') && robux && robuxValue(i.labelEn || i.label) === robux);
  }
  const value = Number(String(job.pack_label || '').match(/(\d+)\s*USD/i)?.[1]);
  return items.filter(i => BRANDS[job.service_code]?.test(i.nameEn || '') && faceValue(i.labelEn || i.label) === value);
}

export function findCard(items, job) {
  const cost = Number(job.cost_usd);
  const region = job.service_code === 'roblox_global' ? REGION_WORLD : REGION_US;
  const hits = sameCards(items, job).filter(i => region.test(i.regionEn || '')
    && i.method !== 'gift' && !(i.fields || []).length
    && Number(i.priceUsd) >= cost * 0.9 && Number(i.priceUsd) <= cost * 1.15);
  return hits.length === 1 ? hits[0] : null;
}

const hold = async (sql, job, reason) => { await sql`SELECT public.nova_gc_hold(${job.order_id}::uuid, ${reason}) AS r`; return { held: true, reason }; };
const fail = async (sql, job, reason) => { await sql`SELECT public.nova_gc_fail(${job.order_id}::uuid, ${reason}) AS r`; return { refunded: true, reason }; };

async function settle(env, sql, fetchImpl, job, order) {
  if (['failed', 'rejected', 'price_changed'].includes(order.state)) return fail(sql, job, 'Fowgame : ' + order.state);
  if (order.state !== 'done') return { done: false, status: 'processing' };
  try {
    const d = await fow(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(order.id) + '/codes');
    const codes = (d.codes || []).map(c => String(c.code || '').trim()).filter(c => c && c.length <= 200);
    if (!codes.length) {
      await sql`SELECT public.nova_gc_flag(${job.order_id}::uuid, ${'Commande FowGame terminée sans code : ' + order.id}) AS r`;
      return { done: false, status: 'completed_no_cards' };
    }
    const rows = await sql`SELECT public.nova_gc_complete(${job.order_id}::uuid, ${REF + order.id}, ${JSON.stringify(codes)}::jsonb) AS r`;
    return { done: rows[0]?.r?.ok === true };
  } catch (e) {
    console.warn('Cartes FowGame, codes à relire :', job.order_id, e?.message || e);
    return { done: false, status: 'codes_error' };
  }
}

async function fulfil(env, sql, fetchImpl, job) {
  const setRef = order => sql`SELECT public.nova_gc_set_ref(${job.order_id}::uuid, ${REF + order.id}) AS r`;
  try {
    // Commande déjà créée au passage précédent : reprise sans racheter.
    const found = await fow(env, fetchImpl, 'GET', '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) { await setRef(found.orders[0]); return settle(env, sql, fetchImpl, job, found.orders[0]); }
    if (!Number(job.cost_usd)) return hold(sql, job, 'Coût non configuré pour ' + job.pack_label);

    let items = [];
    for (const q of SEARCH[job.service_code]) {
      items = await catalogItems(path => fow(env, fetchImpl, 'GET', path), q);
      if (sameCards(items, job).length) break;
    }
    const item = findCard(items, job);
    if (!item) {
      const regions = [...new Set(sameCards(items, job).map(i => i.regionEn || '?'))].join(', ') || 'aucune';
      return hold(sql, job, ('Carte FowGame introuvable ou ambiguë pour ' + job.pack_label + ' (régions vues : ' + regions + ')').slice(0, 300));
    }
    if (item.inStock === false || item.purchasable === false) {
      if (Date.now() - new Date(job.created_at).getTime() > STOCK_WAIT_MS) return fail(sql, job, 'Rupture de stock chez FowGame');
      return hold(sql, job, 'Rupture de stock chez FowGame');
    }
    const price = Number(item.priceUsd);
    const balance = await fow(env, fetchImpl, 'GET', '/balance');
    if (balance.paused || !(Number(balance.availableUsd) >= price)) return hold(sql, job, 'Solde Fowgame insuffisant ou achats suspendus');

    if (isRouted(job)) {
      const owner = (await sql`SELECT public.nova_gc_claim(${job.order_id}::uuid, ${'fow'}) AS r`)[0]?.r;
      if (owner !== 'fow') return { skipped: 'other_supplier' };
    }
    const order = await fow(env, fetchImpl, 'POST', '/orders', { itemId: item.id, qty: 1, clientOrderId: job.order_id, expectedPriceUsd: price });
    if (!order.id) return hold(sql, job, 'Réponse Fowgame sans numéro de commande');
    await setRef(order);
    return settle(env, sql, fetchImpl, job, order);
  } catch (e) {
    if (e.status === 400 && e.code === 'VALIDATION') return fail(sql, job, 'Fowgame a refusé la commande');
    return hold(sql, job, 'Erreur Fowgame (' + (e.code || e.status || 'réseau') + ')');
  }
}

// Roblox et Netflix : à chaque commande, le moins cher qui a le stock et le solde.
// Plafond au-dessus du coût de référence : 10 % pour Roblox, 15 % pour Netflix.
// Une fois l'achat tenté chez un fournisseur (nova_gc_claim), la commande n'en change plus.
export async function routeCard(env, sql, fetchImpl, job) {
  const cost = Number(job.cost_usd);
  const card = robloxCard(job) || netflixCard(job);
  if (!env.LVLKEY_API_KEY || !card || !(cost > 0)) return fulfil(env, sql, fetchImpl, job);
  const claimed = (await sql`SELECT public.nova_gc_claim(${job.order_id}::uuid, ${null}) AS r`)[0]?.r;
  if (claimed === 'lvl') return fulfilLvlkeyCard(env, sql, fetchImpl, job);
  if (claimed === 'fow') return fulfil(env, sql, fetchImpl, job);

  const max = job.service_code === 'roblox_global' ? 1.10 : 1.15;
  const fits = price => price >= cost * 0.9 && price <= cost * max;
  const fowQuote = async () => {
    const found = await fow(env, fetchImpl, 'GET', '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) return { existing: true };
    let items = [];
    for (const q of SEARCH[job.service_code]) items = await catalogItems(path => fow(env, fetchImpl, 'GET', path), q);
    const item = findCard(items, job);
    if (!item) return { reason: 'carte introuvable' };
    if (item.inStock === false || item.purchasable === false) return { reason: 'rupture de stock', stock: true };
    const price = Number(item.priceUsd);
    if (!fits(price)) return { reason: 'prix trop élevé ou anormal (' + price + ')' };
    const balance = await fow(env, fetchImpl, 'GET', '/balance');
    if (balance.paused) return { reason: 'achats suspendus' };
    if (!(Number(balance.availableUsd) >= price)) return { reason: 'solde insuffisant', short: price };
    return { price };
  };
  const lvlQuote = async () => {
    const q = await quoteLvlkeyCard(env, fetchImpl, card);
    if (q.reason) return { reason: 'carte introuvable' };
    if (!(Number(q.offer.stock) >= 1)) return { reason: 'rupture de stock', stock: true };
    const price = Number(q.offer.price);
    if (!fits(price)) return { reason: 'prix trop élevé ou anormal (' + price + ')' };
    if (!(q.balance >= price)) return { reason: 'solde insuffisant', short: price };
    return { price };
  };
  const down = e => ({ reason: 'indisponible (' + (e.code || e.status || e.message) + ')' });
  const [f, l] = await Promise.all([fowQuote().catch(down), lvlQuote().catch(down)]);
  if (f.existing) return fulfil(env, sql, fetchImpl, job);
  // À prix égal, FowGame : sa clé anti-doublon est plus sûre.
  if (f.price && !(l.price < f.price)) return fulfil(env, sql, fetchImpl, job);
  if (l.price) return fulfilLvlkeyCard(env, sql, fetchImpl, job);
  // Aucun des deux ne peut payer : la recharge va au moins cher. Ce texte sert au calcul de la recharge lvlkey.
  if (f.short && l.short && f.short <= l.short) l.reason = 'solde bas, FowGame moins cher';
  const reason = ('Aucun fournisseur disponible. FowGame : ' + f.reason + ' ; lvlkey : ' + l.reason).slice(0, 300);
  if (f.stock && l.stock && Date.now() - new Date(job.created_at).getTime() > STOCK_WAIT_MS) return fail(sql, job, reason);
  return hold(sql, job, reason);
}
export const routeRoblox = routeCard;

export async function sweepGiftCardsFowgame(env, fetchImpl = fetch, sqlImpl = null) {
  const sql = sqlImpl || neon(dbUrl(env));
  const work = (await sql`SELECT public.nova_gc_work(5) AS r`)[0]?.r || {};
  const isFow = j => String(j.provider_reference || '').startsWith(REF);
  // Apple et les anciennes commandes FazerCards restent traités par src/giftcards.js.
  const fazer = { new: (work.new || []).filter(j => !BRANDS[j.service_code]), track: (work.track || []).filter(j => !isFow(j) && !isLvlRef(j)) };
  if (fazer.new.length || fazer.track.length) {
    const fazerOnly = (strings, ...values) => strings[0].includes('nova_gc_work')
      ? Promise.resolve([{ r: fazer }]) : sql(strings, ...values);
    await sweepGiftCards(env, fetchImpl, fazerOnly);
  }
  const out = [];
  for (const job of (work.new || []).filter(j => BRANDS[j.service_code])) {
    const buy = isRouted(job) ? routeCard : isLvlCard(env, job) ? fulfilLvlkeyCard : fulfil;
    out.push({ id: job.order_id, ...(await buy(env, sql, fetchImpl, job)) });
  }
  for (const job of (work.track || []).filter(isFow)) {
    try {
      const order = await fow(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(job.provider_reference.slice(REF.length)));
      out.push({ id: job.order_id, ...(await settle(env, sql, fetchImpl, job, order)) });
    } catch (e) { console.warn('Cartes FowGame suivi :', job.order_id, e.message); }
  }
  return { ok: true, processed: out.length + fazer.new.length + fazer.track.length, results: out };
}

// La recharge FowGame doit aussi compter les cartes en attente.
export function refillSqlWithGiftCards(env, base = null) {
  const sql = base || neon(dbUrl(env));
  return (strings, ...values) => {
    if (!strings[0].includes('nova_fow_refill_state')) return sql(strings, ...values);
    return (async () => {
      const db = neon(dbUrl(env));
      const [current, cards, lvl] = await Promise.all([
        sql(strings, ...values),
        db`SELECT public.nova_refill_state(${Object.keys(BRANDS)}::text[]) AS r`,
        // Les cartes achetées chez lvlkey ne comptent pas pour FowGame.
        env.LVLKEY_API_KEY ? db`SELECT public.nova_lvl_netflix_needed() AS r`.catch(() => []) : []
      ]);
      const state = current[0]?.r || {};
      // nova_lvl_netflix_needed inclut une marge de 5 %, retirée ici.
      const cardsNeeded = Math.max(0, (Number(cards[0]?.r?.needed_usd) || 0) - (Number(lvl[0]?.r) || 0) / 1.05);
      const needed = (Number(state.needed_usd) || 0) + cardsNeeded * REFILL_MARGIN;
      return [{ r: { ...state, needed_usd: needed } }];
    })();
  };
}
