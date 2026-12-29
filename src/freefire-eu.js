// Free Fire Europe : vérification du joueur par G2Bulk (API publique, sans clé).
// La livraison est faite par lvlkey seul (src/route-lvlkey.js). La trace enregistrée autorise l'achat pendant 30 min.
import { verifyBearer } from './api.js';
import { runAs, readPlayerId, isPlayerId } from './freefire.js';

const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });

// Régions acceptées : G2Bulk répond « EUROPE » (constaté avec un vrai compte), « EU » gardé par prudence ; modifiable par FFE_REGIONS.
const regions = env => String(env.FFE_REGIONS || 'EU,EUROPE').split(',').map(r => r.trim().toUpperCase()).filter(Boolean);

async function askG2Bulk(env, game, playerId, fetchImpl) {
  const base = String(env.G2BULK_API_BASE || 'https://api.g2bulk.com').replace(/\/+$/, '');
  const res = await fetchImpl(base + '/v1/games/checkPlayerId', {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game, user_id: playerId })
  });
  return { res, d: await res.json() };
}

// Supposé comme pour MENA (non vérifié) : « freefire_eu » répond « invalide » pour un autre serveur. On cherche alors sa région avec
// « freefire_latam », seulement pour choisir le message : ce second essai ne permet jamais un achat.
async function otherRegion(env, playerId, fetchImpl) {
  try {
    const { res, d } = await askG2Bulk(env, 'freefire_latam', playerId, fetchImpl);
    const region = String(d?.region || '').trim().toUpperCase();
    return res.ok && d?.valid === 'valid' && region && !regions(env).includes(region) ? region : '';
  } catch {
    return '';
  }
}

// Retourne { status, player_name, region } avec status : valid | invalid | wrong_region | unavailable.
export async function checkEuPlayer(env, playerId, fetchImpl = fetch) {
  try {
    const { res, d } = await askG2Bulk(env, env.G2BULK_FFE_GAME_CODE || 'freefire_eu', playerId, fetchImpl);
    if (d?.valid === 'invalid' && res.status < 500) {
      const elsewhere = await otherRegion(env, playerId, fetchImpl);
      return elsewhere ? { status: 'wrong_region', region: elsewhere } : { status: 'invalid' };
    }
    const name = String(d?.name || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40);
    const region = String(d?.region || '').trim().toUpperCase();
    if (!res.ok || d?.valid !== 'valid' || !name || !region) {
      console.warn('G2Bulk Free Fire Europe : réponse sans pseudo ou région', res.status);
      return { status: 'unavailable' };
    }
    if (!regions(env).includes(region)) {
      console.warn('G2Bulk Free Fire Europe : région refusée', region);
      return { status: 'wrong_region', region };
    }
    return { status: 'valid', player_name: name, region };
  } catch {
    return { status: 'unavailable' };
  }
}

// Route /api/freefire-eu/validate. Ne déplace pas d'argent ; même limite de requêtes que Free Fire.
export async function handleFreeFireEuValidate(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return reply({ ok: false, status: 'method_not_allowed' }, 405);
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }

  const playerId = await readPlayerId(request);
  if (!isPlayerId(playerId)) return reply({ ok: false, status: 'invalid_format' });

  const allowed = await runAs(env, userId, sql => sql`SELECT public.nova_freefire_allow_request(${userId}::uuid) AS r`);
  if (allowed?.[0]?.r !== true) return reply({ ok: false, status: 'rate_limited' }, 429);

  const check = await checkEuPlayer(env, playerId, fetchImpl);
  const name = check.player_name || null;
  const region = check.region || null;
  const rec = await runAs(env, userId, sql => sql`SELECT public.nova_ffe_record_check(${userId}::uuid, ${playerId}::text, ${check.status}::text, ${name}::text, ${region}::text) AS r`);
  if (rec?.[0]?.r !== true) return reply({ ok: false, status: 'unavailable' });
  if (check.status === 'valid') return reply({ ok: true, status: 'valid', player_name: name });
  return reply({ ok: false, status: check.status === 'invalid' ? 'player_not_found' : check.status === 'wrong_region' ? 'ffe_region_not_supported' : 'id_not_verified' });
}
