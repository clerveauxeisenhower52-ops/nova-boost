import { neon } from '@neondatabase/serverless';
import { authUrls } from './auth-config.js';
import { checkPlayerWithProvider, cleanPlayerId, isPlayerId } from './bloodstrike.js';
import { checkPoppoPlayer, cleanPoppoUserId, isPoppoUserId } from './poppo-check.js';

// Nova Boost staging API. Every request carries a Neon Auth JWT (Authorization: Bearer ...).
// The Worker verifies its EdDSA signature against the Neon Auth JWKS, then calls the
// SECURITY DEFINER SQL functions (nova_*) inside ONE transaction after setting request.jwt.claims.
// The SQL functions re-check that the claim `sub` equals the user they act for, so the Worker
// can never move money for someone else. Money-moving and admin write routes stay off unless
// FINANCIAL_OPS_ENABLED === 'true' (staging switch, off by default).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;
const PIN_RE = /^\d{4}$/;
const SERVICE_RE = /^[a-z0-9_-]{1,64}$/i;
const PACK_RE = /^[a-z0-9_-]{1,64}$/i;
const FILTER_RE = /^[a-z_]{1,30}$/;
const GAME_RE = /^(freefire|pubg|poppo|netflix|app_store|nintendo)$/;
const MAX_BODY_BYTES = 4096;
const NO_STORE = { 'Cache-Control': 'no-store' };

class ApiError extends Error {
  constructor(status, code, reason) { super(code); this.status = status; this.code = code; this.reason = reason; }
}

function b64urlToBytes(value) {
  const n = value.replace(/-/g, '+').replace(/_/g, '/');
  const p = n + '='.repeat((4 - (n.length % 4)) % 4);
  return Uint8Array.from(atob(p), c => c.charCodeAt(0));
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

// Returns the verified user id (JWT `sub`) or throws ApiError(401, 'unauthenticated', reason).
export async function verifyBearer(request, env) {
  const { jwks: JWKS_URL, origin: AUTH_ORIGIN } = authUrls(env);
  const deny = reason => new ApiError(401, 'unauthenticated', reason);
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const parts = token.split('.');
  if (parts.length !== 3) throw deny('no_token');
  let header, payload;
  try { header = decodeJson(parts[0]); payload = decodeJson(parts[1]); }
  catch { throw deny('bad_token'); }
  if (header.alg !== 'EdDSA' || !header.kid) throw deny('bad_alg');

  const res = await fetch(JWKS_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!res.ok) throw new ApiError(503, 'auth_unavailable');
  const jwk = (await res.json()).keys?.find(k => k.kid === header.kid);
  if (!jwk) throw deny('unknown_kid');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['verify']);
  const valid = await crypto.subtle.verify(
    { name: 'Ed25519' }, key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) throw deny('bad_signature');

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw deny('expired');
  if (typeof payload.nbf === 'number' && payload.nbf > now + 30) throw deny('not_yet_valid');
  if (typeof payload.sub !== 'string' || !UUID_RE.test(payload.sub)) throw deny('bad_sub');
  // Émetteur : uniquement l'instance Neon Auth de Nova Boost (défense en profondeur, en plus de la JWKS).
  if (payload.iss != null) {
    if (typeof payload.iss !== 'string' || payload.iss.length > 512) throw deny('bad_issuer');
    try {
      // JWT iss must be an absolute URL; relative values must never inherit AUTH_ORIGIN.
      const issuer = new URL(payload.iss);
      if (issuer.origin !== AUTH_ORIGIN) throw deny('bad_issuer');
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw deny('bad_issuer');
    }
  }
  return payload.sub;
}

async function readJson(request) {
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new ApiError(413, 'payload_too_large');
  }
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new ApiError(413, 'payload_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let raw;
  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { throw new ApiError(400, 'invalid_json'); }
  try {
    const body = raw ? JSON.parse(raw) : {};
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw 0;
    return body;
  } catch { throw new ApiError(400, 'invalid_json'); }
}

