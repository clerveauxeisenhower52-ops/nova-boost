// Live account data and financial flows for Nova Boost (staging).
// No provider call and no real payment: money-moving routes stay disabled server-side
// until FINANCIAL_OPS_ENABLED is set on the staging Worker.
// Monnaie : HTG. Les colonnes et clés JSON gardent leurs anciens noms (balance_usd, amount_usd) mais contiennent des gourdes.
const PIN_RE = /^\d{4}$/;
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;
const CODE_RE = /^(NB-)?[A-HJ-NP-Z2-9]{4}$/i;
const NET_RE = /^[a-z0-9_]{2,20}$/;
// Minimums côté interface (le serveur applique en plus les limites de chaque service).
export const MIN_DEPOSIT = 50, MIN_TRANSFER = 25, MIN_WITHDRAW = 100;

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const htg = v => (v == null || v === '' ? '—' : `${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} HTG`);
export const date = v => { try { return new Date(v).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };

const MESSAGES = {
  unauthenticated: 'Session expirée. Reconnecte-toi.',
  no_jwt: 'Jeton de session introuvable. Déconnecte-toi puis reconnecte-toi.',
  forbidden: 'Action non autorisée pour ce compte.',
  operations_disabled: 'Les opérations financières sont désactivées sur cet environnement de test.',
  backend_not_configured: 'Service temporairement indisponible.',
  auth_unavailable: 'Service d’authentification indisponible. Réessaie plus tard.',
  pin_required: 'Autorisation PIN absente ou expirée. Recommence.',
  locked: 'PIN bloqué temporairement après trop d’échecs. Réessaie plus tard.',
  invalid_pin: 'PIN incorrect ou invalide.',
  invalid_input: 'Informations invalides.',
  invalid_amount: 'Montant invalide.',
  invalid_code: 'Code portefeuille invalide.',
  invalid_destination: 'Destination ou réseau invalide.',
  amount_out_of_range: 'Montant hors des limites de ce service.',
  pin_not_set: 'Aucun PIN défini.',
  pin_already_set: 'Un PIN est déjà défini.',
  insufficient_funds: 'Solde insuffisant.',
  wallet_frozen: 'Portefeuille bloqué. Contacte l’assistance.',
  wallet_missing: 'Portefeuille introuvable.',
  not_found: 'Introuvable.',
  self: 'Tu ne peux pas t’envoyer de l’argent à toi-même.',
  too_many_attempts: 'Trop de tentatives. Réessaie dans quelques minutes.',
  too_many_pending: 'Trop de demandes en attente. Attends leur traitement.',
  service_unavailable: 'Ce service n’est pas disponible.',
  payload_too_large: 'Requête trop volumineuse.',
  server_error: 'Une erreur est survenue. Réessaie plus tard.'
};
export const messageFor = code => MESSAGES[code] || 'Opération impossible pour le moment.';

// ---- JWT from Neon Auth (data.session.token on getSession, or header Set-Auth-Jwt), cached until shortly before expiry ----
let jwtCache = { token: null, exp: 0 };
export function clearSession() { jwtCache = { token: null, exp: 0 }; }

const isJwt = t => typeof t === 'string' && t.split('.').length === 3;

function jwtExp(token) {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return Number(JSON.parse(atob(p + '='.repeat((4 - (p.length % 4)) % 4))).exp) || 0;
  } catch { return 0; }
}

async function getJwt(auth, force = false) {
  const now = Math.floor(Date.now() / 1000);
  if (!force && jwtCache.token && jwtCache.exp - 30 > now) return jwtCache.token;
  let token = null;
  try {
    const res = await auth.getSession({ fetchOptions: { onSuccess: ctx => { const h = ctx?.response?.headers?.get('set-auth-jwt'); if (isJwt(h)) token = h; } } });
    if (!token) {
      const d = res?.data;
      token = [d?.session?.token, d?.session?.jwt, d?.jwt, d?.session?.accessToken, d?.token].find(isJwt) || null;
    }
  } catch (error) { console.warn('getSession a échoué :', error); }
  if (!token && typeof auth.token === 'function') {
    try { const r = await auth.token(); token = [r?.data?.token, r?.data?.jwt].find(isJwt) || null; } catch { /* fallback unavailable */ }
  }
  if (!token) throw new Error('no_jwt');
  jwtCache = { token, exp: jwtExp(token) };
  return token;
}

