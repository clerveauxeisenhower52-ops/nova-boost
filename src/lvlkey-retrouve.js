// Retrouve le numéro d'un achat lvlkey quand la réponse s'est perdue (ex. HTTP 500 alors que la commande existe).
// N'achète jamais rien : il rattache seulement le numéro, puis lvlkey-suivi.js récupère le code ou la livraison.
// Au moindre doute (deux achats possibles), rien n'est rattaché et la commande reste « à vérifier ».
import { cardOf, robloxCard } from './lvlkey-netflix.js';
import { ntfyTopic } from './alerts.js';
import { offerUcCount } from './pubg.js';

const API = 'https://lvlkey.com/api/v1';
const WAIT_MS = 2 * 60 * 1000;      // l'appel d'achat (25 s au plus) est sûrement terminé
const BEFORE_MS = 60 * 1000;        // écart d'horloge toléré
const AFTER_MS = 3 * 60 * 1000;
const ALERT_MS = 10 * 60 * 1000;

// Season Pass : l'achat est reconnu par l'ID du joueur (lines[].target).
const PASS = { category: /blood\s*strike/i, region: /./, offer: /^\s*season\s*pass\s*$/i };
const isPass = job => job.service_code === 'blood_strike' && job.pack_code === 'bs-season' && !!job.player_id;
const samePlayer = (target, id) => String(target || '').replace(/^\D*/, '').trim() === String(id).replace(/\s/g, '');
// Free Fire et PUBG : mêmes offres que src/route-lvlkey.js, reconnues aussi par l'ID du joueur.
const plain = name => String(name).replace(/(\d),(\d)/g, '$1$2');
const diamonds = quantity => ({ test: n => Number(plain(n).match(/^\s*(\d+)\s*diamonds?\s*$/i)?.[1]) === quantity });
// Free Fire MENA : diamants au montant exact ; abonnements et Booyah Pass reconnus par leur nom.
const MENA_PASSES = {
  'ffm-weekly': /^\s*weekly(\s*membership)?\s*$/i,
  'ffm-monthly': /^\s*monthly(\s*membership)?\s*$/i,
  'ffm-booyah': /^\s*booyah\s*pass\s*$/i
};
const MENA_CATEGORY = { test: n => /free\s*fire/i.test(n) && /\bmena\b|middle\s*east/i.test(n) };
// Free Fire Europe : mêmes règles que MENA, avec Weekly Lite et Evo Access en plus.
const EU_PASSES = {
  'ffe-lite': /^\s*weekly\s*lite\s*$/i,
  'ffe-weekly': /^\s*weekly(\s*membership)?\s*$/i,
  'ffe-monthly': /^\s*monthly(\s*membership)?\s*$/i,
  'ffe-evo3': /^\s*evo\s*access\s*3\s*d(ays?)?\s*$/i,
  'ffe-evo7': /^\s*evo\s*access\s*7\s*d(ays?)?\s*$/i,
  'ffe-evo30': /^\s*evo\s*access\s*30\s*d(ays?)?\s*$/i
};
const EU_CATEGORY = { test: n => /free\s*fire/i.test(n) && /\beurope\b|\beu\b/i.test(n) };
export function gameOf(job) {
  const quantity = Number(job.pack_quantity);
  if (!job.player_id) return null;
  if (job.service_code === 'free_fire_eu') {
    const offer = EU_PASSES[job.pack_code] || (quantity > 0 ? diamonds(quantity) : null);
    return offer ? { category: EU_CATEGORY, region: /./, offer } : null;
  }
  if (job.service_code === 'free_fire_mena') {
    const offer = MENA_PASSES[job.pack_code] || (quantity > 0 ? diamonds(quantity) : null);
    return offer ? { category: MENA_CATEGORY, region: /./, offer } : null;
  }
  if (!(quantity > 0)) return null;
  if (job.service_code === 'free_fire' && job.pack_kind === 'diamonds') return {
    category: { test: n => /free\s*fire/i.test(n) && /latam|latin\s*america/i.test(n) }, region: /./,
    offer: diamonds(quantity)
  };
  if (job.service_code === 'pubg_mobile') return {
    category: { test: n => /pubg\s*mobile/i.test(n) && !/\b(kr|korea|japan|jp|vietnam|vn|tw|taiwan|bgmi|india)\b/i.test(n) }, region: /./,
    offer: { test: n => offerUcCount(plain(n)) === quantity }
  };
  return null;
}
const keyOf = job => job.service_code + ':' + job.pack_code + ':' + (job.player_id && (job.service_code === 'blood_strike' || gameOf(job)) ? job.player_id : '');

