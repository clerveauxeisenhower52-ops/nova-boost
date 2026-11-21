import { neon } from '@neondatabase/serverless';

// Réception des SMS de paiement MonCash / NatCash (porté de la fonction Supabase receive-sms de Cash Boost).
// Route : POST /api/sms/ingest, corps {"sms_text": "..."}, en-tête x-internal-secret = secret SMS_WEBHOOK_SECRET du Worker.
// Le SMS est enregistré par la fonction SQL nova_sms_ingest, avec le rôle nova_boost_backend (secret BACKEND_DATABASE_URL).
// Cette route ne déplace aucun argent : le crédit se fait ensuite par /api/deposit/sms (client connecté).
// Le texte des SMS n'est jamais écrit dans les journaux du Worker.

const MAX_SMS_LEN = 1000;
const MAX_BODY_BYTES = 4096;
const MAX_AMOUNT = 1_000_000;
const NO_STORE = { 'Cache-Control': 'no-store' };

const json = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });

// Comparaison en temps constant (on compare les empreintes SHA-256, donc la longueur ne fuit pas).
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

// Gère "1,234.50", "1.234,50", "1234,5", "10", "1,234"
export function parseAmount(raw) {
  const clean = String(raw || '').replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  if (!clean) return null;
  const parts = clean.split(/[.,]/);
  let n;
  if (parts.length === 1) {
    n = parseFloat(parts[0]);
  } else {
    const last = parts[parts.length - 1];
    n = last.length <= 2
      ? parseFloat(parts.slice(0, -1).join('') + '.' + last)
      : parseFloat(parts.join(''));
  }
  return Number.isFinite(n) && n > 0 && n < MAX_AMOUNT ? n : null;
}

// Numéro de téléphone (8 chiffres) de l'expéditeur, si présent dans le SMS
function extractSenderNumber(text, transcode) {
  const sansCode = text.replace(transcode, ' ');
  const m = sansCode.match(/(?<!\d)(?:\+?509[\s-]*)?(\d{4})[\s-]?(\d{4})(?!\d)/);
  return m ? m[1] + m[2] : null;
}

// Retourne { provider, transcode, amount, sender } ou null si le SMS n'est pas un SMS de réception reconnu.
export function parseSms(text) {
  let provider = null, transcode = null, amount = null;
  if (/TransCode|Natcash/i.test(text)) {
    provider = 'NatCash';
    // On prend la DERNIÈRE occurrence de « TransCode » : c'est celle ajoutée par NatCash en fin de SMS.
    // Le champ « content: » est écrit librement par l'expéditeur et pourrait contenir un faux code.
    const tc = [...text.matchAll(/TransCode\s*:?\s*(\d+)/gi)];
    if (tc.length > 0) transcode = tc[tc.length - 1][1];
    // On exige « received » : les SMS d'envoi sont ignorés.
    const am = text.match(/received\s*([\d,.]+)\s*HTG/i);
    if (am) amount = parseAmount(am[1]);
  } else if (/Txn ID|MonCash/i.test(text)) {
    provider = 'MonCash';
    const tc = text.match(/Txn ID\s*:?\s*(\d+)/i);
    if (tc) transcode = tc[1];
    const am = text.match(/G\s*([\d,.]+)\s*pa MonCash/i);
    if (am) amount = parseAmount(am[1]);
  }
  if (!provider || !transcode || transcode.length < 6 || !amount) return null;
  return { provider, transcode, amount, sender: extractSenderNumber(text, transcode) };
}

export async function handleSmsIngest(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  // Échec fermé : sans secret ou sans accès base, on n'accepte rien.
  if (!env.SMS_WEBHOOK_SECRET || !env.API_DATABASE_URL) return json({ ok: false, status: 'not_configured' }, 503);
  const provided = request.headers.get('x-internal-secret') || '';
  if (!(await safeEqual(provided, env.SMS_WEBHOOK_SECRET))) return json({ ok: false, status: 'unauthorized' }, 401);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ ok: false, status: 'payload_too_large' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, status: 'invalid_json' }, 400); }
  const text = body && typeof body.sms_text === 'string' ? body.sms_text : '';
  if (!text.trim()) return json({ ok: false, status: 'no_text' }, 400);
  if (text.length > MAX_SMS_LEN) return json({ ok: false, status: 'text_too_long' }, 400);

  const sms = parseSms(text);
  if (!sms) {
    console.warn('SMS non reconnu (longueur ' + text.length + ')');
    return json({ ok: false, status: 'unrecognized' }, 400);
  }

  const sql = neon(env.API_DATABASE_URL);
  // The existing API database credential already has membership in nova_boost_api.
  // Run the SECURITY DEFINER ingestion function under the same restricted role used by API routes.
  const rows = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT public.nova_sms_ingest(${sms.provider}::text, ${sms.transcode}::text, ${sms.amount}::numeric, ${text}::text, ${sms.sender}::text) AS r`
  ]);
  const result = rows?.[1]?.[0]?.r;
  if (!result || typeof result !== 'object') return json({ ok: false, status: 'server_error' }, 500);
  if (!result.ok) return json({ ok: false, status: 'invalid' }, 400);
  return json({ ok: true, status: result.status });
}