export async function api(auth, path, { method = 'GET', body } = {}) {
  const send = async force => {
    const token = await getJwt(auth, force);
    const res = await fetch(path, {
      method,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    return { status: res.status, data };
  };
  try {
    let out = await send(false);
    if (out.status === 401) out = await send(true);
    return out;
  } catch (error) {
    if (error?.message === 'no_jwt') return { status: 401, data: { ok: false, status: 'no_jwt' } };
    throw error;
  }
}

const codeOf = r => [r.data?.status || 'server_error', r.data?.reason, r.status].filter(Boolean).join(':');

export async function loadAccount(auth) {
  const [w, tx, orders, gifts, pays, wds] = await Promise.all([
    api(auth, '/api/wallet'), api(auth, '/api/transactions'), api(auth, '/api/orders'),
    api(auth, '/api/gift-codes'), api(auth, '/api/payment-requests'), api(auth, '/api/withdrawals')
  ]);
  for (const r of [w, tx, orders]) if (r.status !== 200 || !r.data?.ok) throw new Error(codeOf(r));
  const items = r => (r.status === 200 && r.data?.ok && Array.isArray(r.data.items) ? r.data.items : []);
  return {
    profile: { created_at: w.data.member_since || null },
    wallet: { balance_usd: w.data.balance_usd, is_frozen: w.data.is_frozen, wallet_id: w.data.wallet_id, pin_configured: w.data.pin_configured, unread_notifications: Number(w.data.unread_notifications) || 0 },
    transactions: items(tx), orders: items(orders), gifts: items(gifts), payments: items(pays), withdrawals: items(wds)
  };
}

// ---- Small dialog (built with DOM APIs, no innerHTML) ----
export function askForm({ title, text, fields, submit = 'Valider', validate }) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px';
    const form = document.createElement('form');
    form.style.cssText = 'width:100%;max-width:380px;background:#0d1512;border:1px solid #1f3a2f;border-radius:16px;padding:20px;color:#fff;display:grid;gap:12px;font-family:inherit';
    const h = document.createElement('strong'); h.textContent = title; h.style.fontSize = '18px'; form.append(h);
    if (text) { const p = document.createElement('p'); p.textContent = text; p.style.cssText = 'margin:0;color:#9db5aa;font-size:14px'; form.append(p); }
    const inputs = {};
    for (const f of fields) {
      const label = document.createElement('label'); label.style.cssText = 'display:grid;gap:6px;font-size:13px;color:#9db5aa';
      label.append(f.label);
      const input = document.createElement('input');
      input.type = f.type || 'text'; input.name = f.name; input.required = !f.optional;
      if (f.inputMode) input.inputMode = f.inputMode;
      if (f.maxLength) input.maxLength = f.maxLength;
      if (f.autocomplete) input.autocomplete = f.autocomplete;
      if (f.placeholder) input.placeholder = f.placeholder;
      input.style.cssText = 'padding:12px;border-radius:10px;border:1px solid #1f3a2f;background:#09100d;color:#fff;font-size:16px';
      label.append(input); form.append(label); inputs[f.name] = input;
    }
    const err = document.createElement('div'); err.style.cssText = 'color:#ff8a8a;font-size:13px;min-height:16px'; form.append(err);
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:10px';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Annuler';
    cancel.style.cssText = 'flex:1;padding:12px;border-radius:10px;border:1px solid #1f3a2f;background:transparent;color:#fff;font-size:15px';
    const ok = document.createElement('button'); ok.type = 'submit'; ok.textContent = submit;
    ok.style.cssText = 'flex:1;padding:12px;border-radius:10px;border:0;background:#10b981;color:#04120c;font-weight:700;font-size:15px';
    row.append(cancel, ok); form.append(row); overlay.append(form); document.body.append(overlay);
    const close = value => { document.removeEventListener('keydown', onKey); overlay.remove(); resolve(value); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    cancel.addEventListener('click', () => close(null));
    form.addEventListener('submit', e => {
      e.preventDefault();
      const values = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value.trim()]));
      const problem = validate ? validate(values) : '';
      if (problem) { err.textContent = problem; return; }
      close(values);
    });
    Object.values(inputs)[0]?.focus();
  });
}

const fail = data => ({ ok: false, message: messageFor(data?.status) });
const cancelled = { ok: false, message: '' };

