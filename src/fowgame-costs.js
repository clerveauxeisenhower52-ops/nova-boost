// Relève les coûts chez les fournisseurs qui peuvent livrer chaque article, une fois par heure et par service.
// Un service toutes les 15 minutes, pour rester sous la limite de requêtes d'un passage Cloudflare.
// Jusqu'à 15 % de changement : appliqué. Au-delà : rien ne change et une alerte ntfy part (db/price-sync.sql).
// Le coût retenu est le moins cher entre FowGame et lvlkey, là où les deux peuvent livrer.
import { neon } from '@neondatabase/serverless';
import { ntfyTopic } from './alerts.js';
import { PUBG_ITEMS } from './fowgame-pubg.js';
import { catalogItems, sameCards } from './fowgame-giftcards.js';
import { cardOf, isRouted, robloxCard } from './lvlkey-netflix.js';
import { gameOf } from './lvlkey-retrouve.js';
import { BS_ITEMS } from './fowgame-bloodstrike.js';
import { LVL_PACK } from './lvlkey-bloodstrike.js';
import { findPoppoItem } from './fowgame-poppo.js';

const FOW = 'https://b2b.fowgame.net/api/v1';
const LVL = 'https://lvlkey.com/api/v1';
const SERVICES = ['free_fire', 'pubg_mobile', 'netflix_card_usd', 'roblox_global', 'nintendo_eshop_usa', 'playstation_usa', 'xbox_usa', 'blood_strike', 'free_fire_mena', 'free_fire_eu', 'poppo_live'];
const US = /^\s*(us|usa|united states)\s*$/i;
const REGION = { netflix_card_usd: US, nintendo_eshop_usa: US, playstation_usa: US, xbox_usa: US, roblox_global: /^\s*(global|worldwide)\s*$/i };
// Mêmes recherches qu'à la livraison (src/fowgame-giftcards.js).
const QUERIES = { netflix_card_usd: ['Netflix'], nintendo_eshop_usa: ['Nintendo'], playstation_usa: ['PSN', 'PlayStation'], xbox_usa: ['Xbox'], roblox_global: ['Roblox'] };

async function get(fetchImpl, url, headers) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function alertBlocked(env, fetchImpl, code, oldCost, price) {
  const topic = ntfyTopic(env.NTFY_TOPIC);
  const key = 'fow_cost_alert_' + code;
  if (!topic || await env.WAKE.get(key)) return;
  const headers = env.NTFY_TOKEN ? { Authorization: 'Bearer ' + env.NTFY_TOKEN } : {};
  const res = await fetchImpl('https://ntfy.sh/' + topic + '?title=' + encodeURIComponent('Nova Boost - Prix fournisseur') + '&priority=5', {
    method: 'POST', headers, signal: AbortSignal.timeout(10000),
    body: code + ' : ' + oldCost + ' $ -> ' + price + ' $ (plus de 15 %). Coût non modifié. Vérifie ton prix de vente.'
  });
  if (res.ok) await env.WAKE.put(key, '1', { expirationTtl: 86400 });
}

// Disponibilité d'un pack d'après chaque fournisseur qui le vend : true, false (rupture sûre) ou null (on ne sait pas).
// Gelé seulement si tous disent false ; au moindre doute, rien ne change.
export const availability = states => states.includes(true) ? true : states.length && states.every(s => s === false) ? false : null;

