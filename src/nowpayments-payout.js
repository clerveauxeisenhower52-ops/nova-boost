import { neon } from '@neondatabase/serverless';

// Envoi d'USDT par NOWPayments (BSC et Polygon).
// Interrupteurs : NOWPAYMENTS_PAYOUT = "true" ET nowpayments_config.enabled en base.
// Secrets : NOWPAYMENTS_API_KEY, NOWPAYMENTS_EMAIL, NOWPAYMENTS_PASSWORD, NOWPAYMENTS_2FA_SECRET.
// Anti-doublon : la commande passe à « sending » AVANT la demande. Sans réponse claire, elle passe
// en « review » (vérification manuelle) : jamais de second envoi ni de remboursement automatique.
const API = 'https://api.nowpayments.io/v1';
const CODES = { bsc: 'usdtbsc', polygon: 'usdtmatic' };

export async function totp(secret, now = Date.now()) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...String(secret).toUpperCase().replace(/[\s=]/g, '')]
    .map(c => { const i = abc.indexOf(c); if (i < 0) throw new Error('bad_2fa_secret'); return i.toString(2).padStart(5, '0'); }).join('');
  const key = Uint8Array.from(bits.match(/.{8}/g) || [], b => parseInt(b, 2));
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setUint32(4, Math.floor(now / 30000));
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1000000;
  return String(n).padStart(6, '0');
}

export async function sweepNowPayments(env, deps = {}) {
  if (env.NOWPAYMENTS_PAYOUT !== 'true') return { skipped: 'disabled' };
  if (!env.NOWPAYMENTS_API_KEY || !env.NOWPAYMENTS_EMAIL || !env.NOWPAYMENTS_PASSWORD || !env.NOWPAYMENTS_2FA_SECRET) return { skipped: 'no_key' };
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = deps.sql || (url ? neon(url) : null);
  if (!sql) return { skipped: 'not_configured' };
  const fetchImpl = deps.fetch || fetch;

  const api = async (path, body, token) => {
    const res = await fetchImpl(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-api-key': env.NOWPAYMENTS_API_KEY, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000)
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* réponse « OK » en texte */ }
    if (!res.ok) { const e = new Error(`np_http_${res.status} ${String(data?.message || '').slice(0, 120)}`); e.status = res.status; throw e; }
    return data;
  };
  const step = async (id, name, batch = null, withdrawal = null, note = null) =>
    (await sql`SELECT public.nova_np_step(${id}::uuid, ${name}::text, ${batch}::text, ${withdrawal}::text, ${note}::text) AS r`)?.[0]?.r || {};
  const verify = async (id, batch, token) => {
    await api(`/payout/${encodeURIComponent(batch)}/verify`, { verification_code: await totp(env.NOWPAYMENTS_2FA_SECRET) }, token);
    await step(id, 'verified', batch);
  };

  // Connexion AVANT de réserver une commande : un échec ici ne bloque rien.
  const { token } = await api('/auth', { email: env.NOWPAYMENTS_EMAIL, password: env.NOWPAYMENTS_PASSWORD });
  if (!token) return { skipped: 'auth_failed' };
  const work = (await sql`SELECT public.nova_np_work() AS r`)?.[0]?.r || {};
  const out = {};
  const count = k => { out[k] = (out[k] || 0) + 1; };

  for (const t of work.track || []) {
    try {
      const data = await api(`/payout/${encodeURIComponent(t.np_batch_id)}`, null, token);
      const list = Array.isArray(data) ? data : data.withdrawals || [];
      const w = list.find(x => String(x.id) === String(t.np_withdrawal_id));
      const status = String(w?.status || '').toUpperCase();
      if (status === 'FINISHED') { await step(t.order_id, 'confirmed', null, null, w.hash || null); count('confirmed'); }
      else if (status === 'FAILED' || status === 'REJECTED') { await step(t.order_id, 'failed', null, null, w.error || status); count('refunded'); }
      else {
        if (!t.np_verified_at && status === 'CREATING') await verify(t.order_id, t.np_batch_id, token);
        count('pending');
      }
    } catch (e) { console.warn('NOWPayments : suivi reporté :', e.message); count('error'); }
  }

  const n = work.new;
  if (!n) return { ok: true, ...out };
  const currency = CODES[n.network];
  if (!currency) { await step(n.order_id, 'requeue', null, null, 'Réseau non géré'); return { ok: true, held: 1 }; }
  if (!(await step(n.order_id, 'sending')).ok) return { ok: true, ...out };
  let batch;
  try {
    batch = await api('/payout', { withdrawals: [{ address: n.to_address, currency, amount: Number(n.amount_usdt), unique_external_id: n.order_id }] }, token);
  } catch (e) {
    // Refus net (4xx) : rien n'a été créé. Coupure ou erreur 5xx : on ne sait pas.
    const refused = e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 409;
    await step(n.order_id, refused ? 'requeue' : 'review', null, null, e.message);
    return { ok: true, ...out, [refused ? 'held' : 'review']: 1 };
  }
  const w = batch?.withdrawals?.[0];
  if (!batch?.id || !w?.id) { await step(n.order_id, 'review', null, null, 'Réponse NOWPayments incomplète'); return { ok: true, review: 1 }; }
  await step(n.order_id, 'sent', String(batch.id), String(w.id));
  try { await verify(n.order_id, String(batch.id), token); }
  catch (e) { console.warn('NOWPayments : validation 2FA à refaire :', e.message); }
  return { ok: true, ...out, sent: 1 };
}
