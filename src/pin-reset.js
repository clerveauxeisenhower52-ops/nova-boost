import { neon } from '@neondatabase/serverless';
import { authUrls } from './auth-config.js';
import { verifyBearer } from './api.js';

// Réinitialisation du PIN par code e-mail.
//  POST /api/pin/reset/request  -> envoie un code à 6 chiffres à l'e-mail du profil (Neon Auth, type forget-password)
//  POST /api/pin/reset/confirm  { otp, new_pin } -> vérifie le code auprès de Neon Auth puis remplace le PIN
// L'adresse e-mail vient toujours de la base (profil), jamais du client. Le code n'est utilisable qu'une fois
// côté Cash Boost (empreinte SHA-256 dans pin_reset_used) et les essais sont limités par compte (SQL).
// Ne déplace pas d'argent : disponible même quand FINANCIAL_OPS_ENABLED est désactivé.

const PIN_RE = /^\d{4}$/;
const OTP_RE = /^\d{6}$/;
const MAX_BODY_CHARS = 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };
const STATUS_HTTP = {
  unauthenticated: 401, invalid_pin: 400, invalid_input: 400, invalid_code: 400,
  pin_not_set: 409, already_used: 409, too_many_attempts: 429,
  service_unavailable: 503, auth_unavailable: 503, backend_not_configured: 503
};

const reply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });
const fail = status => reply({ ok: false, status }, STATUS_HTTP[status] || 400);

async function readBody(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_CHARS) return null;
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return null;
  try {
    const body = text ? JSON.parse(text) : {};
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch { return null; }
}

// Même mécanisme que api.js : rôle sans login nova_boost_api + claims vérifiés, dans une seule transaction.
async function runAs(env, userId, build) {
  if (!env.DATABASE_URL) return null;
  const sql = neon(env.DATABASE_URL);
  const results = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return results[2]?.[0]?.r ?? null;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function maskEmail(email) {
  const [local, domain] = String(email).split('@');
  return domain ? `${local.slice(0, 1)}***@${domain}` : '';
}

// Appel serveur à Neon Auth (Better Auth, plugin email-otp). Renvoie { status, body }.
async function authPost(env, origin, path, payload) {
  const { base } = authUrls(env);
  try {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: origin },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
    let body = null;
    try { body = await res.json(); } catch { /* corps vide */ }
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null };
  }
}

export async function handlePinReset(request, env) {
  if (request.method !== 'POST') return reply({ ok: false, status: 'method_not_allowed' }, 405);
  const url = new URL(request.url);
  const isRequest = url.pathname === '/api/pin/reset/request';
  try {
    const userId = await verifyBearer(request, env);
    if (!env.DATABASE_URL) return fail('backend_not_configured');
    const body = await readBody(request);
    if (body === null) return fail('invalid_input');

    if (isRequest) {
      const gate = await runAs(env, userId, sql => sql`SELECT public.nova_pin_reset_allow(${userId}::uuid, 'request'::text) AS r`);
      if (!gate) return reply({ ok: false, status: 'server_error' }, 500);
      if (!gate.ok) return fail(gate.status);
      const sent = await authPost(env, url.origin, '/email-otp/send-verification-otp', { email: gate.email, type: 'forget-password' });
      if (sent.status < 200 || sent.status >= 300) return fail('auth_unavailable');
      return reply({ ok: true, status: 'sent', masked_email: maskEmail(gate.email) });
    }

    // confirm
    const otp = typeof body.otp === 'string' ? body.otp.replace(/\s/g, '') : '';
    const newPin = typeof body.new_pin === 'string' ? body.new_pin : '';
    if (!OTP_RE.test(otp)) return fail('invalid_code');
    if (!PIN_RE.test(newPin)) return fail('invalid_pin');

    // Chaque tentative est comptée avant la vérification du code.
    const gate = await runAs(env, userId, sql => sql`SELECT public.nova_pin_reset_allow(${userId}::uuid, 'confirm'::text) AS r`);
    if (!gate) return reply({ ok: false, status: 'server_error' }, 500);
    if (!gate.ok) return fail(gate.status);

    const check = await authPost(env, url.origin, '/email-otp/check-verification-otp', { email: gate.email, type: 'forget-password', otp });
    if (check.status === 0 || check.status >= 500) return fail('auth_unavailable');
    if (check.status === 429) return fail('too_many_attempts');
    if (check.status < 200 || check.status >= 300 || check.body?.success === false) return fail('invalid_code');

    const otpRef = await sha256Hex(`${userId}:${otp}`);
    const applied = await runAs(env, userId, sql => sql`SELECT public.nova_pin_reset_apply(${userId}::uuid, ${newPin}::text, ${otpRef}::text) AS r`);
    if (!applied) return reply({ ok: false, status: 'server_error' }, 500);
    return reply(applied, applied.ok ? 200 : (STATUS_HTTP[applied.status] || 400));
  } catch (error) {
    if (error && typeof error.status === 'number' && typeof error.code === 'string') {
      const out = { ok: false, status: error.code };
      if (error.reason) out.reason = error.reason;
      return reply(out, error.status);
    }
    console.error('PIN reset failed:', error?.message || error);
    return reply({ ok: false, status: 'server_error' }, 500);
  }
}
