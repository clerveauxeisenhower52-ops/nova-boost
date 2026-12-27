// Relève les coûts chez les fournisseurs qui peuvent livrer chaque article, une fois par heure et par service.
// Un service toutes les 15 minutes, pour rester sous la limite de requêtes d'un passage Cloudflare.
// Jusqu'à 15 % de changement : appliqué. Au-delà : rien ne change et une alerte ntfy part (db/price-sync.sql).
// Le coût retenu est le moins cher entre FowGame et lvlkey, là où les deux peuvent livrer.
import { neon } from '@neondatabase/serverless';
import { ntfyTopic } from './alerts.js';
import { PUBG_ITEMS } from './fowgame-pubg.js';
import { sameCards } from './fowgame-giftcards.js';
import { netflixCard, robloxCard } from './lvlkey-netflix.js';
import { gameOf } from './lvlkey-retrouve.js';

const FOW = 'https://b2b.fowgame.net/api/v1';
const LVL = 'https://lvlkey.com/api/v1';
const SERVICES = ['free_fire', 'pubg_mobile', 'netflix_card_usd', 'roblox_global'];
const REGION = { netflix_card_usd: /^\s*(us|usa|united states)\s*$/i, roblox_global: /^\s*(global|worldwide)\s*$/i };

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

// Renvoie une fonction pack -> liste des prix disponibles.
async function pricer(env, fetchImpl, service) {
  const fow = path => get(fetchImpl, FOW + path, { Authorization: 'Bearer ' + env.FOWGAME_API_KEY });
  const lvl = path => get(fetchImpl, LVL + path, { 'X-API-Key': env.LVLKEY_API_KEY });
  if (service === 'free_fire' || service === 'pubg_mobile') {
    const items = service === 'pubg_mobile' ? PUBG_ITEMS : JSON.parse(env.FOWGAME_FF_ITEMS || '{}');
    let topups;
    const details = {};
    // Mêmes offres lvlkey qu'à l'achat (Free Fire : diamants LATAM seulement).
    const lvlGamePrice = async pack => {
      const game = gameOf({ service_code: service, pack_kind: pack.kind, pack_quantity: pack.quantity, player_id: 'releve' });
      if (!env.LVLKEY_API_KEY || !game) return [];
      topups ||= (await lvl('/topups')).items || [];
      let found = [];
      for (const category of topups.filter(c => game.category.test(String(c.name)))) {
        const id = category.category_id;
        details[id] ||= (await lvl('/topups/' + encodeURIComponent(id))).offers || [];
        for (const offer of details[id]) if (game.offer.test(offer.name)) found.push({ id, offer });
      }
      if (found.length > 1) found = found.filter(f => f.id === 'pubg_mobile_auto');
      return found.length === 1 ? [Number(found[0].offer.price)] : [];
    };
    return async pack => {
      const id = items[pack.code] || items[pack.code.replace(/^ff-/, '')];
      const prices = id ? [Number((await fow('/catalog/' + encodeURIComponent(id))).item?.priceUsd)] : [];
      return prices.concat(await lvlGamePrice(pack));
    };
  }
  const catalog = (await fow('/catalog?q=' + (service === 'roblox_global' ? 'Roblox' : 'Netflix') + '&limit=200')).items || [];
  let list;
  const categories = {};
  const lvlPrice = async card => {
    list ||= (await lvl('/giftcards')).items || [];
    const found = list.filter(c => card.category.test(c.name) && card.region.test(c.name));
    if (found.length !== 1) return [];
    const id = found[0].category_id;
    categories[id] ||= (await lvl('/giftcards/' + encodeURIComponent(id))).offers || [];
    const offers = categories[id].filter(o => card.offer.test(o.name));
    return offers.length === 1 && Number(offers[0].stock) >= 1 ? [Number(offers[0].price)] : [];
  };
  return async pack => {
    const job = { service_code: service, pack_code: pack.code, pack_label: pack.label };
    const hits = sameCards(catalog, job).filter(i => REGION[service].test(i.regionEn || '') && i.method !== 'gift'
      && !(i.fields || []).length && i.inStock !== false && i.purchasable !== false);
    const prices = hits.length === 1 ? [Number(hits[0].priceUsd)] : [];
    const card = env.LVLKEY_API_KEY ? robloxCard(job) || netflixCard(job) : null;
    return card ? prices.concat(await lvlPrice(card)) : prices;
  };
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
  const packs = (await sql`SELECT public.nova_sync_packs(${service}::text) AS r`)[0]?.r || [];
  const pricesOf = await pricer(env, fetchImpl, service);
  const out = {};
  for (const pack of packs) {
    try {
      const prices = (await pricesOf(pack)).filter(p => p > 0);
      if (!prices.length) { out[pack.code] = 'no_price'; continue; }
      const price = Math.min(...prices);
      const r = (await sql`SELECT public.nova_sync_cost(${service}::text, ${pack.code}::text, ${price}::numeric) AS r`)[0]?.r || {};
      out[pack.code] = r.status;
      if (r.status === 'blocked') await alertBlocked(env, fetchImpl, service + ' ' + pack.code, r.old, price);
    } catch (e) { out[pack.code] = 'error'; console.warn('Coût', service, pack.code, e?.message || e); }
  }
  return { service, ...out };
}