// Renvoie une fonction pack -> { prices, states }.
async function pricer(env, fetchImpl, service) {
  const fow = path => get(fetchImpl, FOW + path, { Authorization: 'Bearer ' + env.FOWGAME_API_KEY });
  const lvl = path => get(fetchImpl, LVL + path, { 'X-API-Key': env.LVLKEY_API_KEY });
  if (service === 'free_fire' || service === 'pubg_mobile' || service === 'free_fire_mena' || service === 'free_fire_eu') {
    // Free Fire MENA et Europe : lvlkey seul, aucun article FowGame.
    const items = service === 'pubg_mobile' ? PUBG_ITEMS : service === 'free_fire' ? JSON.parse(env.FOWGAME_FF_ITEMS || '{}') : {};
    let topups;
    const details = {};
    // Mêmes offres lvlkey qu'à l'achat (Free Fire : diamants LATAM seulement ; MENA : tous les packs).
    const lvlGamePrice = async pack => {
      const game = gameOf({ service_code: service, pack_code: pack.code, pack_kind: pack.kind, pack_quantity: pack.quantity, player_id: 'releve' });
      if (!env.LVLKEY_API_KEY || !game) return { prices: [], states: [] };
      topups ||= (await lvl('/topups')).items || [];
      let found = [];
      const matching = topups.filter(c => game.category.test(String(c.name)));
      for (const category of matching) {
        const id = category.category_id;
        details[id] ||= (await lvl('/topups/' + encodeURIComponent(id))).offers || [];
        for (const offer of details[id]) if (game.offer.test(offer.name)) found.push({ id, offer });
      }
      if (found.length > 1) found = found.filter(f => f.id === 'pubg_mobile_auto');
      if (found.length === 1) return { prices: [Number(found[0].offer.price)], states: [true] };
      return { prices: [], states: [matching.length && !found.length ? false : null] };
    };
    return async pack => {
      const id = items[pack.code] || items[pack.code.replace(/^ff-/, '')];
      const item = id ? (await fow('/catalog/' + encodeURIComponent(id))).item : null;
      const states = id ? [item ? item.inStock !== false && item.purchasable !== false : null] : [];
      const other = await lvlGamePrice(pack);
      return { prices: (id ? [Number(item?.priceUsd)] : []).concat(other.prices), states: states.concat(other.states) };
    };
  }
  const catalogs = {};
  const catalogFor = async job => {
    let items = [];
    for (const q of QUERIES[service]) {
      items = catalogs[q] ||= await catalogItems(fow, q);
      if (sameCards(items, job).length) break;
    }
    return items;
  };
  let list;
  const categories = {};
  const lvlPrice = async card => {
    list ||= (await lvl('/giftcards')).items || [];
    const found = list.filter(c => card.category.test(c.name) && card.region.test(c.name));
    if (found.length !== 1) return { prices: [], states: [null] };
    const id = found[0].category_id;
    categories[id] ||= (await lvl('/giftcards/' + encodeURIComponent(id))).offers || [];
    const offers = categories[id].filter(o => card.offer.test(o.name));
    if (offers.length !== 1) return { prices: [], states: [offers.length ? null : false] };
    const stock = Number(offers[0].stock);
    if (stock >= 1) return { prices: [Number(offers[0].price)], states: [true] };
    return { prices: [], states: [stock === 0 ? false : null] };
  };
  return async pack => {
    const job = { service_code: service, pack_code: pack.code, pack_label: pack.label };
    const card = env.LVLKEY_API_KEY ? cardOf(job) || robloxCard(job) : null;
    // Xbox 1 USD est livré par lvlkey seul : le stock FowGame ne compte pas.
    if (card && !isRouted(job)) return lvlPrice(card);
    const catalog = await catalogFor(job);
    const cards = sameCards(catalog, job).filter(i => REGION[service].test(i.regionEn || '') && i.method !== 'gift'
      && !(i.fields || []).length);
    const hits = cards.filter(i => i.inStock !== false && i.purchasable !== false);
    const prices = hits.length === 1 ? [Number(hits[0].priceUsd)] : [];
    // Catalogue vide : on ne sait pas. Carte absente d'un catalogue rempli : FowGame ne la vend pas.
    const states = hits.length ? [true] : cards.length ? [false] : catalog.length ? [] : [null];
    // Sans lvlkey pour cette carte, une carte absente chez FowGame n'est livrable nulle part.
    if (!card) return { prices, states: states.length ? states : [false] };
    const other = await lvlPrice(card);
    return { prices: prices.concat(other.prices), states: states.concat(other.states) };
  };
}

// Échec ignoré : le relevé continue même sans la migration 0067.
async function saveAvailability(sql, service, code, available) {
  if (available === null) return;
  try { await sql`SELECT public.nova_sync_availability(${service}::text, ${code}::text, ${available}::boolean)`; }
  catch (e) { console.warn('Stock', service, code, e?.message || e); }
}

// Tous les coûts d'un service en une seule requête (limite de requêtes d'un passage Cloudflare).
async function syncCostBatch(env, fetchImpl, sql, service, found, out) {
  if (!found.length) return out;
  const rows = await sql`SELECT e->>'code' AS code, e->>'cost' AS cost, public.nova_sync_cost(${service}::text, e->>'code', (e->>'cost')::numeric) AS r
    FROM jsonb_array_elements(${JSON.stringify(found)}::jsonb) AS e`;
  for (const row of rows) out[row.code] = row.r?.status;
  // Une seule alerte par passage, même si plusieurs packs sont bloqués.
  const blocked = rows.find(row => row.r?.status === 'blocked');
  if (blocked) await alertBlocked(env, fetchImpl, service + ' ' + blocked.code, blocked.r.old, Number(blocked.cost));
  return out;
}

