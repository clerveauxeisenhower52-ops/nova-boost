// Telegram Stars : vérification publique du pseudo et livraison par FowGame.
// Pas encore branché au Worker ni à la page de commande.
import { REF } from './fowgame.js';

const API = 'https://b2b.fowgame.net/api/v1';
export const STARS_ITEM = '3uKe7Buyod9uyMdg';
export const MIN_STARS = 50;
export const MAX_STARS = 100000;
export const UNIT_COST_USD = 0.01545; // grille FowGame : 10 000 Stars = 154,50 $
const MIN_RATIO = 0.9;
const MAX_DRIFT = 1.15;
export const REFILL_MARGIN = 1.08;

export const cleanUsername = v => String(v ?? '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '');
export const isUsername = v => /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v);

// status : found | not_found | invalid | unavailable. « found » = la page publique t.me montre un nom.
export async function checkTelegramUser(input, fetchImpl = fetch) {
  const username = cleanUsername(input);
  if (!isUsername(username)) return { status: 'invalid' };
  try {
    const res = await fetchImpl('https://t.me/' + username, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return { status: 'unavailable' };
    const html = await res.text();
    const title = html.match(/class="tgme_page_title"[^>]*>\s*<span[^>]*>([^<]+)</);
    if (title) return { status: 'found', username, name: title[1].trim().slice(0, 60) };
    return html.includes('tgme_page') ? { status: 'not_found', username } : { status: 'unavailable' };
  } catch { return { status: 'unavailable' }; }
}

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

const hold = async (sql, job, reason) => { await sql`SELECT public.nova_ff_hold(${job.order_id}::uuid, ${reason}) AS r`; return { held: true, reason }; };
const fail = async (sql, job, reason) => { await sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${reason}) AS r`; return { refunded: true, reason }; };

async function settle(sql, job, order) {
  if (order.state === 'done') {
    await sql`SELECT public.nova_ff_complete(${job.order_id}::uuid, ${REF + order.id}) AS r`;
    return { done: true };
  }
  if (['failed', 'rejected', 'price_changed'].includes(order.state)) {
    return fail(sql, job, 'FowGame : ' + (order.reason || order.state));
  }
  return { done: false, status: 'processing' };
}

const setRef = (sql, job, order) => sql`SELECT public.nova_ff_set_ref(${job.order_id}::uuid, ${REF + order.id}) AS r`;

export async function fulfilStars(env, sql, fetchImpl, job) {
  try {
    // Reprise sans second achat si la réponse précédente s'est perdue.
    const found = await fow(env, fetchImpl, 'GET', '/orders?clientOrderId=' + encodeURIComponent(job.order_id));
    if (found.orders?.[0]) { await setRef(sql, job, found.orders[0]); return settle(sql, job, found.orders[0]); }

    const username = cleanUsername(job.username);
    const qty = Number(job.quantity);
    if (!isUsername(username)) return fail(sql, job, 'Pseudo Telegram invalide');
    if (!Number.isInteger(qty) || qty < MIN_STARS || qty > MAX_STARS) return fail(sql, job, 'Quantité de Stars invalide');

    const { item } = await fow(env, fetchImpl, 'GET', '/catalog/' + STARS_ITEM);
    const top = item?.topUp;
    const fields = item?.fields || [];
    if (!top || fields.length !== 1 || fields[0] !== 'username') return hold(sql, job, 'Article FowGame inattendu');
    if (item.purchasable === false || item.inStock === false) return hold(sql, job, 'Telegram Stars indisponible chez FowGame');
    if (qty < Number(top.min) || qty > Number(top.max)) return hold(sql, job, 'Quantité hors limites FowGame (' + top.min + ' à ' + top.max + ')');

    const unit = Number(top.unitPriceUsd);
    if (!(unit >= UNIT_COST_USD * MIN_RATIO && unit <= UNIT_COST_USD * MAX_DRIFT)) return hold(sql, job, 'Prix FowGame suspect : ' + unit);
    // Plafond au centime supérieur (le 1e-9 évite les erreurs d'arrondi binaire).
    const total = Math.ceil(unit * qty * 100 - 1e-9) / 100;

    const balance = await fow(env, fetchImpl, 'GET', '/balance');
    if (balance.paused || !(Number(balance.availableUsd) >= total)) return hold(sql, job, 'Solde FowGame insuffisant ou achats suspendus');

    const order = await fow(env, fetchImpl, 'POST', '/orders', {
      itemId: STARS_ITEM, amount: qty, fields: { username }, clientOrderId: job.order_id, expectedPriceUsd: total
    });
    if (!order.id) return hold(sql, job, 'Réponse FowGame sans numéro de commande');
    await setRef(sql, job, order);
    return settle(sql, job, order);
  } catch (e) {
    if (e.status === 400 && e.code === 'VALIDATION') return fail(sql, job, 'FowGame a refusé la commande');
    return hold(sql, job, 'Erreur FowGame (' + (e.code || e.status || 'réseau') + ')');
  }
}

export async function sweepStars(env, sql, fetchImpl = fetch) {
  const work = (await sql`SELECT public.nova_stars_work(5) AS r`)[0]?.r || {};
  const out = [];
  for (const job of work.new || []) out.push({ id: job.order_id, ...await fulfilStars(env, sql, fetchImpl, job) });
  for (const job of work.track || []) {
    const ref = String(job.provider_reference || '');
    if (!ref.startsWith(REF)) continue;
    try { out.push({ id: job.order_id, ...await settle(sql, job, await fow(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref.slice(REF.length)))) }); }
    catch (e) { console.warn('Telegram Stars suivi :', job.order_id, e.message); }
  }
  return { ok: true, processed: out.length, results: out };
}

// Ajoute les Stars en attente au besoin de recharge du solde FowGame.
export function refillSqlWithStars(sql, base = sql) {
  return (strings, ...values) => {
    if (!strings[0].includes('nova_fow_refill_state')) return base(strings, ...values);
    return (async () => {
      const [current, stars] = await Promise.all([base(strings, ...values), sql`SELECT public.nova_stars_needed() AS r`]);
      const state = current[0]?.r || {};
      const needed = (Number(state.needed_usd) || 0) + (Number(stars[0]?.r) || 0) * UNIT_COST_USD * REFILL_MARGIN;
      return [{ r: { ...state, needed_usd: needed } }];
    })();
  };
}
