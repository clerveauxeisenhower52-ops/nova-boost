import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

// Poppo Live (essai) : affichage du pseudo du joueur grâce à GamesDrop, pendant la saisie de l'ID.
// Informatif seulement : cette vérification ne bloque jamais l'achat et n'est pas exigée par nova_wallet_purchase_pack.
// La livraison reste faite par FazerCards (src/poppo.js). Si GamesDrop est injoignable, refuse la requête ou n'est pas
// configuré, la route répond « unavailable » avec un court code « reason » (jamais de secret) pour trouver la cause.
// Route : POST /api/poppo/validate (utilisateur connecté, branchée dans entry.js). Limite de requêtes par compte :
// nova_game_validate_allow('poppo') (10 vérifications par 10 minutes).
// Secrets / variables du Worker : GAMESDROP_TOKEN (obligatoire), GAMESDROP_POPPO_OFFER_ID (facultatif, 2425 par défaut).

const GD_BASE = 'https://partner.gamesdrop.io';
const DEFAULT_OFFER_ID = 2425; // groupe d'offres « poppolive 1000 » (Product ID 48) chez GamesDrop
const PLAYER_RE = /^[0-9]{5,20}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

const cleanName = v => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) : null);
const cleanReason = v => String(v ?? '').replace(/[^A-Za-z0-9_ .:-]/g, '').trim().slice(0, 40) || 'unknown';
export const cleanPlayerId = v => String(v ?? '').replace(/\s/g, '');
export const isPlayerId = v => PLAYER_RE.test(v);

// Retourne { status, player_name, reason } avec status : valid | invalid | unavailable.
// GamesDrop peut répondre INVALID quand son propre fournisseur est indisponible : le site reste donc prudent (voir poppo-check.js).
export async function checkPoppoPlayer(env, playerId, fetchImpl = fetch) {
  const token = env.GAMESDROP_TOKEN || '';
  if (!token) return { status: 'unavailable', reason: 'no_token' };
  const offerId = Number(env.GAMESDROP_POPPO_OFFER_ID || DEFAULT_OFFER_ID);
  if (!Number.isInteger(offerId) || offerId <= 0) return { status: 'unavailable', reason: 'bad_offer_id' };
  let response;
  try {
    response = await fetchImpl(GD_BASE + '/api/v1/offers/check-game-data', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId, gameUserId: playerId })
    });
  } catch (error) {
    return { status: 'unavailable', reason: error?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  let data = null;
  try { data = await response.json(); } catch { /* réponse vide ou non JSON */ }
  if (!data || typeof data !== 'object') return { status: 'unavailable', reason: 'http_' + response.status };
  if (data.error) {
    const e = data.error;
    return { status: 'unavailable', reason: cleanReason(typeof e === 'string' ? e : (e.code || e.message || 'error')) };
  }
  const state = String(data.status || '').toUpperCase();
  if (state === 'VALID' && response.ok) {
    const name = cleanName(data.gameUserLogin);
    return name ? { status: 'valid', player_name: name } : { status: 'unavailable', reason: 'no_name' };
  }
  if (state === 'INVALID') return { status: 'invalid' };
  return { status: 'unavailable', reason: state ? 'status_' + cleanReason(state) : 'http_' + response.status };
}

async function runAs(env, userId, build) {
  const url = env.API_DATABASE_URL || env.DATABASE_URL;
  if (!url) throw new Error('backend_not_configured');
  const sql = neon(url);
  const results = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return results[2];
}

async function readPlayerId(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > 1024) return '';
  try { const b = await request.json(); return cleanPlayerId(b?.player_id); } catch { return ''; }
}

const unavailable = reason => Response.json({ ok: false, status: 'unavailable', reason }, { headers: NO_STORE });

// Vérification du pseudo (ne déplace pas d'argent, n'enregistre rien). Limite par compte.
export async function handlePoppoValidate(request, env, fetchImpl = fetch, runAsImpl = runAs) {
  if (request.method !== 'POST') return Response.json({ ok: false, status: 'method_not_allowed' }, { status: 405, headers: NO_STORE });
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return Response.json({ ok: false, status: error?.code || 'unauthenticated' }, { status: error?.status || 401, headers: NO_STORE }); }

  const playerId = await readPlayerId(request);
  if (!isPlayerId(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });

  // Pas de jeton GamesDrop : inutile de consommer la limite de l'utilisateur.
  if (!env.GAMESDROP_TOKEN) return unavailable('no_token');

  let gate;
  try {
    const allowed = await runAsImpl(env, userId, sql => sql`SELECT public.nova_game_validate_allow('poppo') AS r`);
    gate = allowed?.[0]?.r;
  } catch (error) {
    console.error('Poppo pseudo : limite de requêtes indisponible :', error?.message || error);
    return unavailable('rate_check_failed');
  }
  if (gate?.ok !== true) {
    if (gate?.status === 'too_many_attempts') return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });
    return unavailable('rate_check_' + cleanReason(gate?.status));
  }

  const check = await checkPoppoPlayer(env, playerId, fetchImpl);
  if (check.status === 'valid') return Response.json({ ok: true, status: 'valid', player_name: check.player_name }, { headers: NO_STORE });
  if (check.status === 'invalid') return Response.json({ ok: false, status: 'player_not_found' }, { headers: NO_STORE });
  console.warn('Poppo pseudo indisponible :', check.reason);
  return unavailable(check.reason);
}