// Runs `build(sql)` (returns one query) as the no-login role nova_boost_api, after setting the
// verified claims, all in one transaction. The login role in API_DATABASE_URL must be a member of it.
async function runAs(env, userId, build) {
  if (!env.DATABASE_URL) throw new ApiError(503, 'backend_not_configured');
  const sql = neon(env.DATABASE_URL);
  const results = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return results[2];
}

const STATUS_HTTP = {
  unauthenticated: 401, forbidden: 403, pin_required: 403, locked: 429,
  invalid_pin: 400, invalid_input: 400, invalid_amount: 400, invalid_action: 400, invalid_code: 400,
  invalid_destination: 400, invalid_status: 400, invalid_codes: 400, self: 400,
  pin_already_set: 409, pin_not_set: 409, invalid_state: 409, invalid_transition: 409, order_not_refundable: 409, no_debit: 409,
  already_used: 409,
  insufficient_funds: 402, wallet_frozen: 423, wallet_missing: 404, not_found: 404, order_not_found: 404,
  service_unavailable: 404, amount_out_of_range: 400, too_many_attempts: 429, too_many_pending: 429,
  pack_unavailable: 404, pack_required: 400,
  id_not_verified: 409, player_not_found: 422,
  already_referred: 409, circular: 400, too_late: 409,
  invalid_rating: 400, comment_too_long: 400, order_not_eligible: 409, already_reviewed: 409
};
const REFERRAL_RE = /^NOVA[A-HJ-NP-Z2-9]{6}$/;

function fnResponse(rows, fnName = 'r') {
  const result = rows?.[0]?.[fnName];
  if (!result || typeof result !== 'object') throw new ApiError(500, 'unexpected_result');
  const status = result.ok ? 200 : (STATUS_HTTP[result.status] || 400);
  return Response.json(result, { status, headers: NO_STORE });
}

const call = async (env, userId, build) => fnResponse(await runAs(env, userId, build));

function requireFinancialOps(env) {
  if (env.FINANCIAL_OPS_ENABLED !== 'true') throw new ApiError(503, 'operations_disabled');
}

function requireDepositsEnabled(env) {
  if (env.DEPOSITS_ENABLED !== 'true') throw new ApiError(503, 'operations_disabled');
}

function requireUuid(value, code = 'invalid_input') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new ApiError(400, code);
  return value;
}

function requirePin(value) {
  if (typeof value !== 'string' || !PIN_RE.test(value)) throw new ApiError(400, 'invalid_pin');
  return value;
}

function requireAmount(value) {
  const amount = String(value ?? '');
  if (!AMOUNT_RE.test(amount)) throw new ApiError(400, 'invalid_amount');
  return amount;
}

function requireText(value, max, code = 'invalid_input') {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw new ApiError(400, code);
  return value;
}

