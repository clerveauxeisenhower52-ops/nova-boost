import { verifyBearer } from './api.js';

// Poppo Live : affichage du pseudo du joueur avant l'achat (GamesDrop, check-game-data), en lecture seule.
// Information seulement : ne bloque jamais l'achat (la livraison reste faite par FazerCards, voir poppo.js).
// Secret Cloudflare : GAMESDROP_API_TOKEN (jeton « Shop Token » GamesDrop). Sans lui, la route répond « unavailable »
// et le site n'affiche rien. GAMESDROP_POPPO_OFFER_ID (facultatif) : groupe d'offres GamesDrop de Poppo Live.
// GamesDrop précise que « INVALID » peut aussi venir d'une panne du fournisseur : on dit « introuvable », jamais « n'existe pas ».

const GD_URL = 'https://partner.gamesdrop.io/api/v1/offers/check-game-data';
const DEFAULT_OFFER = 2425;
const PLAYER_RE = /^[0-9]{5,20}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };
const hits = new Map(); // limite simple par compte (mémoire de l'instance) : 12 recherches par minute

const cleanName = v => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) : '');
export const cleanPlayerId = v => String(v ?? '').replace(/\s/g, '');

function allow(userId, now = Date.now()) {
  const list = (hits.get(userId) || []).filter(t => now - t < 60000);
  if (list.length >= 12) { hits.set(userId, list); return false; }
  list.push(now); hits.set(userId, list);
  if (hits.size > 500) for (const [k, v] of hits) if (!v.some(t => now - t < 60000)) hits.delete(k);
  return true;
}

// Retourne { status: 'valid' | 'not_found' | 'unavailable', player_name }
export async function checkPoppoPlayer(env, playerId, fetchImpl = fetch) {
  const token = env.GAMESDROP_API_TOKEN || '';
  if (!token) return { status: 'unavailable' };
  const offerId = Number(env.GAMESDROP_POPPO_OFFER_ID) || DEFAULT_OFFER;
  let res;
  try {
    res = await fetchImpl(GD_URL, {
      method: 'POST',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId, gameUserId: playerId }),
      signal: AbortSignal.timeout(8000)
    });
  } catch { return { status: 'unavailable' }; }
  let d = null;
  try { d = await res.json(); } catch { return { status: 'unavailable' }; }
  if (d?.status === 'VALID') {
    const name = cleanName(d.gameUserLogin);
    return name ? { status: 'valid', player_name: name } : { status: 'unavailable' };
  }
  if (d?.status === 'INVALID') return { status: 'not_found' };
  return { status: 'unavailable' };
}

export async function handlePoppoValidate(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return Response.json({ ok: false, status: 'method_not_allowed' }, { status: 405, headers: NO_STORE });
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return Response.json({ ok: false, status: error?.code || 'unauthenticated' }, { status: error?.status || 401, headers: NO_STORE }); }
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > 1024) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });
  let playerId = '';
  try { playerId = cleanPlayerId((await request.json())?.player_id); } catch { /* corps invalide */ }
  if (!PLAYER_RE.test(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });
  if (!allow(userId)) return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });
  const r = await checkPoppoPlayer(env, playerId, fetchImpl);
  if (r.status === 'valid') return Response.json({ ok: true, status: 'valid', player_name: r.player_name }, { headers: NO_STORE });
  return Response.json({ ok: false, status: r.status }, { headers: NO_STORE });
}
