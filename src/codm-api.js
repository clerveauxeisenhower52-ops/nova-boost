// Call of Duty Mobile (recharge par compte, livraison manuelle).
//   POST /api/codm/order              → chiffre identifiant + mot de passe, puis achète le pack (migration 0053)
//   GET  /api/admin/codm/<order_id>   → administrateur : déchiffre pour livrer (consultation notée en base)
// Secret Cloudflare requis : CODM_ENCRYPTION_KEY (32 caractères au moins). Sans lui, aucun achat n'est accepté.
// Rien de ce fichier ne doit écrire le corps d'une requête dans les journaux.
import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PACK_RE = /^codm-\d{2,6}$/;
const TYPES = new Set(['google', 'callofduty', 'facebook']);
const PHONE_RE = /^\+?[0-9]{8,15}$/;
const MAX_BODY = 2048;
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const HTTP = { unauthenticated: 401, forbidden: 403, not_found: 404, insufficient_funds: 402, wallet_frozen: 423, service_unavailable: 404, pack_unavailable: 404 };

const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function aesKey(secret) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
// Le texte chiffré est lié au client et à sa demande : déplacé sur une autre commande, il devient illisible.
const aad = (userId, requestId) => new TextEncoder().encode(`codm:${userId}:${requestId}`.toLowerCase());

export async function seal(secret, userId, requestId, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(userId, requestId) },
    await aesKey(secret), new TextEncoder().encode(JSON.stringify(data)));
  return `v1.${b64(iv)}.${b64(new Uint8Array(out))}`;
}

export async function open(secret, userId, requestId, sealed) {
  const [version, iv, data] = String(sealed).split('.');
  if (version !== 'v1') throw new Error('format inconnu');
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: aad(userId, requestId) },
    await aesKey(secret), unb64(data));
  return JSON.parse(new TextDecoder().decode(out));
}

async function runAs(env, userId, build) {
  const sql = neon(env.API_DATABASE_URL);
  const [, , rows] = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return rows?.[0]?.r;
}

export async function handleCodmApi(request, env) {
  const path = new URL(request.url).pathname;
  const reveal = path.match(/^\/api\/admin\/codm\/([^/]+)$/);
  const order = path === '/api/codm/order' && request.method === 'POST';
  if (!order && !(reveal && request.method === 'GET')) return reply({ ok: false, status: 'not_found' }, 404);

  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }
  const key = env.CODM_ENCRYPTION_KEY || '';
  if (!env.API_DATABASE_URL || key.length < 32) return reply({ ok: false, status: 'backend_not_configured' }, 503);

  if (reveal) {
    if (!UUID_RE.test(reveal[1])) return reply({ ok: false, status: 'invalid_input' }, 400);
    const r = await runAs(env, userId, sql => sql`SELECT public.nova_codm_reveal(${reveal[1]}::uuid) AS r`);
    if (!r?.ok) return reply({ ok: false, status: r?.status || 'server_error' }, HTTP[r?.status] || 500);
    let data;
    try { data = await open(key, r.user_id, r.request_id, r.secret); }
    catch { return reply({ ok: false, status: 'decrypt_failed' }, 500); }
    return reply({ ok: true, login: data.login, password: data.password, account_type: r.account_type, whatsapp: r.whatsapp, pack: r.pack });
  }

  if (env.FINANCIAL_OPS_ENABLED !== 'true') return reply({ ok: false, status: 'operations_disabled' }, 503);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply({ ok: false, status: 'payload_too_large' }, 413);
  let b;
  try { b = JSON.parse(raw); } catch { return reply({ ok: false, status: 'invalid_json' }, 400); }
  const login = typeof b?.login === 'string' ? b.login.trim() : '';
  const password = typeof b?.password === 'string' ? b.password : '';
  const whatsapp = typeof b?.whatsapp === 'string' ? b.whatsapp.replace(/[\s()-]/g, '') : '';
  if (!UUID_RE.test(b?.request_id || '') || !PACK_RE.test(b?.pack_code || '') || !TYPES.has(b?.account_type)
      || !PHONE_RE.test(whatsapp) || login.length < 3 || login.length > 120 || password.length < 1 || password.length > 128) {
    return reply({ ok: false, status: 'invalid_input' }, 400);
  }
  const sealed = await seal(key, userId, b.request_id, { login, password });
  const r = await runAs(env, userId, sql => sql`SELECT public.nova_codm_purchase(${userId}::uuid, ${b.request_id}::uuid,
    ${b.pack_code}::text, ${b.account_type}::text, ${whatsapp}::text, ${sealed}::text) AS r`);
  if (!r) return reply({ ok: false, status: 'server_error' }, 500);
  return reply(r, r.ok ? 200 : HTTP[r.status] || 400);
}