async function route(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  const userId = await verifyBearer(request, env);
  let m;

  // ---- Reads (SQL functions, own data only) ----
  if (path === '/api/wallet' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_my_wallet() AS r`);
  }
  if (path === '/api/transactions' && method === 'GET') {
    const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 200);
    const type = url.searchParams.get('type');
    if (type !== null && !FILTER_RE.test(type)) throw new ApiError(400, 'invalid_input');
    return call(env, userId, sql => sql`SELECT public.nova_my_transactions(${limit}::int, ${type}::text) AS r`);
  }
  if (path === '/api/orders' && method === 'GET') {
    const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 200);
    const status = url.searchParams.get('status');
    if (status !== null && !FILTER_RE.test(status)) throw new ApiError(400, 'invalid_input');
    return call(env, userId, sql => sql`SELECT public.nova_my_orders(${limit}::int, ${status}::text) AS r`);
  }
  if (path === '/api/payment-requests' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_my_payment_requests() AS r`);
  }
  if (path === '/api/withdrawals' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_my_withdrawals() AS r`);
  }
  if (path === '/api/gift-codes' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_my_gift_codes() AS r`);
  }
  if (path === '/api/notifications' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_my_notifications(30) AS r`);
  }
  if (path === '/api/notifications/read' && method === 'POST') {
    const b = await readJson(request);
    const id = b.id == null ? null : requireUuid(b.id);
    return call(env, userId, sql => sql`SELECT public.nova_notifications_mark_read(${id}::uuid) AS r`);
  }
  // Packs (prix fixés côté serveur) d'un service : lecture seule, compte connecté requis.
  if (path === '/api/packs' && method === 'GET') {
    const service = url.searchParams.get('service') || '';
    if (!SERVICE_RE.test(service)) throw new ApiError(400, 'invalid_input');
    return call(env, userId, sql => sql`SELECT public.nova_service_packs(${service}::text) AS r`);
  }
  // ---- Réglages (port de get_settings / set_settings) ----
  if (path === '/api/settings' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_settings_get() AS r`);
  }
  if (path === '/api/settings' && method === 'POST') {
    const b = await readJson(request);
    const key = requireText(b.key, 100);
    const value = requireText(b.value, 2000);
    return call(env, userId, sql => sql`SELECT public.nova_settings_set(${key}, ${value}) AS r`);
  }

  // ---- Notifications push (port de push_subscription_*) ----
  if (path === '/api/push/subscriptions' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_my_push_subscriptions() AS r`);
  }
  if (path === '/api/push/subscriptions' && method === 'POST') {
    const b = await readJson(request);
    const endpoint = requireText(b.endpoint, 500);
    const p256dh = requireText(b.p256dh, 500);
    const auth = requireText(b.auth, 500);
    const isAdmin = b.is_admin === true;
    return call(env, userId, sql => sql`SELECT public.nova_push_subscription_upsert(${endpoint}, ${p256dh}, ${auth}, ${isAdmin}::boolean) AS r`);
  }
  if (path === '/api/push/subscriptions' && method === 'DELETE') {
    const b = await readJson(request);
    const endpoint = requireText(b.endpoint, 500);
    return call(env, userId, sql => sql`SELECT public.nova_push_subscription_delete(${endpoint}) AS r`);
  }

  // ---- Assistant IA (port de assistant_request_allow) ----
  if (path === '/api/assistant/request' && method === 'POST') {
    return call(env, userId, sql => sql`SELECT public.nova_assistant_request_allow() AS r`);
  }

  // ---- Crypto (port de crypto_address_get_or_create / record_crypto_deposit) ----
  if (path === '/api/crypto/address' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_crypto_address_get_or_create() AS r`);
  }
  if (path === '/api/admin/crypto-deposits' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const user = requireUuid(b.user_id);
    const network = requireText(b.network, 30);
    const txHash = requireText(b.tx_hash, 200);
    const logIndex = Number(b.log_index);
    if (!Number.isInteger(logIndex)) throw new ApiError(400, 'invalid_input');
    const fromAddress = requireText(b.from_address, 200);
    const toAddress = requireText(b.to_address, 200);
    const amountUsdt = requireAmount(b.amount_usdt);
    const rateHtg = requireAmount(b.rate_htg);
    const amountHtg = requireAmount(b.amount_htg);
    return call(env, userId, sql => sql`SELECT public.nova_crypto_deposit_record(${user}::uuid, ${network}, ${txHash}, ${logIndex}::int, ${fromAddress}, ${toAddress}, ${amountUsdt}::numeric, ${rateHtg}::numeric, ${amountHtg}::numeric) AS r`);
  }

  // ---- Validations joueurs (port de *_validate / *_player_check) ----
  if (path === '/api/game/validate' && method === 'POST') {
    const b = await readJson(request);
    const game = requireText(b.game, 20);
    if (!GAME_RE.test(game)) throw new ApiError(400, 'invalid_input');
    return call(env, userId, sql => sql`SELECT public.nova_game_validate_allow(${game}) AS r`);
  }
  if (path === '/api/game/player-check' && method === 'POST') {
    const b = await readJson(request);
    const game = requireText(b.game, 20);
    if (!GAME_RE.test(game)) throw new ApiError(400, 'invalid_input');
    const playerId = requireText(b.player_id, 100);
    const status = requireText(b.status, 30);
    const region = b.region == null ? null : requireText(b.region, 50);
    const playerName = b.player_name == null ? null : requireText(b.player_name, 100);
    return call(env, userId, sql => sql`SELECT public.nova_game_player_check_record(${game}, ${playerId}, ${status}, ${region}, ${playerName}) AS r`);
  }
  if (path === '/api/game/packs' && method === 'GET') {
    const game = url.searchParams.get('game') || '';
    if (!GAME_RE.test(game)) throw new ApiError(400, 'invalid_input');
    return call(env, userId, sql => sql`SELECT public.nova_game_packs(${game}) AS r`);
  }

  // ---- Anti-fraude (port de used_transaction / used_image) ----
  if (path === '/api/admin/used-transactions' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const idTransaction = requireText(b.id_transaction, 200);
    const orderId = requireUuid(b.order_id);
    const amountHtg = requireAmount(b.amount_htg);
    return call(env, userId, sql => sql`SELECT public.nova_used_transaction_record(${idTransaction}, ${orderId}::uuid, ${amountHtg}::numeric) AS r`);
  }
  if (path === '/api/admin/used-images' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const imageHash = requireText(b.image_hash, 200);
    const orderId = requireUuid(b.order_id);
    return call(env, userId, sql => sql`SELECT public.nova_used_image_record(${imageHash}, ${orderId}::uuid) AS r`);
  }

  // ---- Blood Strike : vérification de l'ID joueur (ne déplace pas d'argent) ----
  // Limite de requêtes par compte ; la trace enregistrée autorise ensuite l'achat (30 min, voir nova_wallet_purchase_pack).
  if (path === '/api/bloodstrike/validate' && method === 'POST') {
    const b = await readJson(request);
    const playerId = cleanPlayerId(b.player_id);
    if (!isPlayerId(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });
    const allowedRows = await runAs(env, userId, sql => sql`SELECT public.nova_bloodstrike_allow_request(${userId}::uuid) AS r`);
    if (allowedRows?.[0]?.r !== true) return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });
    const check = await checkPlayerWithProvider(env, playerId);
    const name = check.player_name || null;
    const recRows = await runAs(env, userId, sql => sql`SELECT public.nova_bloodstrike_record_check(${userId}::uuid, ${playerId}::text, ${check.status}::text, ${name}::text) AS r`);
    // Une vérification réussie doit être enregistrée : c'est elle qui autorise l'achat.
    if (recRows?.[0]?.r !== true) return Response.json({ ok: false, status: 'unavailable' }, { headers: NO_STORE });
    if (check.status === 'valid') {
      return Response.json({ ok: true, status: 'valid', player_name: name }, { headers: NO_STORE });
    }
    return Response.json({
      ok: false,
      status: check.status === 'invalid' ? 'player_not_found' : 'id_not_verified'
    }, { headers: NO_STORE });
  }

  // ---- Poppo Live : vérification de l'ID utilisateur via G2Bulk (ne déplace pas d'argent) ----
  // Désactivée tant que POPPO_ID_CHECK !== 'true'. Réponses : valid (avec le nom du joueur), player_not_found
  // (ID introuvable : l'achat sera refusé), id_not_verified (fournisseur indisponible : double saisie habituelle).
  if (path === '/api/poppo/validate' && method === 'POST') {
    if (env.POPPO_ID_CHECK !== 'true') return Response.json({ ok: false, status: 'id_not_verified' }, { headers: NO_STORE });
    const b = await readJson(request);
    const playerId = cleanPoppoUserId(b.player_id);
    if (!isPoppoUserId(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });
    const allowedRows = await runAs(env, userId, sql => sql`SELECT public.nova_poppo_allow_request(${userId}::uuid) AS r`);
    if (allowedRows?.[0]?.r !== true) return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });
    const check = await checkPoppoPlayer(env, playerId);
    const name = check.player_name || null;
    const recRows = await runAs(env, userId, sql => sql`SELECT public.nova_poppo_record_check(${userId}::uuid, ${playerId}::text, ${check.status}::text, ${name}::text) AS r`);
    if (recRows?.[0]?.r !== true) return Response.json({ ok: false, status: 'id_not_verified' }, { headers: NO_STORE });
    if (check.status === 'valid') {
      return Response.json({ ok: true, status: 'valid', player_name: name }, { headers: NO_STORE });
    }
    return Response.json({
      ok: false,
      status: check.status === 'invalid' ? 'player_not_found' : 'id_not_verified'
    }, { headers: NO_STORE });
  }

  // ---- PIN (does not move money) ----
  if (path === '/api/pin/status' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_pin_status(${userId}::uuid) AS r`);
  }
  if (path === '/api/pin/set' && method === 'POST') {
    const b = await readJson(request);
    const pin = requirePin(b.pin);
    return call(env, userId, sql => sql`SELECT public.nova_pin_set(${userId}::uuid, ${pin}) AS r`);
  }
  if (path === '/api/pin/verify' && method === 'POST') {
    const b = await readJson(request);
    const pin = requirePin(b.pin);
    const action = typeof b.action === 'string' ? b.action : '';
    return call(env, userId, sql => sql`SELECT public.nova_pin_verify(${userId}::uuid, ${pin}, ${action}) AS r`);
  }
  if (path === '/api/pin/change' && method === 'POST') {
    const b = await readJson(request);
    const oldPin = requirePin(b.old_pin), newPin = requirePin(b.new_pin);
    return call(env, userId, sql => sql`SELECT public.nova_pin_change(${userId}::uuid, ${oldPin}, ${newPin}) AS r`);
  }

  // ---- Parrainage (port de referral_* de Cash Boost) ----
  if (path === '/api/referral' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_referral_summary(${userId}::uuid) AS r`);
  }
  if (path === '/api/referral/apply' && method === 'POST') {
    const b = await readJson(request);
    const code = typeof b.code === 'string' ? b.code.replace(/\s/g, '').toUpperCase() : '';
    if (!REFERRAL_RE.test(code)) throw new ApiError(400, 'invalid_code');
    return call(env, userId, sql => sql`SELECT public.nova_referral_apply(${userId}::uuid, ${code}::text) AS r`);
  }
  // ---- Avis sur une commande livrée (port de submit_order_review) ----
  if (path === '/api/reviews' && method === 'POST') {
    const b = await readJson(request);
    const orderId = requireUuid(b.order_id);
    const rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ApiError(400, 'invalid_rating');
    const comment = b.comment == null ? null : String(b.comment);
    if (comment && comment.length > 300) throw new ApiError(400, 'comment_too_long');
    const showName = b.show_name !== false;
    return call(env, userId, sql => sql`
      SELECT public.nova_submit_order_review(${userId}::uuid, ${orderId}::uuid, ${rating}::int, ${comment}::text, ${showName}::boolean) AS r`);
  }

  // ---- Money-moving (gated by FINANCIAL_OPS_ENABLED) ----
  // Dépôt MonCash / NatCash : le client colle le code du SMS (Txn ID 12 chiffres, TransCode 14 chiffres).
  // Le montant vient toujours du SMS enregistré côté serveur, jamais du client (voir db/migrations/0009_sms_deposits.sql).
  if (path === '/api/deposit/sms' && method === 'POST') {
    requireDepositsEnabled(env);
    const b = await readJson(request);
    const providerInput = typeof b.provider === 'string' ? b.provider.trim().toLowerCase() : '';
    if (providerInput !== 'moncash' && providerInput !== 'natcash') throw new ApiError(400, 'invalid_code');
    const provider = providerInput;
    const code = typeof b.code === 'string' ? b.code.replace(/\D/g, '') : '';
    const expectedLength = provider === 'moncash' ? 12 : 14;
    if (code.length !== expectedLength) throw new ApiError(400, 'invalid_code');
    return call(env, userId, sql => sql`SELECT public.nova_wallet_deposit_sms(${userId}::uuid, ${provider}::text, ${code}::text) AS r`);
  }
  if (path === '/api/purchase' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const requestId = requireUuid(b.request_id);
    const auth = requireUuid(b.pin_authorization, 'pin_required');
    if (typeof b.service_code !== 'string' || !SERVICE_RE.test(b.service_code)) throw new ApiError(400, 'invalid_input');
    const target = b.target && typeof b.target === 'object' && !Array.isArray(b.target) ? b.target : {};
    // Achat d'un pack : le prix vient de la table service_packs, jamais du client.
    if (b.pack_code != null) {
      if (typeof b.pack_code !== 'string' || !PACK_RE.test(b.pack_code)) throw new ApiError(400, 'invalid_input');
      return call(env, userId, sql => sql`
        SELECT public.nova_wallet_purchase_pack(${userId}::uuid, ${requestId}::uuid, ${b.service_code},
          ${b.pack_code}::text, ${JSON.stringify(target)}::jsonb, ${auth}::uuid) AS r`);
    }
    // Montant HTG. amount_usd reste accepté uniquement pour compatibilité avec d'anciens clients.
    const amount = requireAmount(b.amount_htg ?? b.amount_usd);
    return call(env, userId, sql => sql`
      SELECT public.nova_wallet_purchase(${userId}::uuid, ${requestId}::uuid, ${b.service_code},
        ${amount}::numeric, ${JSON.stringify(target)}::jsonb, ${auth}::uuid) AS r`);
  }
  if (path === '/api/transfer/lookup' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const code = requireText(b.code, 12, 'invalid_code');
    return call(env, userId, sql => sql`SELECT public.nova_wallet_lookup(${userId}::uuid, ${code}) AS r`);
  }
  if (path === '/api/transfer' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const requestId = requireUuid(b.request_id);
    const auth = requireUuid(b.pin_authorization, 'pin_required');
    const code = requireText(b.to_code, 12, 'invalid_code');
    const amount = requireAmount(b.amount);
    return call(env, userId, sql => sql`
      SELECT public.nova_wallet_transfer(${userId}::uuid, ${code}, ${amount}::numeric, ${requestId}::uuid, ${auth}::uuid) AS r`);
  }
  if (path === '/api/withdraw' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const requestId = requireUuid(b.request_id);
    const auth = requireUuid(b.pin_authorization, 'pin_required');
    const amount = requireAmount(b.amount);
    const destination = requireText(b.destination, 120, 'invalid_destination');
    const network = requireText(b.network, 20, 'invalid_destination');
    return call(env, userId, sql => sql`
      SELECT public.nova_withdrawal_request(${userId}::uuid, ${requestId}::uuid, ${amount}::numeric,
        ${destination}, ${network}, ${auth}::uuid) AS r`);
  }
  if (path === '/api/payment-requests' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const requestId = requireUuid(b.request_id);
    const amount = requireAmount(b.amount);
    const method_ = requireText(b.method, 20);
    const reference = b.reference == null || b.reference === '' ? null : requireText(b.reference, 120);
    return call(env, userId, sql => sql`
      SELECT public.nova_payment_request_create(${userId}::uuid, ${requestId}::uuid, ${amount}::numeric,
        ${method_}, ${reference}) AS r`);
  }

  // ---- Admin (role checked inside SQL from the JWT subject through admin_users) ----
  if (path === '/api/admin/overview' && method === 'GET') {
    return call(env, userId, sql => sql`SELECT public.nova_admin_overview() AS r`);
  }
  if (path === '/api/admin/queue' && method === 'GET') {
    // Lecture seule : demandes de dépôt, retraits et commandes à traiter, plus la liste des services.
    return call(env, userId, sql => sql`SELECT public.nova_admin_queue(50) AS r`);
  }
  if ((m = path.match(/^\/api\/admin\/payment-requests\/([^/]+)\/(approve|reject)$/)) && method === 'POST') {
    requireFinancialOps(env);
    const id = requireUuid(m[1]);
    if (m[2] === 'approve') {
      return call(env, userId, sql => sql`SELECT public.nova_payment_request_approve(${userId}::uuid, ${id}::uuid) AS r`);
    }
    const b = await readJson(request);
    const reason = typeof b.reason === 'string' ? b.reason.slice(0, 200) : '';
    return call(env, userId, sql => sql`SELECT public.nova_payment_request_reject(${id}::uuid, ${reason}) AS r`);
  }
  if ((m = path.match(/^\/api\/admin\/orders\/([^/]+)\/(refund|status|gift-codes)$/)) && method === 'POST') {
    requireFinancialOps(env);
    const id = requireUuid(m[1]);
    const b = await readJson(request);
    if (m[2] === 'refund') {
      const reason = typeof b.reason === 'string' ? b.reason.slice(0, 200) : '';
      return call(env, userId, sql => sql`SELECT public.nova_order_refund(${id}::uuid, ${reason}) AS r`);
    }
    if (m[2] === 'status') {
      const status = requireText(b.status, 20);
      return call(env, userId, sql => sql`SELECT public.nova_admin_order_status(${id}::uuid, ${status}) AS r`);
    }
    if (!Array.isArray(b.codes)) throw new ApiError(400, 'invalid_codes');
    const codes = JSON.stringify(b.codes);
    return call(env, userId, sql => sql`SELECT public.nova_admin_deliver_gift_codes(${id}::uuid, ${codes}::jsonb) AS r`);
  }
  if ((m = path.match(/^\/api\/admin\/withdrawals\/([^/]+)\/(lock|complete|fail)$/)) && method === 'POST') {
    requireFinancialOps(env);
    const id = requireUuid(m[1]);
    if (m[2] === 'lock') {
      return call(env, userId, sql => sql`SELECT public.nova_admin_withdrawal_lock(${id}::uuid) AS r`);
    }
    const b = await readJson(request);
    if (m[2] === 'complete') {
      const ref = requireText(b.provider_reference, 200);
      const payoutNonce = requireUuid(b.payout_nonce, 'invalid_payout_nonce');
      return call(env, userId, sql => sql`SELECT public.nova_admin_withdrawal_complete(${id}::uuid, ${ref}, ${payoutNonce}::uuid) AS r`);
    }
    const reason = typeof b.reason === 'string' ? b.reason.slice(0, 200) : '';
    return call(env, userId, sql => sql`SELECT public.nova_admin_withdrawal_fail(${id}::uuid, ${reason}) AS r`);
  }
  if ((m = path.match(/^\/api\/admin\/services\/([^/]+)\/active$/)) && method === 'POST') {
    if (!SERVICE_RE.test(m[1])) throw new ApiError(400, 'invalid_input');
    const b = await readJson(request);
    if (typeof b.active !== 'boolean') throw new ApiError(400, 'invalid_input');
    return call(env, userId, sql => sql`SELECT public.nova_admin_set_service_active(${m[1]}, ${b.active}::boolean) AS r`);
  }

  throw new ApiError(404, 'not_found');
}

// Handles /api/* routes that need a signed-in user. Returns null for paths it does not own.
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const owned = ['/api/wallet', '/api/transactions', '/api/orders', '/api/payment-requests', '/api/withdrawals',
    '/api/gift-codes', '/api/notifications', '/api/pin/', '/api/purchase', '/api/transfer', '/api/withdraw', '/api/admin/', '/api/packs',
   '/api/bloodstrike/', '/api/poppo/', '/api/deposit/', '/api/referral', '/api/reviews',
   '/api/settings', '/api/push/', '/api/assistant/', '/api/crypto/', '/api/game/'];
  if (!owned.some(p => url.pathname === p || (p.endsWith('/') ? url.pathname.startsWith(p) : url.pathname.startsWith(p + '/')))) return null;
  try {
    return await route(request, env, url);
  } catch (error) {
    if (error instanceof ApiError) {
      const body = { ok: false, status: error.code };
      if (error.reason) body.reason = error.reason;
      return Response.json(body, { status: error.status, headers: NO_STORE });
    }
    console.error('API route failed:', error?.message || error);
    return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: NO_STORE });
  }
}
