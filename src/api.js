import { neon } from '@neondatabase/serverless';

// Nova Boost staging API. Every request carries a Neon Auth JWT (Authorization: Bearer ...).
// The Worker verifies its EdDSA signature against the Neon Auth JWKS, then calls the
// SECURITY DEFINER SQL functions inside ONE transaction after setting request.jwt.claims.
// The SQL functions re-check that the claim `sub` equals the user they act for, so the Worker
// can never move money for someone else. Money-moving routes stay off unless
// FINANCIAL_OPS_ENABLED === 'true' (staging switch, off by default).

const AUTH_BASE_URL = 'https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth';
const JWKS_URL = `${AUTH_BASE_URL}/.well-known/jwks.json`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;
const PIN_RE = /^\d{4}$/;
const SERVICE_RE = /^[a-z0-9_-]{1,64}$/i;
const MAX_BODY_BYTES = 4096;

class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

function b64urlToBytes(value) {
  const n = value.replace(/-/g, '+').replace(/_/g, '/');
  const p = n + '='.repeat((4 - (n.length % 4)) % 4);
  return Uint8Array.from(atob(p), c => c.charCodeAt(0));
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

// Returns the verified user id (JWT `sub`) or throws ApiError(401).
async function verifyBearer(request) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const parts = token.split('.');
  if (parts.length !== 3) throw new ApiError(401, 'unauthenticated');
  let header, payload;
  try { header = decodeJson(parts[0]); payload = decodeJson(parts[1]); }
  catch { throw new ApiError(401, 'unauthenticated'); }
  if (header.alg !== 'EdDSA' || !header.kid) throw new ApiError(401, 'unauthenticated');

  const res = await fetch(JWKS_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!res.ok) throw new ApiError(503, 'auth_unavailable');
  const jwk = (await res.json()).keys?.find(k => k.kid === header.kid);
  if (!jwk) throw new ApiError(401, 'unauthenticated');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['verify']);
  const valid = await crypto.subtle.verify(
    { name: 'Ed25519' }, key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) throw new ApiError(401, 'unauthenticated');

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new ApiError(401, 'unauthenticated');
  if (typeof payload.nbf === 'number' && payload.nbf > now + 30) throw new ApiError(401, 'unauthenticated');
  if (typeof payload.sub !== 'string' || !UUID_RE.test(payload.sub)) throw new ApiError(401, 'unauthenticated');
  return payload.sub;
}

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) throw new ApiError(413, 'payload_too_large');
  try {
    const body = raw ? JSON.parse(raw) : {};
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw 0;
    return body;
  } catch { throw new ApiError(400, 'invalid_json'); }
}

