// Met à jour freefire_pack_costs.cost_usd avec les prix FowGame, une fois par heure. Les prix de vente HTG ne changent pas.
// Baisse ou hausse jusqu'à 15 % : appliquée. Au-delà : rien ne change et une alerte ntfy est envoyée (une par jour et par pack).
// La règle est appliquée par la fonction SQL nova_ff_update_cost (db/fowgame-costs.sql).
import { neon } from '@neondatabase/serverless';
import { ntfyTopic } from './alerts.js';

const API = 'https://b2b.fowgame.net/api/v1';

async function alertBlocked(env, fetchImpl, code, oldCost, price) {
  const topic = ntfyTopic(env.NTFY_TOPIC);
  const key = 'fow_cost_alert_' + code;
  if (!topic || await env.WAKE.get(key)) return;
  const headers = env.NTFY_TOKEN ? { Authorization: 'Bearer ' + env.NTFY_TOKEN } : {};
  const res = await fetchImpl('https://ntfy.sh/' + topic + '?title=' + encodeURIComponent('Nova Boost - Hausse FowGame') + '&priority=5', {
    method: 'POST', headers, signal: AbortSignal.timeout(10000),
    body: code + ' : ' + oldCost + ' $ -> ' + price + ' $ (plus de 15 %). Coût non modifié, commandes en attente. Vérifie ton prix de vente.'
  });
  if (res.ok) await env.WAKE.put(key, '1', { expirationTtl: 86400 });
}

export async function syncFowgameCosts(env, fetchImpl = fetch, sqlImpl = null) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!env.FOWGAME_API_KEY || !env.WAKE || (!url && !sqlImpl)) return { skipped: 'not_configured' };
  if (await env.WAKE.get('fow_costs')) return { skipped: 'recent' };
  await env.WAKE.put('fow_costs', '1', { expirationTtl: 3600 });
  const sql = sqlImpl || neon(url);
  const items = JSON.parse(env.FOWGAME_FF_ITEMS || '{}');
  const out = {};
  for (const [key, itemId] of Object.entries(items)) {
    const code = /^\d+$/.test(key) ? 'ff-' + key : key;
    try {
      const res = await fetchImpl(API + '/catalog/' + encodeURIComponent(itemId), {
        headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY }, signal: AbortSignal.timeout(15000)
      });
      const price = Number((await res.json())?.item?.priceUsd);
      if (!res.ok || !(price > 0)) { out[code] = 'no_price_' + res.status; continue; }
      const rows = await sql`SELECT public.nova_ff_update_cost(${code}::text, ${price}::numeric) AS r`;
      const r = rows[0]?.r || {};
      out[code] = r.status;
      if (r.status === 'blocked') await alertBlocked(env, fetchImpl, code, r.old, price);
    } catch (e) { out[code] = 'error'; console.warn('Coût FowGame', code, e?.message || e); }
  }
  return out;
}
