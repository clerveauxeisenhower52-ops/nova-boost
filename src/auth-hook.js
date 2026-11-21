import { neon } from '@neondatabase/serverless';

const AUTH_BASE_URL = 'https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth';
const JWKS_URL = `${AUTH_BASE_URL}/.well-known/jwks.json`;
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
async function verifyNeonWebhook(rawBody, request) {
  const signature = request.headers.get('x-neon-signature');
  const kid = request.headers.get('x-neon-signature-kid');
  const timestamp = request.headers.get('x-neon-timestamp');
  const eventType = request.headers.get('x-neon-event-type');
  const eventId = request.headers.get('x-neon-event-id');
  if (!signature || !kid || !timestamp || !eventType || !eventId) throw new Error('Missing Neon webhook signature or event headers');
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
  const payload = JSON.parse(rawBody);
  if (payload.event_type !== eventType) throw new Error('Webhook event type mismatch');
  if (typeof payload.event_id !== 'string' || payload.event_id !== eventId) throw new Error('Webhook event ID mismatch');
  return payload;
}

const APP_ORIGIN = 'https://nova-boost-staging.cashboost0.workers.dev';
function publicCors(request) {
  const origin = request.headers.get('Origin') || '';
  const allowed = origin === APP_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allowed ? origin : 'null',
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type'
  };
}
async function handlePublicServices(request, env) {
  const headers = publicCors(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers });
  if (!env.DATABASE_URL) return Response.json({ error: 'Database backend is not configured' }, { status: 503, headers });
  const sql = neon(env.DATABASE_URL);
  // The Worker role has no direct table access: only active, non-sensitive
  // catalogue columns are exposed through this SECURITY DEFINER function.
  const rows = await sql`SELECT public.list_active_services() AS services`;
  const services = rows[0]?.services ?? [];
  return Response.json({ services }, { headers: { ...headers, 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } });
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

async function handleWebhook(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!env.DATABASE_URL) return Response.json({ error: 'Database backend is not configured' }, { status: 503 });
  const body = await readWebhookBody(request);
  if (body.error) return body.error;
  const rawBody = body.text;
  const payload = await verifyNeonWebhook(rawBody, request);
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
      catch (error) { console.error('Public services failed:', error?.message || error); return Response.json({ error: 'Unable to load services' }, { status: 500, headers: publicCors(request) }); }
    }
    if (url.pathname === '/health' && request.method === 'GET') return Response.json({ ok: true, service: 'nova-boost-auth-hook' });
    if (url.pathname !== '/api/neon-auth/webhook') return new Response('Not found', { status: 404 });
    try {
      return await handleWebhook(request, env);
    } catch (error) {
      const message = error?.message || 'unknown error';
      console.error('Neon Auth webhook failed:', message);
      const status = /signature|timestamp|detached JWS|signing key/i.test(message) ? 401
        : /missing user|invalid user/i.test(message) ? 400
        : 500;
      return Response.json({ error: status === 500 ? 'Webhook processing failed; retry later' : 'Webhook rejected' }, { status });
    }
  }
};
