import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

// Poppo Live : vérification de l'ID utilisateur pendant la saisie, via l'API publique de G2Bulk
// (POST /v1/games/checkPlayerId, sans clé API, limitée à 120 appels par minute et par IP). Remplace GamesDrop.
// Comme sur Free Fire : un ID que G2Bulk déclare inexistant est enregistré (nova_poppo_record_check) et
// nova_wallet_purchase_pack refuse alors l'achat (player_not_found) pendant 30 minutes. Un ID reconnu est enregistré
// aussi (pseudo). Si G2Bulk est injoignable ou répond autre chose, rien n'est enregistré : le site demande de réessayer
// et le serveur refuse l'achat tant qu'aucune vérification « valid » n'existe (migration 0051).
// La livraison reste faite par FazerCards (src/poppo.js). Quand la vérification est indisponible, la route répond
// « unavailable » avec une raison courte (reason / http / detail) pour le diagnostic.
// Route : POST /api/poppo/validate (utilisateur connecté, branchée dans entry.js). Limite de requêtes par compte :
// nova_game_validate_allow('poppo') (10 vérifications par 10 minutes).
// Variables facultatives du Worker : G2BULK_POPPO_GAME_CODE (défaut « poppolive »), G2BULK_API_BASE (défaut https://api.g2bulk.com).

const G2_BASE = 'https://api.g2bulk.com';
const DEFAULT_GAME = 'poppolive';
const PLAYER_RE = /^[0-9]{5,20}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };
// Message d'erreur de G2Bulk qui parle du joueur / de l'ID (et non du jeu, de la clé ou du quota).
const NOT_FOUND_RE = /\b(player|user|id|account)\b.*\b(not found|invalid|incorrect|does not exist|not exist)\b|\b(not found|invalid|incorrect|no such)\b.*\b(player|user|id|account)\b/i;

// Nom reçu d'un tiers : une seule ligne, 40 caractères, sans caractères de contrôle (affiché côté écran avec textContent).
const cleanName = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '');
// Texte court pour le diagnostic : jamais plus de 120 caractères.
const brief = v => (v == null ? '' : String(typeof v === 'object' ? (v.message || v.error || JSON.stringify(v)) : v)).replace(/[\r\n]+/g, ' ').slice(0, 120);
export const cleanPlayerId = v => String(v ?? '').replace(/\s/g, '');
export const isPlayerId = v => PLAYER_RE.test(v);

// Retourne { status, player_name } avec status : valid | invalid | unavailable (+ reason, http, detail si unavailable).
// « valid » exige le nom du joueur. « invalid » : G2Bulk répond valid = « invalid » (quel que soit le code HTTP, hors
// erreur serveur), ou une erreur client (400, 404, 422) dont le message parle d'un joueur / ID introuvable.
export async function checkPoppoPlayer(env, playerId, fetchImpl = fetch) {
  const base = String(env.G2BULK_API_BASE || G2_BASE).replace(/\/+$/, '');
  const game = String(env.G2BULK_POPPO_GAME_CODE || DEFAULT_GAME).trim();
  if (!/^[a-z0-9_]{1,40}$/i.test(game)) return { status: 'unavailable', reason: 'bad_game_code' };
  try {
    const response = await fetchImpl(base + '/v1/games/checkPlayerId', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, user_id: playerId })
    });
    let data = null;
    try { data = await response.json(); } catch { /* réponse vide */ }
    if (response.ok && data?.valid === 'valid') {
      const name = cleanName(data?.name);
      return name ? { status: 'valid', player_name: name } : { status: 'unavailable', reason: 'no_name', http: response.status };
    }
    if (data?.valid === 'invalid' && response.status < 500) return { status: 'invalid' };
    const text = String(data?.message ?? data?.detail ?? data?.error ?? '');
    if ([400, 404, 422].includes(response.status) && NOT_FOUND_RE.test(text)) return { status: 'invalid' };
    return { status: 'unavailable', reason: data ? 'g2_unexpected' : 'g2_empty', http: response.status, detail: brief(data?.message ?? data?.detail ?? data?.error ?? data?.valid) };
  } catch (error) {
    return { status: 'unavailable', reason: 'network', detail: brief(error?.name || error) };
  }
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

const unavailable = (reason, extra = {}) => Response.json({ ok: false, status: 'unavailable', reason, ...extra }, { headers: NO_STORE });

// Enregistre le résultat (valid | invalid) : c'est la trace lue par nova_wallet_purchase_pack à l'achat.
// Un échec d'enregistrement ne casse pas la vérification affichée ; l'achat sera alors refusé faute de trace valide.
async function recordCheck(env, userId, playerId, status, name, runAsImpl) {
  try {
    const rows = await runAsImpl(env, userId, sql => sql`SELECT public.nova_poppo_record_check(${userId}::uuid, ${playerId}::text, ${status}::text, ${name}::text) AS r`);
    return rows?.[0]?.r === true;
  } catch { return false; }
}

// Vérification du pseudo (ne déplace pas d'argent). Limite par compte.
export async function handlePoppoValidate(request, env, fetchImpl = fetch, runAsImpl = runAs) {
  if (request.method !== 'POST') return Response.json({ ok: false, status: 'method_not_allowed' }, { status: 405, headers: NO_STORE });
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return Response.json({ ok: false, status: error?.code || 'unauthenticated' }, { status: error?.status || 401, headers: NO_STORE }); }

  const playerId = await readPlayerId(request);
  if (!isPlayerId(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });

  let gate;
  try {
    const allowed = await runAsImpl(env, userId, sql => sql`SELECT public.nova_game_validate_allow('poppo') AS r`);
    gate = allowed?.[0]?.r;
  } catch (error) {
    return unavailable('db_error', { detail: brief(error) }); // ex. fonction SQL absente de la base de production
  }
  if (gate?.ok !== true) {
    if (gate?.status === 'too_many_attempts') return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });
    return unavailable('gate_refused', { detail: brief(gate?.status) });
  }

  const check = await checkPoppoPlayer(env, playerId, fetchImpl);
  if (check.status === 'valid') {
    await recordCheck(env, userId, playerId, 'valid', check.player_name, runAsImpl);
    return Response.json({ ok: true, status: 'valid', player_name: check.player_name }, { headers: NO_STORE });
  }
  if (check.status === 'invalid') {
    await recordCheck(env, userId, playerId, 'invalid', null, runAsImpl);
    return Response.json({ ok: false, status: 'player_not_found' }, { headers: NO_STORE });
  }
  return unavailable(check.reason || 'unknown', { http: check.http, detail: check.detail });
}