// Runs `build(sql)` (returns one query) after setting the verified claims, in one transaction.
// dbRole is a no-login role: nova_boost_api for SQL functions, nova_boost_app for RLS reads.
async function runAs(env, userId, dbRole, build) {
  if (!env.DATABASE_URL) throw new ApiError(503, 'backend_not_configured');
  const sql = neon(env.DATABASE_URL);
  const roleStmt = dbRole === 'nova_boost_api' ? sql`SET LOCAL ROLE nova_boost_api` : sql`SET LOCAL ROLE nova_boost_app`;
  const results = await sql.transaction([
    roleStmt,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return results[2];
}

const STATUS_HTTP = {
  unauthenticated: 401, forbidden: 403, pin_required: 403, locked: 429,
  invalid_pin: 400, invalid_input: 400, invalid_amount: 400, invalid_action: 400,
  pin_already_set: 409, pin_not_set: 409, invalid_state: 409, order_not_refundable: 409,
  insufficient_funds: 402, wallet_frozen: 423, wallet_missing: 404, not_found: 404, order_not_found: 404,
  service_unavailable: 404, amount_out_of_range: 400, no_debit: 409
};

function fnResponse(rows, fnName) {
  const result = rows?.[0]?.[fnName];
  if (!result || typeof result !== 'object') throw new ApiError(500, 'unexpected_result');
  const status = result.ok ? 200 : (STATUS_HTTP[result.status] || 400);
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}

function requireFinancialOps(env) {
  if (env.FINANCIAL_OPS_ENABLED !== 'true') throw new ApiError(503, 'operations_disabled');
}

function requireUuid(value, code = 'invalid_input') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new ApiError(400, code);
  return value;
}

function requirePin(value) {
  if (typeof value !== 'string' || !PIN_RE.test(value)) throw new ApiError(400, 'invalid_pin');
  return value;
}

async function route(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  const userId = await verifyBearer(request);
  let m;

  // ---- Reads (RLS, role nova_boost_app, own rows only) ----
  if (path === '/api/me' && method === 'GET') {
    const rows = await runAs(env, userId, 'nova_boost_app', sql => sql`
      SELECT (SELECT to_jsonb(p) FROM public.profiles p WHERE p.id = ${userId}::uuid) AS profile,
             (SELECT jsonb_build_object('balance_usd', w.balance_usd, 'is_frozen', w.is_frozen)
                FROM public.wallets w WHERE w.user_id = ${userId}::uuid) AS wallet`);
    return Response.json(rows[0] || {}, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (path === '/api/transactions' && method === 'GET') {
    const rows = await runAs(env, userId, 'nova_boost_app', sql => sql`
      SELECT id, type, amount_usd, balance_after, description, created_at
      FROM public.wallet_transactions WHERE user_id = ${userId}::uuid
      ORDER BY created_at DESC LIMIT 50`);
    return Response.json({ transactions: rows }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (path === '/api/orders' && method === 'GET') {
    const rows = await runAs(env, userId, 'nova_boost_app', sql => sql`
      SELECT id, amount_usd, status, created_at
      FROM public.orders WHERE user_id = ${userId}::uuid
      ORDER BY created_at DESC LIMIT 50`);
    return Response.json({ orders: rows }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // ---- PIN ----
  if (path === '/api/pin/status' && method === 'GET') {
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql =>
      sql`SELECT public.nova_pin_status(${userId}::uuid) AS r`), 'r');
  }
  if (path === '/api/pin/set' && method === 'POST') {
    const b = await readJson(request);
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql =>
      sql`SELECT public.nova_pin_set(${userId}::uuid, ${requirePin(b.pin)}) AS r`), 'r');
  }
  if (path === '/api/pin/verify' && method === 'POST') {
    const b = await readJson(request);
    const action = typeof b.action === 'string' ? b.action : '';
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql =>
      sql`SELECT public.nova_pin_verify(${userId}::uuid, ${requirePin(b.pin)}, ${action}) AS r`), 'r');
  }
  if (path === '/api/pin/change' && method === 'POST') {
    const b = await readJson(request);
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql =>
      sql`SELECT public.nova_pin_change(${userId}::uuid, ${requirePin(b.old_pin)}, ${requirePin(b.new_pin)}) AS r`), 'r');
  }

  // ---- Money-moving (gated by FINANCIAL_OPS_ENABLED) ----
  if (path === '/api/purchase' && method === 'POST') {
    requireFinancialOps(env);
    const b = await readJson(request);
    const requestId = requireUuid(b.request_id);
    const auth = requireUuid(b.pin_authorization, 'pin_required');
    if (typeof b.service_code !== 'string' || !SERVICE_RE.test(b.service_code)) throw new ApiError(400, 'invalid_input');
    const amount = String(b.amount_usd ?? '');
    if (!AMOUNT_RE.test(amount)) throw new ApiError(400, 'invalid_amount');
    const target = b.target && typeof b.target === 'object' && !Array.isArray(b.target) ? b.target : {};
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql => sql`
      SELECT public.nova_wallet_purchase(${userId}::uuid, ${requestId}::uuid, ${b.service_code},
        ${amount}::numeric, ${JSON.stringify(target)}::jsonb, ${auth}::uuid) AS r`), 'r');
  }
  if ((m = path.match(/^\/api\/admin\/payment-requests\/([^/]+)\/approve$/)) && method === 'POST') {
    requireFinancialOps(env);
    const id = requireUuid(m[1]);
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql =>
      sql`SELECT public.nova_payment_request_approve(${userId}::uuid, ${id}::uuid) AS r`), 'r');
  }
  if ((m = path.match(/^\/api\/admin\/orders\/([^/]+)\/refund$/)) && method === 'POST') {
    requireFinancialOps(env);
    const id = requireUuid(m[1]);
    const b = await readJson(request);
    const reason = typeof b.reason === 'string' ? b.reason.slice(0, 200) : '';
    return fnResponse(await runAs(env, userId, 'nova_boost_api', sql =>
      sql`SELECT public.nova_order_refund(${id}::uuid, ${reason}) AS r`), 'r');
  }

  throw new ApiError(404, 'not_found');
}

// Handles /api/* routes that need a signed-in user. Returns null for paths it does not own.
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const owned = ['/api/me', '/api/transactions', '/api/orders', '/api/pin/', '/api/purchase', '/api/admin/'];
  if (!owned.some(p => url.pathname === p || (p.endsWith('/') && url.pathname.startsWith(p)))) return null;
  try {
    return await route(request, env, url);
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ ok: false, status: error.code }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
    }
    console.error('API route failed:', error?.message || error);
    return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