// Creates the PIN first if the user has none. Returns null when ready, or a failure/cancel result.
async function ensurePin(auth) {
  const st = await api(auth, '/api/pin/status');
  if (!st.data?.ok) return fail(st.data);
  if (st.data.configured) return null;
  const v = await askForm({
    title: 'Crée ton code PIN', text: 'Ce code à 4 chiffres protège tes opérations sur solde.', submit: 'Créer le PIN',
    fields: [
      { name: 'pin', label: 'PIN (4 chiffres)', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' },
      { name: 'pin2', label: 'Confirme le PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' }
    ],
    validate: x => !PIN_RE.test(x.pin) ? 'Le PIN doit contenir exactement 4 chiffres.' : x.pin !== x.pin2 ? 'Les deux PIN ne correspondent pas.' : ''
  });
  if (!v) return cancelled;
  const r = await api(auth, '/api/pin/set', { method: 'POST', body: { pin: v.pin } });
  if (!r.data?.ok && r.data?.status !== 'pin_already_set') return fail(r.data);
  return null;
}

// Asks for the PIN and returns { authorization } or a failure/cancel result.
async function authorize(auth, action, title, text) {
  const pin = await askForm({
    title, text, submit: 'Confirmer',
    fields: [{ name: 'pin', label: 'PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'current-password' }],
    validate: x => (PIN_RE.test(x.pin) ? '' : 'Le PIN doit contenir 4 chiffres.')
  });
  if (!pin) return cancelled;
  const ver = await api(auth, '/api/pin/verify', { method: 'POST', body: { pin: pin.pin, action } });
  if (!ver.data?.ok) return fail(ver.data);
  return { ok: true, authorization: ver.data.authorization };
}

// Purchase from wallet balance: PIN setup if needed -> amount -> PIN check -> purchase.
// (Remplacé dans l'interface par la page de commande src/order.js ; conservé comme repli.)
export async function runPurchase({ auth, service }) {
  const pre = await ensurePin(auth); if (pre) return pre;
  const order = await askForm({
    title: `Commander ${service.name}`, submit: 'Continuer',
    fields: [
      { name: 'amount', label: 'Montant (HTG)', inputMode: 'decimal', placeholder: '1000' },
      { name: 'target', label: 'Identifiant du compte à recharger (ID joueur, e-mail…)', maxLength: 120 }
    ],
    validate: x => !AMOUNT_RE.test(x.amount) ? 'Montant invalide (2 décimales maximum).' : Number(x.amount) <= 0 ? 'Le montant doit être supérieur à 0.' : !x.target ? 'Identifiant requis.' : ''
  });
  if (!order) return cancelled;
  const a = await authorize(auth, 'purchase', 'Confirme avec ton PIN', `${service.name} · ${htg(order.amount)}`);
  if (!a.ok) return a;
  const buy = await api(auth, '/api/purchase', {
    method: 'POST',
    body: { request_id: crypto.randomUUID(), service_code: service.code, amount_htg: order.amount, target: { account: order.target }, pin_authorization: a.authorization }
  });
  if (!buy.data?.ok) return fail(buy.data);
  return { ok: true, refresh: true, message: `Commande enregistrée. Nouveau solde : ${htg(buy.data.balance_usd)}.` };
}

// Internal transfer by wallet code (NB-XXXX): PIN setup -> code lookup -> amount -> PIN -> transfer.
export async function runTransfer({ auth }) {
  const pre = await ensurePin(auth); if (pre) return pre;
  const dest = await askForm({
    title: 'Transfert interne', text: 'Entre le code portefeuille du destinataire.', submit: 'Rechercher',
    fields: [{ name: 'code', label: 'Code portefeuille', placeholder: 'NB-AB12', maxLength: 7 }],
    validate: x => (CODE_RE.test(x.code) ? '' : 'Code invalide (ex. NB-AB12).')
  });
  if (!dest) return cancelled;
  const look = await api(auth, '/api/transfer/lookup', { method: 'POST', body: { code: dest.code } });
  if (!look.data?.ok) return fail(look.data);
  const amt = await askForm({
    title: 'Montant du transfert', text: `Destinataire : ${look.data.display}`, submit: 'Continuer',
    fields: [{ name: 'amount', label: 'Montant (HTG)', inputMode: 'decimal', placeholder: '500' }],
    validate: x => !AMOUNT_RE.test(x.amount) ? 'Montant invalide (2 décimales maximum).' : Number(x.amount) < MIN_TRANSFER ? `Minimum ${MIN_TRANSFER} HTG.` : ''
  });
  if (!amt) return cancelled;
  const a = await authorize(auth, 'transfer', 'Confirme avec ton PIN', `${htg(amt.amount)} vers ${look.data.display}`);
  if (!a.ok) return a;
  const r = await api(auth, '/api/transfer', {
    method: 'POST', body: { to_code: dest.code, amount: amt.amount, request_id: crypto.randomUUID(), pin_authorization: a.authorization }
  });
  if (!r.data?.ok) return fail(r.data);
  return { ok: true, refresh: true, message: `Transfert envoyé. Nouveau solde : ${htg(r.data.balance_usd)}.` };
}

// Withdrawal request: the amount is held immediately and paid out manually after admin review.
export async function runWithdraw({ auth }) {
  const pre = await ensurePin(auth); if (pre) return pre;
  const v = await askForm({
    title: 'Demander un retrait', text: 'Le montant est bloqué jusqu’au traitement de la demande.', submit: 'Continuer',
    fields: [
      { name: 'amount', label: 'Montant (HTG)', inputMode: 'decimal', placeholder: '1000' },
      { name: 'network', label: 'Réseau (ex. moncash, natcash, usdt_trc20)', maxLength: 20 },
      { name: 'destination', label: 'Numéro ou adresse de destination', maxLength: 120 }
    ],
    validate: x => !AMOUNT_RE.test(x.amount) ? 'Montant invalide (2 décimales maximum).' : Number(x.amount) < MIN_WITHDRAW ? `Minimum ${MIN_WITHDRAW} HTG.` : !NET_RE.test(x.network.toLowerCase()) ? 'Réseau invalide (lettres, chiffres, _).' : x.destination.length < 4 ? 'Destination trop courte.' : ''
  });
  if (!v) return cancelled;
  const a = await authorize(auth, 'withdraw', 'Confirme avec ton PIN', `Retrait de ${htg(v.amount)} (${v.network})`);
  if (!a.ok) return a;
  const r = await api(auth, '/api/withdraw', {
    method: 'POST', body: { request_id: crypto.randomUUID(), amount: v.amount, network: v.network.toLowerCase(), destination: v.destination, pin_authorization: a.authorization }
  });
  if (!r.data?.ok) return fail(r.data);
  return { ok: true, refresh: true, message: `Demande de retrait enregistrée. Nouveau solde : ${htg(r.data.balance_usd)}.` };
}

// Deposit request: the user declares a payment, an admin approves it and the wallet is credited.
export async function runDeposit({ auth }) {
  const v = await askForm({
    title: 'Ajouter des fonds', text: 'Fais ton paiement, puis déclare-le ici. Ton solde sera crédité après vérification.', submit: 'Envoyer la demande',
    fields: [
      { name: 'amount', label: 'Montant (HTG)', inputMode: 'decimal', placeholder: '1000' },
      { name: 'method', label: 'Méthode (moncash, natcash, usdt)', maxLength: 20 },
      { name: 'reference', label: 'Référence de la transaction (optionnel)', maxLength: 120, optional: true }
    ],
    validate: x => !AMOUNT_RE.test(x.amount) ? 'Montant invalide (2 décimales maximum).' : Number(x.amount) < MIN_DEPOSIT ? `Minimum ${MIN_DEPOSIT} HTG.` : !NET_RE.test(x.method.toLowerCase()) ? 'Méthode invalide.' : ''
  });
  if (!v) return cancelled;
  const r = await api(auth, '/api/payment-requests', {
    method: 'POST', body: { request_id: crypto.randomUUID(), amount: v.amount, method: v.method.toLowerCase(), reference: v.reference || null }
  });
  if (!r.data?.ok) return fail(r.data);
  return { ok: true, refresh: true, message: 'Demande de dépôt envoyée. Elle sera vérifiée avant le crédit.' };
}

// Notification list (read-only overlay), then marks everything as read.
export async function showNotifications(auth) {
  const r = await api(auth, '/api/notifications');
  if (!r.data?.ok) return fail(r.data);
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px';
  const box = document.createElement('div');
  box.style.cssText = 'width:100%;max-width:420px;max-height:80vh;overflow:auto;background:#0d1512;border:1px solid #1f3a2f;border-radius:16px;padding:20px;color:#fff;display:grid;gap:10px;font-family:inherit';
  const h = document.createElement('strong'); h.textContent = 'Notifications'; h.style.fontSize = '18px'; box.append(h);
  const items = r.data.items || [];
  if (!items.length) { const p = document.createElement('p'); p.textContent = 'Aucune notification.'; p.style.color = '#9db5aa'; box.append(p); }
  for (const n of items) {
    const row = document.createElement('div');
    row.style.cssText = `padding:10px 12px;border-radius:10px;border:1px solid #1f3a2f;background:${n.read_at ? 'transparent' : '#10201a'}`;
    const t = document.createElement('div'); t.textContent = n.title; t.style.fontWeight = '600';
    const b = document.createElement('div'); b.textContent = n.body || ''; b.style.cssText = 'color:#9db5aa;font-size:13px';
    const d = document.createElement('small'); d.textContent = date(n.created_at); d.style.color = '#6f8a7d';
    row.append(t, b, d); box.append(row);
  }
  const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Fermer';
  close.style.cssText = 'padding:12px;border-radius:10px;border:0;background:#10b981;color:#04120c;font-weight:700;font-size:15px';
  close.addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  box.append(close); overlay.append(box); document.body.append(overlay);
  if (items.some(n => !n.read_at)) await api(auth, '/api/notifications/read', { method: 'POST', body: {} });
  return { ok: true, refresh: true, message: '' };
}
