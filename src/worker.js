import { neon } from '@neondatabase/serverless';
import { authUrls } from './auth-config.js';
import { handleApi, verifyBearer } from './api.js';
import { handlePinReset } from './pin-reset.js';
import { sweepBloodStrike } from './bloodstrike.js';
import { handleSmsIngest } from './sms.js';
import { handleProviderStock } from './provider-stock.js';

const MAX_WEBHOOK_AGE_MS = 5 * 60 * 1000;

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function bytesToBase64Url(value) {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function verifyNeonWebhook(rawBody, request, env) {
  const JWKS_URL = authUrls(env).jwks;
  const signature = request.headers.get('x-neon-signature');
  const kid = request.headers.get('x-neon-signature-kid');
  const timestamp = request.headers.get('x-neon-timestamp');
  if (!signature || !kid || !timestamp) throw new Error('Missing Neon webhook signature headers');

  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) throw new Error('Invalid webhook timestamp');
  const age = Date.now() - timestampNumber;
  if (age > MAX_WEBHOOK_AGE_MS || age < -MAX_WEBHOOK_AGE_MS) throw new Error('Webhook timestamp outside allowed window');

  const jwksResponse = await fetch(JWKS_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!jwksResponse.ok) throw new Error('Unable to retrieve Neon Auth signing keys');
  const jwks = await jwksResponse.json();
  const jwk = jwks.keys?.find(key => key.kid === kid);
  if (!jwk) throw new Error('Neon webhook signing key not found');

  const [headerB64, emptyPayload, signatureB64] = signature.split('.');
  if (!headerB64 || emptyPayload !== '' || !signatureB64) throw new Error('Invalid detached JWS format');

  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(rawBody));
  const signaturePayload = `${timestamp}.${payloadB64}`;
  const signaturePayloadB64 = bytesToBase64Url(new TextEncoder().encode(signaturePayload));
  const signingInput = new TextEncoder().encode(`${headerB64}.${signaturePayloadB64}`);

  const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['verify']);
  const valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, base64UrlToBytes(signatureB64), signingInput);
  if (!valid) throw new Error('Invalid Neon webhook signature');
  return JSON.parse(rawBody);
}

async function handlePublicServices(request, env) {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  if (!env.DATABASE_URL) return Response.json({ error: 'Database backend is not configured' }, { status: 503 });
  const sql = neon(env.DATABASE_URL);
  const rows = await sql`SELECT public.list_active_services() AS services`;
  return Response.json({ services: rows[0]?.services ?? [], financial_ops_enabled: env.FINANCIAL_OPS_ENABLED === 'true', deposits_enabled: env.DEPOSITS_ENABLED === 'true', withdrawals_enabled: env.WITHDRAWALS_ENABLED === 'true' }, {
    headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' }
  });
}