// Blood Strike : disponibilité, puis coûts (et prix de vente par nova_sync_cost).
// Packs BS_ITEMS chez FowGame, Season Pass chez lvlkey (comme à la livraison).
export async function syncBloodStrikeStock(env, fetchImpl, sql) {
  const out = { service: 'blood_strike' };
  // Retour à FazerCards : ce relevé ne s'applique plus, rien n'est gelé.
  if (env.BLOODSTRIKE_PROVIDER === 'fazercards') return out;
  const fow = path => get(fetchImpl, FOW + path, { Authorization: 'Bearer ' + env.FOWGAME_API_KEY });
  const lvl = path => get(fetchImpl, LVL + path, { 'X-API-Key': env.LVLKEY_API_KEY });
  const stock = {};
  const found = [];
  const keep = (code, price, available) => { if (available && Number(price) > 0) found.push({ code, cost: Number(price) }); };
  const finish = async () => {
    const costs = {};
    try { await syncCostBatch(env, fetchImpl, sql, 'blood_strike', found, costs); }
    catch (e) { console.warn('Coût blood_strike', e?.message || e); }
    return { ...out, costs };
  };
  const save = async (code, available) => {
    out[code] = stock[code] = available;
    await saveAvailability(sql, 'blood_strike', code, available);
  };
  for (const [code, id] of Object.entries(BS_ITEMS)) {
    try {
      const item = (await fow('/catalog/' + encodeURIComponent(id))).item;
      const available = item ? item.inStock !== false && item.purchasable !== false : null;
      await save(code, available);
      keep(code, item?.priceUsd, available);
    } catch (e) { out[code] = 'error'; console.warn('Stock blood_strike', code, e?.message || e); }
  }
  if (!env.LVLKEY_API_KEY) return finish();
  try {
    const cats = ((await lvl('/topups')).items || []).filter(c => /blood\s*strike/i.test(c.name));
    let sold = false;
    const passes = [];
    for (const c of cats) {
      const offers = (await lvl('/topups/' + encodeURIComponent(c.category_id))).offers || [];
      for (const o of offers) if (/^season\s*pass$/i.test(String(o.name).trim())) passes.push({ category: c, offer: o });
      sold = passes.length > 0;
    }
    await save(LVL_PACK, sold ? true : cats.length ? false : null);
    // Même choix d'offre qu'à l'achat (src/lvlkey-bloodstrike.js) : serveur Global s'il y en a plusieurs.
    const chosen = passes.length > 1 ? passes.filter(f => /global/i.test(f.category.name)) : passes;
    if (chosen.length === 1) keep(LVL_PACK, chosen[0].offer.price, true);
  } catch (e) { out[LVL_PACK] = 'error'; console.warn('Stock blood_strike', LVL_PACK, e?.message || e); }
  return finish();
}

// Poppo Live : FowGame seul. Tous les packs partent en une seule requête (limite de requêtes d'un passage Cloudflare).
export async function syncPoppoCosts(env, fetchImpl, sql) {
  const out = { service: 'poppo_live' };
  // Retour à FazerCards : les coûts FowGame ne s'appliquent plus.
  if (env.POPPO_PROVIDER !== 'fowgame') return out;
  const packs = (await sql`SELECT public.nova_sync_packs(${'poppo_live'}::text) AS r`)[0]?.r || [];
  if (!packs.length) return out;
  const items = await catalogItems(path => get(fetchImpl, FOW + path, { Authorization: 'Bearer ' + env.FOWGAME_API_KEY }), 'Poppo');
  const found = [];
  for (const pack of packs) {
    const item = findPoppoItem(items, Number(pack.quantity));
    const cost = Number(item?.priceUsd);
    if (cost > 0 && item.inStock !== false && item.purchasable !== false) found.push({ code: pack.code, cost });
    else out[pack.code] = 'no_price';
  }
  return syncCostBatch(env, fetchImpl, sql, 'poppo_live', found, out);
}

export async function syncFowgameCosts(env, fetchImpl = fetch, sqlImpl = null) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!env.FOWGAME_API_KEY || !env.WAKE || (!url && !sqlImpl)) return { skipped: 'not_configured' };
  if (await env.WAKE.get('price_lock')) return { skipped: 'recent' };
  await env.WAKE.put('price_lock', '1', { expirationTtl: 900 });
  const turn = (Number(await env.WAKE.get('price_turn')) || 0) % SERVICES.length;
  await env.WAKE.put('price_turn', String(turn + 1));
  const service = SERVICES[turn];
  const sql = sqlImpl || neon(url);
  if (service === 'blood_strike') return syncBloodStrikeStock(env, fetchImpl, sql);
  if (service === 'poppo_live') return syncPoppoCosts(env, fetchImpl, sql);
  const packs = (await sql`SELECT public.nova_sync_packs(${service}::text) AS r`)[0]?.r || [];
  const pricesOf = await pricer(env, fetchImpl, service);
  const out = {};
  for (const pack of packs) {
    try {
      const found = await pricesOf(pack);
      await saveAvailability(sql, service, pack.code, availability(found.states));
      const prices = found.prices.filter(p => p > 0);
      if (!prices.length) { out[pack.code] = 'no_price'; continue; }
      const price = Math.min(...prices);
      const r = (await sql`SELECT public.nova_sync_cost(${service}::text, ${pack.code}::text, ${price}::numeric) AS r`)[0]?.r || {};
      out[pack.code] = r.status;
      if (r.status === 'blocked') await alertBlocked(env, fetchImpl, service + ' ' + pack.code, r.old, price);
    } catch (e) { out[pack.code] = 'error'; console.warn('Coût', service, pack.code, e?.message || e); }
  }
  return { service, ...out };
}
