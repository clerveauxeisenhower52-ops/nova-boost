// Live account data and financial flows for Nova Boost (staging).
// No provider call and no real payment: money-moving routes stay disabled server-side
// until FINANCIAL_OPS_ENABLED is set on the staging Worker.
const PIN_RE = /^\d{4}$/;
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const usd = v => (v == null || v === '' ? '—' : `${Number(v).toFixed(2)} USD`);
export const date = v => { try { return new Date(v).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };

const MESSAGES = {
  unauthenticated: 'Session expirée. Reconnecte-toi.',
  forbidden: 'Action non autorisée pour ce compte.',
  operations_disabled: 'Les opérations financières sont désactivées sur cet environnement de test.',
  backend_not_configured: 'Backend staging non configuré.',
  auth_unavailable: 'Service d’authentification indisponible. Réessaie plus tard.',
  pin_required: 'Autorisation PIN absente ou expirée. Recommence.',
  locked: 'PIN bloqué temporairement après trop d’échecs. Réessaie plus tard.',
  invalid_pin: 'PIN incorrect ou invalide.',
  invalid_input: 'Informations invalides.',
  invalid_amount: 'Montant invalide.',
  amount_out_of_range: 'Montant hors des limites de ce service.',
  pin_not_set: 'Aucun PIN défini.',
  pin_already_set: 'Un PIN est déjà défini.',
  insufficient_funds: 'Solde insuffisant.',
  wallet_frozen: 'Portefeuille bloqué. Contacte l’assistance.',
  wallet_missing: 'Portefeuille introuvable.',
  service_unavailable: 'Ce service n’est pas disponible.',
  payload_too_large: 'Requête trop volumineuse.',
  server_error: 'Une erreur est survenue. Réessaie plus tard.'
};
export const messageFor = code => MESSAGES[code] || 'Opération impossible pour le moment.';

// ---- JWT from Neon Auth (header Set-Auth-Jwt on get-session), cached until shortly before expiry ----
let jwtCache = { token: null, exp: 0 };
export function clearSession() { jwtCache = { token: null, exp: 0 }; }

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
  const res = await auth.getSession({ fetchOptions: { onSuccess: ctx => { token = ctx?.response?.headers?.get('set-auth-jwt') || null; } } });
  if (!token) {
    const d = res?.data;
    token = [d?.session?.jwt, d?.jwt, d?.session?.accessToken].find(t => typeof t === 'string' && t.split('.').length === 3) || null;
  }
  if (!token) throw new Error('unauthenticated');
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
    if (error?.message === 'unauthenticated') return { status: 401, data: { ok: false, status: 'unauthenticated' } };
    throw error;
  }
}

export async function loadAccount(auth) {
  const [me, tx, orders] = await Promise.all([api(auth, '/api/me'), api(auth, '/api/transactions'), api(auth, '/api/orders')]);
  for (const r of [me, tx, orders]) if (r.status !== 200) throw new Error(r.data?.status || 'server_error');
  return { profile: me.data.profile || null, wallet: me.data.wallet || null, transactions: tx.data.transactions || [], orders: orders.data.orders || [] };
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
      input.type = f.type || 'text'; input.name = f.name; input.required = true;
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

// Purchase from wallet balance: PIN setup if needed -> amount -> PIN check -> purchase.
// A new request_id per attempt makes retries of the SAME attempt idempotent server-side.
export async function runPurchase({ auth, service }) {
  const st = await api(auth, '/api/pin/status');
  if (!st.data?.ok) return fail(st.data);
  if (!st.data.configured) {
    const v = await askForm({
      title: 'Crée ton code PIN', text: 'Ce code à 4 chiffres protège tes achats sur solde.', submit: 'Créer le PIN',
      fields: [
        { name: 'pin', label: 'PIN (4 chiffres)', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' },
        { name: 'pin2', label: 'Confirme le PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' }
      ],
      validate: x => !PIN_RE.test(x.pin) ? 'Le PIN doit contenir exactement 4 chiffres.' : x.pin !== x.pin2 ? 'Les deux PIN ne correspondent pas.' : ''
    });
    if (!v) return { ok: false, message: '' };
    const r = await api(auth, '/api/pin/set', { method: 'POST', body: { pin: v.pin } });
    if (!r.data?.ok && r.data?.status !== 'pin_already_set') return fail(r.data);
  }
  const order = await askForm({
    title: `Commander ${service.name}`, submit: 'Continuer',
    fields: [
      { name: 'amount', label: 'Montant (USD)', inputMode: 'decimal', placeholder: '10.00' },
      { name: 'target', label: 'Identifiant du compte à recharger (ID joueur, e-mail…)', maxLength: 120 }
    ],
    validate: x => !AMOUNT_RE.test(x.amount) ? 'Montant invalide (2 décimales maximum).' : Number(x.amount) <= 0 ? 'Le montant doit être supérieur à 0.' : !x.target ? 'Identifiant requis.' : ''
  });
  if (!order) return { ok: false, message: '' };
  const pin = await askForm({
    title: 'Confirme avec ton PIN', text: `${service.name} · ${Number(order.amount).toFixed(2)} USD`, submit: 'Payer',
    fields: [{ name: 'pin', label: 'PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'current-password' }],
    validate: x => (PIN_RE.test(x.pin) ? '' : 'Le PIN doit contenir 4 chiffres.')
  });
  if (!pin) return { ok: false, message: '' };
  const ver = await api(auth, '/api/pin/verify', { method: 'POST', body: { pin: pin.pin, action: 'purchase' } });
  if (!ver.data?.ok) return fail(ver.data);
  const buy = await api(auth, '/api/purchase', {
    method: 'POST',
    body: { request_id: crypto.randomUUID(), service_code: service.code, amount_usd: order.amount, target: { account: order.target }, pin_authorization: ver.data.authorization }
  });
  if (!buy.data?.ok) return fail(buy.data);
  return { ok: true, refresh: true, message: `Commande enregistrée. Nouveau solde : ${usd(buy.data.balance_usd)}.` };
}
