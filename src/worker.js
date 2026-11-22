import { neon } from '@neondatabase/serverless';
import { authUrls } from './auth-config.js';
import { handleApi } from './api.js';
import { sweepBloodStrike } from './bloodstrike.js';
import { handleSmsIngest } from './sms.js';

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
  return Response.json({ services: rows[0]?.services ?? [], financial_ops_enabled: env.FINANCIAL_OPS_ENABLED === 'true', deposits_enabled: env.DEPOSITS_ENABLED === 'true' }, {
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
    const rows = await sql`SELECT pack_id, provider_stock, stock_checked_at FROM public.app_store_pack_costs ORDER BY pack_id`;
    const packs = rows.map(row => ({
      pack_id: row.pack_id,
      stock: row.provider_stock == null ? null : Number(row.provider_stock),
      checked_at: row.stock_checked_at
    }));
    return Response.json({ ok: true, cached: true, packs }, {
      headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' }
    });
  }

  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
  }

  const auth = request.headers.get('Authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const fazer = env.FAZERCARDS_API_KEY;
  if (!fazer) return Response.json({ ok: false, error: 'provider_configuration_missing' }, { status: 503 });

  const rows = await sql`SELECT pack_id, fazer_offer_id FROM public.app_store_pack_costs ORDER BY pack_id`;
  // Do not guess provider IDs: refuse a live refresh until every pack is mapped.
  if (rows.some(row => !row.fazer_offer_id || !String(row.fazer_offer_id).trim())) {
    return Response.json({ ok: false, error: 'offer_mapping_incomplete' }, { status: 409 });
  }
  const response = await fetch('https://api.fzr.cards/api/v2/giftcards/cards?category_id=app_store_itunes_us', {
    headers: { 'X-API-Key': fazer },
    signal: AbortSignal.timeout(12000)
  });
  const body = await response.json();
  console.log('FazerCards App Store stock response:', JSON.stringify({
  status: response.status,
  ok: body?.ok,
  offers_count: Array.isArray(body?.offers) ? body.offers.length : null,
  error: body?.error ?? null,
  message: body?.message ?? null
}));
  if (!response.ok || body?.ok === false || !Array.isArray(body?.offers)) {
    return Response.json({ ok: false, error: 'provider_unavailable' }, { status: 502 });
  }

  const offers = new Map(body.offers.map(offer => [String(offer.card_id), offer]));
  const checkedAt = new Date().toISOString();
  const packs = [];

  for (const row of rows) {
    const offer = offers.get(String(row.fazer_offer_id));
    const raw = offer?.stock;
    const stock = raw == null || raw === ''
      ? null
      : Number.isFinite(Number(raw)) ? Math.max(0, Math.floor(Number(raw))) : null;

    await sql`UPDATE public.app_store_pack_costs
      SET provider_stock = ${stock}, stock_checked_at = ${checkedAt}, updated_at = now()
      WHERE pack_id = ${row.pack_id}`;

    packs.push({ pack_id: row.pack_id, stock });
  }

  return Response.json({ ok: true, cached: false, packs, checked_at: checkedAt });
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
    if (url.pathname === '/api/stock/app-store') {
      try { return await handleAppStoreStock(request, env); }
      catch (error) { console.error('App Store stock endpoint failed:', error?.message || error); return Response.json({ ok: false, error: 'stock_temporarily_unavailable' }, { status: 502 }); }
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
