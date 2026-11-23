import { neon } from '@neondatabase/serverless';

// Notifications push pour les clients (Web Push standard, comme sur Cash Boost), envoyées par le cron chaque minute :
// dépôt crédité, commande livrée, remboursement, transfert reçu, Gift Code disponible…
// Secrets du Worker (créés dans le navigateur de l'admin avec /vapid.html, jamais vus par personne d'autre) :
//   VAPID_PUBLIC_KEY  : clé publique (aussi envoyée aux navigateurs pour l'abonnement)
//   VAPID_PRIVATE_KEY : clé privée (signe chaque envoi)
// Facultatif : VAPID_SUBJECT (« mailto:… » ou « https://… »), contact donné aux services push.
// Sans les deux clés, rien n'est envoyé. Le contenu est chiffré pour chaque téléphone (RFC 8291) :
// Google, Apple ou Mozilla ne voient que l'enveloppe.

const enc = new TextEncoder();
const KEY_RE = /^[A-Za-z0-9_-]+$/;
// Services push des navigateurs. Tout autre adresse est refusée (le Worker n'envoie rien ailleurs).
const PUSH_HOST_RE = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/i;

export const b64u = bytes => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64u = value => {
  const s = String(value).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0));
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

export function pushEndpointOk(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOST_RE.test(u.hostname);
  } catch { return false; }
}

// Chiffrement « aes128gcm » (RFC 8291 + RFC 8188) du texte pour un abonnement (clés p256dh et auth du navigateur).
export async function encryptPayload(p256dh, authSecret, text) {
  const uaPublic = unb64u(p256dh);
  const auth = unb64u(authSecret);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || auth.length < 16) throw new Error('bad_subscription_keys');
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

// Clé de signature VAPID (ES256) à partir des deux secrets. Renvoie null si les clés sont absentes ou invalides.
export async function vapidKey(publicKey, privateKey) {
  const pub = String(publicKey || '').trim(), priv = String(privateKey || '').trim();
  if (!KEY_RE.test(pub) || !KEY_RE.test(priv)) return null;
  try {
    const p = unb64u(pub);
    if (p.length !== 65 || p[0] !== 4 || unb64u(priv).length !== 32) return null;
    const jwk = { kty: 'EC', crv: 'P-256', x: b64u(p.slice(1, 33)), y: b64u(p.slice(33, 65)), d: priv, ext: true };
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { key, pub };
  } catch { return null; }
}

export async function vapidHeader(vapid, endpoint, subject) {
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${vapid.pub}`;
}

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// Corps du message affiché : « 380.00 HTG » → « 380,00 HTG ».
const prettyBody = body => clip(body, 300).replace(/(\d+)\.(\d{2}) HTG/g, (_, a, b) => `${Number(a).toLocaleString('fr-FR')},${b} HTG`);

export async function sendPush(sub, message, vapid, subject, fetchImpl = fetch) {
  if (!pushEndpointOk(sub.endpoint)) return { ok: false, gone: true, status: 'bad_endpoint' };
  const body = await encryptPayload(sub.p256dh, sub.auth, JSON.stringify(message));
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(vapid, sub.endpoint, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal'
    },
    body,
    signal: AbortSignal.timeout(10000)
  });
  return res.ok ? { ok: true } : { ok: false, gone: res.status === 404 || res.status === 410, status: res.status };
}

// Balayage appelé par le cron chaque minute.
export async function sweepPush(env, fetchImpl = fetch, sqlImpl = null) {
  const vapid = await vapidKey(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  if (!vapid) {
    if (env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) console.warn('Notifications push : VAPID_PUBLIC_KEY ou VAPID_PRIVATE_KEY invalide');
    return { skipped: 'no_vapid' };
  }
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = sqlImpl || (databaseUrl ? neon(databaseUrl) : null);
  if (!sql) return { skipped: 'not_configured' };
  const subject = /^(mailto:|https:\/\/)/.test(String(env.VAPID_SUBJECT || '')) ? env.VAPID_SUBJECT : 'https://nova-boost.workers.dev';
  const rows = await sql`SELECT public.nova_push_claim(15) AS r`;
  const items = Array.isArray(rows[0]?.r) ? rows[0].r : [];
  let sent = 0, failed = 0, gone = 0;
  for (const n of items) {
    const message = { title: clip(n.title, 80) || 'Nova Boost', body: prettyBody(n.body), tag: n.id, url: '/' };
    for (const sub of Array.isArray(n.subs) ? n.subs : []) {
      let r;
      try { r = await sendPush(sub, message, vapid, subject, fetchImpl); }
      catch (e) { r = { ok: false, status: clip(e?.message || e, 60) }; }
      if (r.ok) { sent++; continue; }
      failed++;
      if (r.gone) {
        gone++;
        try { await sql`SELECT public.nova_push_subscription_gone(${sub.endpoint}::text) AS r`; } catch { /* nouvel essai au prochain échec */ }
      } else console.warn('Notification push refusée :', r.status);
    }
  }
  return items.length ? { ok: true, notifications: items.length, sent, failed, gone } : { skipped: 'nothing' };
}