// Season Pass toujours introuvable après 10 minutes : alerte (au plus toutes les 6 h).
async function alertLostSeasonPass(env, sql, fetchImpl, lost) {
  const topic = ntfyTopic(env.NTFY_TOPIC);
  if (!topic) return;
  for (const job of lost) {
    if (job.service_code !== 'blood_strike' || !(Date.now() - Date.parse(job.since) >= ALERT_MS)) continue;
    try {
      if (!(await sql`SELECT public.nova_refill_throttle(${'lvl_bs_' + job.order_id}::text, 360) AS r`)[0]?.r) continue;
      const token = String(env.NTFY_TOKEN || '').trim();
      await fetchImpl(`https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent('Nova Boost - Season Pass')}&priority=5&tags=warning`, {
        method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
        body: `Commande ${String(job.order_id).slice(0, 8)} : réponse lvlkey perdue. Vérifie l'achat sur lvlkey avant toute action, ne le refais pas s'il existe.`,
        signal: AbortSignal.timeout(10000)
      });
    } catch (e) { console.error('Alerte Season Pass :', e?.message || e); }
  }
}

export async function retrieveLostLvlOrders(env, sql, fetchImpl = fetch) {
  const lost = (await sql`SELECT public.nova_lvl_lost() AS r`)[0]?.r || [];
  await alertLostSeasonPass(env, sql, fetchImpl, lost);
  const due = lost.filter(j => (cardOf(j) || robloxCard(j) || isPass(j) || gameOf(j)) && Date.now() - Date.parse(j.since) >= WAIT_MS);
  if (!due.length) return 0;
  const get = async path => {
    const res = await fetchImpl(API + path, { headers: { 'X-API-Key': env.LVLKEY_API_KEY }, signal: AbortSignal.timeout(25000) });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok !== true) throw new Error(String(data?.error || 'HTTP ' + res.status));
    return data;
  };
  // Depuis client_ref, lvlkey sait quel achat est le nôtre. 404, panne ou réponse floue : on cherche comme avant.
  const byRef = async job => {
    try {
      const d = await get('/orders?client_ref=' + encodeURIComponent(job.order_id));
      const order = d.order || (d.orders?.length === 1 ? d.orders[0] : null);
      return order?.token && !(Date.parse(order.created_at) < Date.parse(job.since) - BEFORE_MS) ? order : null;
    } catch { return null; }
  };
  let list = null, found = 0;
  for (const job of due) {
    const since = Date.parse(job.since);
    const mine = await byRef(job);
    // Sans référence, deux commandes identiques au même moment : impossible de savoir à qui est l'achat.
    if (!mine && lost.some(o => o.order_id !== job.order_id && keyOf(o) === keyOf(job) && Math.abs(Date.parse(o.since) - since) <= BEFORE_MS + AFTER_MS)) continue;
    const pass = isPass(job);
    const game = gameOf(job);
    const card = pass ? PASS : game || cardOf(job) || robloxCard(job);
    if (!mine) list ??= (await get('/orders')).orders || [];
    const near = mine ? [mine] : list.filter(o => o.token && Date.parse(o.created_at) >= since - BEFORE_MS && Date.parse(o.created_at) <= since + AFTER_MS);
    const matches = [];
    for (const item of near) {
      const order = (await get('/orders/' + encodeURIComponent(item.token))).order || {};
      const lines = order.lines || [];
      const line = lines[0];
      if (lines.length !== 1 || Number(line.qty) !== 1) continue;
      if (!card.category.test(line.category_name) || !card.region.test(line.category_name) || !card.offer.test(line.offer_name)) continue;
      if ((pass || game) && !samePlayer(line.target, job.player_id)) continue;
      const codes = (line.codes || []).map(c => String(c).trim()).filter(Boolean);
      const free = (await sql`SELECT public.nova_lvl_libre(${item.token}, ${JSON.stringify(codes)}::jsonb) AS r`)[0]?.r;
      if (free === true) matches.push(item.token);
    }
    if (matches.length !== 1) continue;
    await sql`SELECT public.nova_lvl_save(${job.order_id}::uuid, ${matches[0]}, ${pass ? 'bs' : game ? 'pubg' : 'gc'}) AS r`;
    console.log('lvlkey achat retrouvé :', job.order_id);
    found++;
  }
  return found;
}