async function handlePublicStats(request, env) {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  if (!env.DATABASE_URL) return Response.json({ error: 'Database backend is not configured' }, { status: 503 });
  const sql = neon(env.DATABASE_URL);
  const rows = await sql`SELECT public.nova_public_stats() AS stats`;
  return Response.json(rows[0]?.stats ?? {}, {
    headers: { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=600' }
  });
}

async function handleAppStoreStock(request, env) {
  if (!env.DATABASE_URL) return Response.json({ ok: false, error: 'configuration_missing' }, { status: 503 });
  const sql = neon(env.DATABASE_URL);

  if (request.method === 'GET') {
    // app_store_pack_costs is RLS-protected (admin only): the public read goes through a SECURITY DEFINER function.
    const rows = await sql`SELECT pack_id, provider_stock, stock_checked_at, mapped FROM public.nova_app_store_stock()`;
    const packs = rows.map(row => ({
      pack_id: row.pack_id,
      stock: row.provider_stock == null ? null : Number(row.provider_stock),
      checked_at: row.stock_checked_at,
      mapped: Boolean(row.mapped)
    }));
    return Response.json({ ok: true, cached: true, packs }, {
      headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' }
    });
  }

  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
  }

  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) {
    return Response.json({ ok: false, error: error?.code || 'unauthenticated' }, { status: error?.status || 401 });
  }

  // Only active administrators may refresh the supplier catalogue.
  // Set the verified Neon Auth subject and evaluate the admin check in the
  // same SQL statement/transaction. A materialized CTE guarantees the JWT
  // claims are installed before current_auth_user_id() is evaluated.
  const claims = JSON.stringify({ sub: userId });
  const authz = await sql`WITH request_claims AS MATERIALIZED (
    SELECT set_config('request.jwt.claims', ${claims}, true)
  )
  SELECT public.is_active_admin() AS is_admin
  FROM request_claims`;
  if (authz[0]?.is_admin !== true) return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });

  const fazer = env.FAZERCARDS_API_KEY;
  if (!fazer) return Response.json({ ok: false, error: 'provider_configuration_missing' }, { status: 503 });

  const headers = { 'X-API-Key': fazer, Accept: 'application/json' };
  const fetchJson = async url => {
    let response;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    } catch (error) {
      const reason = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network';
      throw new Error(`fazercards_${reason}`);
    }
    let body;
    try { body = await response.json(); } catch { throw new Error(`fazercards_invalid_json_http_${response.status}`); }
    if (!response.ok || body?.ok === false) throw new Error(`fazercards_http_${response.status}`);
    return body;
  };

  // Discover the real US Apple/iTunes category from the supplier catalogue.
  const categories = [];
  let cursor = null;
  for (let page = 0; page < 10; page++) {
    const url = new URL('https://api.fzr.cards/api/v2/giftcards');
    url.searchParams.set('limit', '200');
    if (cursor) url.searchParams.set('cursor', cursor);
    const body = await fetchJson(url.toString());
    if (!Array.isArray(body.items)) return Response.json({ ok: false, error: 'provider_catalog_invalid' }, { status: 502 });
    categories.push(...body.items);
    if (!body.meta?.has_more || !body.meta?.next_cursor) break;
    cursor = body.meta.next_cursor;
  }

  const appleUs = categories.filter(item => {
    const name = String(item.name || '').toLowerCase();
    const id = String(item.category_id || '').toLowerCase();
    const apple = name.includes('apple') || name.includes('itunes') || id.includes('apple') || id.includes('itunes');
    const us = /\b(us|usa|united states)\b/.test(name) || /_us(a)?$/.test(id);
    return apple && us && item.category_id;
  });
  if (appleUs.length !== 1) {
    return Response.json({
      ok: false,
      error: appleUs.length ? 'apple_category_ambiguous' : 'apple_us_category_not_found',
      candidates: appleUs.map(item => ({ category_id: item.category_id, name: item.name }))
    }, { status: 409 });
  }

  const categoryId = appleUs[0].category_id;
  const offerBody = await fetchJson('https://api.fzr.cards/api/v2/giftcards/cards?category_id=' + encodeURIComponent(categoryId));
  if (!Array.isArray(offerBody.offers)) return Response.json({ ok: false, error: 'provider_offers_invalid' }, { status: 502 });

  // RLS: claims must be installed in the same transaction as the read.
  const setClaims = () => sql`SELECT set_config('request.jwt.claims', ${claims}, true)`;
  const [, packs] = await sql.transaction([
    setClaims(),
    sql`SELECT pack_id FROM public.app_store_pack_costs ORDER BY pack_id`
  ]);
  if (!packs.length) return Response.json({ ok: false, error: 'no_packs_visible' }, { status: 409 });
  const parseUsd = value => {
    const name = String(value || '');
    const match = name.match(/(?:\$|USD\s*)(\d+(?:\.\d{1,2})?)|((?:\d+(?:\.\d{1,2})?))\s*(?:USD|US\$)/i);
    return match ? Number(match[1] || match[2]) : null;
  };
  const offersByAmount = new Map();
  for (const offer of offerBody.offers) {
    const amount = parseUsd(offer.name);
    if (amount == null || !offer.card_id) continue;
    const list = offersByAmount.get(amount) || [];
    list.push(offer);
    offersByAmount.set(amount, list);
  }

  const checkedAt = new Date().toISOString();
  const updates = [];
  const unmapped = [];
  for (const pack of packs) {
    const amountMatch = String(pack.pack_id).match(/^(\d+(?:\.\d+)?)_usd$/i);
    const amount = amountMatch ? Number(amountMatch[1]) : NaN;
    const candidates = offersByAmount.get(amount) || [];
    if (candidates.length !== 1) { unmapped.push(pack.pack_id); continue; }
    const offer = candidates[0];
    const stock = offer.stock == null || offer.stock === '' ? null
      : Number.isFinite(Number(offer.stock)) ? Math.max(0, Math.floor(Number(offer.stock))) : null;
    updates.push({ pack_id: pack.pack_id, card_id: String(offer.card_id), stock });
  }

  if (unmapped.length) {
    return Response.json({ ok: false, error: 'offer_mapping_incomplete', category_id: categoryId, unmapped }, { status: 409 });
  }

  // One atomic transaction: claims first, then every UPDATE (all packs or none).
  await sql.transaction([
    setClaims(),
    ...updates.map(item => sql`UPDATE public.app_store_pack_costs
      SET fazer_offer_id = ${item.card_id}, provider_stock = ${item.stock},
          stock_checked_at = ${checkedAt}, updated_at = now()
      WHERE pack_id = ${item.pack_id}`)
  ]);

  return Response.json({
    ok: true, category_id: categoryId, category_name: appleUs[0].name,
    mapped_packs: updates.length, checked_at: checkedAt,
    packs: updates.map(({ pack_id, stock }) => ({ pack_id, stock }))
  });
}

