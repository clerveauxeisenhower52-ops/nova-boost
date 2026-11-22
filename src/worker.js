import { neon } from '@neondatabase/serverless';
import { authUrls } from './auth-config.js';
import { handleApi } from './api.js';
import { sweepBloodStrike } from './bloodstrike.js';
import { handleSmsIngest } from './sms.js';

const MAX_WEBHOOK_AGE_MS = 5 * 60 * 1000;

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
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
  // Only active, non-sensitive catalogue columns, through a SECURITY DEFINER function.
  const rows = await sql`SELECT public.list_active_services() AS services`;
  return Response.json({ services: rows[0]?.services ?? [], financial_ops_enabled: env.FINANCIAL_OPS_ENABLED === 'true', deposits_enabled: env.DEPOSITS_ENABLED === 'true' }, {
    headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' }
  });
}

// Statistiques publiques (accueil) : agrégats et avis publiés, noms masqués, sans compte.
async function handlePublicStats(request, env) {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  if (!env.DATABASE_URL) return Response.json({ error: 'Database backend is not configured' }, { status: 503 });
  const sql = neon(env.DATABASE_URL);
  const rows = await sql`SELECT public.nova_public_stats() AS stats`;
  return Response.json(rows[0]?.stats ?? {}, {
    headers: { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=600' }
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
    // Réception des SMS MonCash / NatCash (secret partagé x-internal-secret, voir src/sms.js).
    if (url.pathname === '/api/sms/ingest') {
      try { return await handleSmsIngest(request, env); }
      catch (error) { console.error('SMS ingest failed:', error?.message || error); return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } }); }
    }
    if (url.pathname.startsWith('/api/')) {
      // Authenticated routes use their own secret: a login role that is a member of
      // nova_boost_api and nova_boost_app (the webhook role cannot assume them).
      const apiResponse = await handleApi(request, { ...env, DATABASE_URL: env.API_DATABASE_URL });
      if (apiResponse) return apiResponse;
      return Response.json({ ok: false, status: 'not_found' }, { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },

  // Cron (chaque minute) : livraison automatique des commandes Blood Strike.
  // Sans effet tant que BLOODSTRIKE_AUTOFULFIL n'est pas à 'true' sur le Worker.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sweepBloodStrike(env).then(
      r => { if (r && !r.skipped) console.log('Blood Strike balayage :', JSON.stringify(r)); },
      e => console.error('Blood Strike balayage échoué :', e?.message || e)
    ));
  }
};
