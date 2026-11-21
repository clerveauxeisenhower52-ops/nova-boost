import { neon } from '@neondatabase/serverless';

// Réception des SMS de paiement MonCash / NatCash.
// Route : POST /api/sms/ingest, corps {"sms_text":"..."}, en-tête x-internal-secret.
// Le crédit du portefeuille reste séparé : aucun crédit n'est effectué ici.
// Le texte des SMS n'est jamais écrit dans les journaux du Worker.

const MAX_SMS_LEN = 1000;
const MAX_BODY_BYTES = 4096;
const MAX_AMOUNT = 1_000_000;
const NO_STORE = { 'Cache-Control': 'no-store' };

const json = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });

async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b))
  ]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function parseAmount(raw) {
  const clean = String(raw || '').replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  if (!clean) return null;
  const parts = clean.split(/[.,]/);
  let n;
  if (parts.length === 1) n = parseFloat(parts[0]);
  else {
    const last = parts[parts.length - 1];
    n = last.length <= 2
      ? parseFloat(parts.slice(0, -1).join('') + '.' + last)
      : parseFloat(parts.join(''));
  }
  return Number.isFinite(n) && n > 0 && n < MAX_AMOUNT ? n : null;
}

function extractSenderNumber(text, transcode) {
  const sansCode = text.replace(transcode, ' ');
  // Haïti : accepte 8 chiffres ou le préfixe pays 509 suivi de 8 chiffres.
  const m = sansCode.match(/(?<!\d)(?:\+?509[\s-]*)?(\d{4})[\s-]?(\d{4})(?!\d)/);
  return m ? m[1] + m[2] : null;
}

// Reconnaît uniquement les confirmations de réception montrées par l'utilisateur.
// Les SMS "Ou voye", OTP, achats et messages promotionnels sont volontairement exclus.
export function parseSms(text) {
  const message = String(text || '').replace(/\s+/g, ' ').trim();
  let provider = null, transcode = null, amount = null;

  if (/^You received\b/i.test(message)) {
    provider = 'NatCash';
    const tc = message.match(/\bTransCode\s*:\s*(\d{6,})\b/i);
    const am = message.match(/^You received\s+([\d,.]+)\s+HTG\b/i);
    if (tc) transcode = tc[1];
    if (am) amount = parseAmount(am[1]);
  } else if (/^Ou resevwa\b/i.test(message)) {
    provider = 'MonCash';
    const tc = message.match(/\bTxn ID\s*:\s*(\d{6,})\b/i);
    const am = message.match(/^Ou resevwa\s+G\s*([\d,.]+)\s+pa MonCash\b/i);
    if (tc) transcode = tc[1];
    if (am) amount = parseAmount(am[1]);
  }

  if (!provider || !transcode || !amount) return null;
  return { provider, transcode, amount, sender: extractSenderNumber(message, transcode) };
}

export async function handleSmsIngest(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  if (!env.SMS_WEBHOOK_SECRET || !env.API_DATABASE_URL) return json({ ok: false, status: 'not_configured' }, 503);
  const provided = request.headers.get('x-internal-secret') || '';
  if (!(await safeEqual(provided, env.SMS_WEBHOOK_SECRET))) return json({ ok: false, status: 'unauthorized' }, 401);

  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return json({ ok: false, status: 'payload_too_large' }, 413);
  if (!request.body) return json({ ok: false, status: 'invalid_json' }, 400);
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
        return json({ ok: false, status: 'payload_too_large' }, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let raw;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return json({ ok: false, status: 'invalid_json' }, 400); }
  let body;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, status: 'invalid_json' }, 400); }

  const text = body && typeof body.sms_text === 'string'
    ? body.sms_text
    : body && typeof body.text === 'string' ? body.text : '';
  if (!text.trim()) return json({ ok: false, status: 'no_text' }, 400);
  if (text.length > MAX_SMS_LEN) return json({ ok: false, status: 'text_too_long' }, 400);

  // Ping TEST de SMS to Forwarder : réponse 2xx, sans insertion ni crédit.
  if (text.trim().replace(/\s+/g, ' ').toLowerCase() === 'test message') {
    return json({ ok: true, status: 'test_received' });
  }

  const sms = parseSms(text);
  if (!sms) {
    console.warn('SMS non reconnu ou non entrant (longueur ' + text.length + ')');
    return json({ ok: false, status: 'unrecognized' }, 400);
  }

  const sql = neon(env.API_DATABASE_URL);
  const rows = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT public.nova_sms_ingest(${sms.provider}::text, ${sms.transcode}::text, ${sms.amount}::numeric, ${text}::text, ${sms.sender}::text) AS r`
  ]);
  const result = rows?.[1]?.[0]?.r;
  if (!result || typeof result !== 'object') return json({ ok: false, status: 'server_error' }, 500);
  if (!result.ok) return json({ ok: false, status: 'invalid' }, 400);
  return json({ ok: true, status: result.status });
}
