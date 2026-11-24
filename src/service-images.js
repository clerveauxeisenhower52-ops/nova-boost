// Photos des cartes de services (onglet Services).
//   GET    /api/service-images             -> { ok, versions: { code: version } }  (public, cache 60 s)
//   GET    /api/service-image/<code>?v=... -> l'image (public, cache long : la version change à chaque nouvelle photo)
//   POST   /api/admin/service-image/<code> -> { mime, data (base64) }  admin « owner » ou « admin » seulement
//   DELETE /api/admin/service-image/<code> -> retire la photo
// Le droit admin est vérifié dans SQL (nova_admin_set_service_image) à partir du JWT Neon Auth vérifié ici.
// Les requêtes passent par API_DATABASE_URL avec le rôle sans connexion nova_boost_api, comme le reste de l'API.
import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

const CODE_RE = /^[a-z0-9_-]{1,64}$/;
const MIME = new Set(['image/webp', 'image/jpeg']);
const MAX_BODY_BYTES = 450 * 1024; // ~300 Ko d'image une fois encodée en base64, plus le JSON
const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });

async function asApi(env, claims, build) {
  const sql = neon(env.API_DATABASE_URL);
  const steps = [sql`SET LOCAL ROLE nova_boost_api`];
  if (claims) steps.push(sql`SELECT set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`);
  steps.push(build(sql));
  const results = await sql.transaction(steps);
  return results[results.length - 1];
}

async function readBody(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return null; }
}

function b64ToBytes(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function versions(env) {
  const rows = await asApi(env, null, sql => sql`SELECT public.nova_service_image_versions() AS v`);
  return Response.json({ ok: true, versions: rows[0]?.v || {} }, {
    headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' }
  });
}

async function image(request, env, ctx, code) {
  const url = new URL(request.url);
  const versioned = /^\d{1,16}$/.test(url.searchParams.get('v') || '');
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache && versioned) {
    const hit = await cache.match(request);
    if (hit) return hit;
  }
  const rows = await asApi(env, null, sql => sql`SELECT mime, data_b64, updated_at FROM public.nova_service_image(${code})`);
  const row = rows[0];
  if (!row || !MIME.has(row.mime)) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
  const res = new Response(b64ToBytes(row.data_b64), {
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    }
  });
  if (cache && versioned && ctx?.waitUntil) ctx.waitUntil(cache.put(request, res.clone()));
  return res;
}

async function adminWrite(request, env, code) {
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }
  const claims = { sub: userId };
  if (request.method === 'DELETE') {
    const rows = await asApi(env, claims, sql => sql`SELECT public.nova_admin_delete_service_image(${code}) AS r`);
    const r = rows[0]?.r || { ok: false, status: 'server_error' };
    return reply(r, r.ok ? 200 : r.status === 'forbidden' ? 403 : r.status === 'not_found' ? 404 : 400);
  }
  const body = await readBody(request);
  if (!body || !MIME.has(body.mime) || typeof body.data !== 'string' || !/^[A-Za-z0-9+/=]{100,420000}$/.test(body.data)) {
    return reply({ ok: false, status: 'invalid_input' }, 400);
  }
  const rows = await asApi(env, claims, sql => sql`SELECT public.nova_admin_set_service_image(${code}, ${body.mime}, ${body.data}) AS r`);
  const r = rows[0]?.r || { ok: false, status: 'server_error' };
  return reply(r, r.ok ? 200 : r.status === 'forbidden' ? 403 : r.status === 'not_found' ? 404 : 400);
}

// Retourne une réponse pour les chemins des photos, ou null pour les autres chemins.
export async function handleServiceImages(request, env, ctx) {
  const path = new URL(request.url).pathname;
  let m;
  const isList = path === '/api/service-images';
  const isImage = (m = path.match(/^\/api\/service-image\/([^/]+)$/));
  const isAdmin = !isImage && (m = path.match(/^\/api\/admin\/service-image\/([^/]+)$/));
  if (!isList && !isImage && !isAdmin) return null;
  if (!env.API_DATABASE_URL) return reply({ ok: false, status: 'backend_not_configured' }, 503);
  try {
    if (isList) return request.method === 'GET' ? await versions(env) : reply({ ok: false, status: 'method_not_allowed' }, 405);
    const code = m[1];
    if (!CODE_RE.test(code)) return reply({ ok: false, status: 'invalid_input' }, 400);
    if (isImage) return request.method === 'GET' ? await image(request, env, ctx, code) : reply({ ok: false, status: 'method_not_allowed' }, 405);
    if (request.method !== 'POST' && request.method !== 'DELETE') return reply({ ok: false, status: 'method_not_allowed' }, 405);
    return await adminWrite(request, env, code);
  } catch (error) {
    console.error('Photos des cartes :', error?.message || error);
    return reply({ ok: false, status: 'server_error' }, 500);
  }
}