async function readWebhookBody(request) {
  const maxBytes = 16 * 1024;
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { error: new Response('Payload too large', { status: 413 }) };
  }
  if (!request.body) return { text: '' };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { error: new Response('Payload too large', { status: 413 }) };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { error: new Response('Invalid request body', { status: 400 }) };
  }
}

async function handleNeonWebhook(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!env.DATABASE_URL) return Response.json({ error: 'Database backend is not configured' }, { status: 503 });

  const body = await readWebhookBody(request);
  if (body.error) return body.error;
  const rawBody = body.text;
  const payload = await verifyNeonWebhook(rawBody, request, env);
  if (payload.event_type !== 'user.created') return Response.json({ received: true, ignored: true });

  const user = payload.user;
  if (!user?.id || !user?.email) return Response.json({ error: 'Missing user identity' }, { status: 400 });
  const userId = String(user.id);
  const email = String(user.email).trim().toLowerCase();
  const displayName = String(user.name || '').trim() || null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return Response.json({ error: 'Invalid user identifier' }, { status: 400 });
  }

  const sql = neon(env.DATABASE_URL);
  await sql`SELECT public.bootstrap_nova_user_profile(${userId}::uuid, ${email}, ${displayName})`;
  return Response.json({ received: true, profile_created: true, wallet_created: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/services') {
      try { return await handlePublicServices(request, env); }
      catch (error) { console.error('Public services endpoint failed:', error?.message || error); return Response.json({ error: 'Unable to load services' }, { status: 500 }); }
    }
    if (url.pathname === '/api/public/stats') {
      try { return await handlePublicStats(request, env); }
      catch (error) { console.error('Public stats endpoint failed:', error?.message || error); return Response.json({ error: 'Unable to load stats' }, { status: 500 }); }
    }
    if (url.pathname === '/api/stock/provider') {
      // Netflix / Nintendo : cache public + synchronisation admin (lecture seule chez le fournisseur).
      return handleProviderStock(request, { ...env, DATABASE_URL: env.API_DATABASE_URL });
    }
    if (url.pathname === '/api/stock/app-store') {
      try {
        // Least-privilege API role: the webhook role cannot read/update app_store_pack_costs nor run is_active_admin().
        return await handleAppStoreStock(request, { ...env, DATABASE_URL: env.API_DATABASE_URL });
      }
      catch (error) {
        const message = String(error?.message || 'unknown').slice(0, 180);
        const code = String(error?.code || '');
        let diagnostic = 'internal_error';
        if (/^fazercards_(timeout|network|invalid_json|http_)/.test(message)) diagnostic = message;
        else if (/timeout|timed out|abort/i.test(message)) diagnostic = 'neon_or_database_timeout';
        else if (/neon|database|postgres|sql|relation .* does not exist|permission denied/i.test(message) || code) diagnostic = 'neon_database_error';
        console.error('App Store stock sync diagnostic:', JSON.stringify({
          diagnostic, error_name: String(error?.name || 'Error').slice(0, 60),
          error_code: code.slice(0, 40), message
        }));
        return Response.json({ ok: false, error: diagnostic }, { status: diagnostic.startsWith('fazercards_') ? 502 : 503, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (url.pathname === '/api/neon-auth/webhook') {
      try {
        return await handleNeonWebhook(request, env);
      } catch (error) {
        const message = error?.message || 'unknown error';
        console.error('Neon Auth webhook failed:', message);
        const status = /signature|timestamp|detached JWS|signing key/i.test(message) ? 401
          : /missing user|invalid user/i.test(message) ? 400
          : 500;
        return Response.json({ error: status === 500 ? 'Webhook processing failed; retry later' : 'Webhook rejected' }, { status });
      }
    }
    if (url.pathname === '/api/sms/ingest') {
      try { return await handleSmsIngest(request, env); }
      catch (error) { console.error('SMS ingest failed:', error?.message || error); return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } }); }
    }
    if (url.pathname === '/api/pin/reset/request' || url.pathname === '/api/pin/reset/confirm') {
      // Réinitialisation du PIN par code e-mail (doit passer avant le routeur /api/pin/ de api.js).
      return handlePinReset(request, { ...env, DATABASE_URL: env.API_DATABASE_URL });
    }
    if (url.pathname.startsWith('/api/')) {
      const apiResponse = await handleApi(request, { ...env, DATABASE_URL: env.API_DATABASE_URL });
      if (apiResponse) return apiResponse;
      return Response.json({ ok: false, status: 'not_found' }, { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(sweepBloodStrike(env).then(
      r => { if (r && !r.skipped) console.log('Blood Strike balayage :', JSON.stringify(r)); },
      e => console.error('Blood Strike balayage échoué :', e?.message || e)
    ));
  }
};
