// Page de commande d'un service (plein écran) : montant, identifiant du compte, paiement avec le solde.
// Aucun appel fournisseur ici : l'achat passe par /api/purchase, désactivé côté serveur
// tant que FINANCIAL_OPS_ENABLED n'est pas à true sur le Worker.
// Monnaie : HTG (la clé JSON amount_usd garde son ancien nom mais contient des gourdes).
import { api, askForm, esc, htg, messageFor } from './live.js';

const PIN_RE = /^\d{4}$/;
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;
const PRESETS = [250, 500, 1000, 2500, 5000];

const TARGET = {
  games: { label: 'ID joueur', help: 'Vérifie soigneusement ton ID avant de confirmer.', placeholder: 'ID', mode: 'text' },
  finance: { label: 'Identifiant du compte à recharger', help: 'ID de compte, e-mail ou adresse selon le service.', placeholder: 'ID ou e-mail', mode: 'text' },
  gift: { label: 'E-mail de livraison', help: 'Le code sera disponible dans « Mes Gift Codes ».', placeholder: 'nom@exemple.com', mode: 'email' }
};

const CSS = `
.nbo{position:fixed;inset:0;z-index:900;overflow:auto;background:var(--nb-bg,#08090d);color:var(--nb-text,#f8f8fb);padding:16px 16px calc(40px + env(safe-area-inset-bottom));animation:nb-enter .2s ease both}
.nbo-in{max-width:560px;margin:0 auto;display:grid;gap:14px}
.nbo-back{justify-self:start;border:0;background:none;color:#9db5d6;font:inherit;font-size:14px;padding:8px 0;cursor:pointer}
.nbo h1{margin:0;font-size:clamp(24px,6vw,32px);font-weight:850;letter-spacing:-.8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.nbo-badge{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:4px 10px;border-radius:20px;background:#123a36;color:#63dfbd}
.nbo-sub{margin:0;color:var(--nb-muted,#aeb4c2);font-size:14px;line-height:1.5}
.nbo-price{font-size:30px;font-weight:800;letter-spacing:-1px;min-height:38px}
.nbo-packs{display:flex;flex-wrap:wrap;gap:8px}
.nbo-pack{padding:9px 16px;border-radius:12px;border:1px solid #304363;background:#15233a;color:inherit;font:inherit;font-weight:800;font-size:15px;cursor:pointer}
.nbo-pack.sel{border-color:#3986f6;background:#172a4b;color:#8fc0ff}
.nbo-card{background:linear-gradient(145deg,#141e31,#10141e);border:1px solid #2b3a55;border-radius:22px;padding:18px;display:grid;gap:14px}
.nbo-field{display:grid;gap:6px;font-size:13px;color:var(--nb-muted,#aeb4c2)}
.nbo-field input{padding:13px;border-radius:12px;border:1px solid #304363;background:#0d1320;color:#fff;font-size:16px}
.nbo-help{margin:0;font-size:12px;color:var(--nb-muted,#aeb4c2)}
.nbo-wallet{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid #3986f6;border-radius:16px;background:#0f1d36}
.nbo-wallet .info{flex:1;min-width:0}
.nbo-wallet strong{display:block;font-size:14px}
.nbo-wallet small{color:var(--nb-muted,#aeb4c2);font-size:12px}
.nbo-add{border:1px solid #304363;background:#15233a;color:inherit;border-radius:12px;padding:9px 12px;font:inherit;font-size:12px;font-weight:800;cursor:pointer}
.nbo-hint{padding:10px 12px;border-radius:12px;background:#3a1c27;color:#ff9db3;font-size:13px;font-weight:600}
.nbo-conf{display:flex;align-items:flex-start;gap:12px;padding:13px;border:1.5px solid #5a8fd6;border-radius:14px;background:#10213d;font-size:14px;font-weight:700;line-height:1.35;cursor:pointer}
.nbo-conf input{width:22px;height:22px;flex:none;margin:0;accent-color:#3986f6}
.nbo-conf.warn{border-color:#ff5a5f;background:#3a1c27}
.nbo-pay{border:0;border-radius:15px;padding:15px;background:linear-gradient(100deg,#3986f6,#19c6e6);color:#07101d;font:inherit;font-weight:850;font-size:15px;letter-spacing:.03em;text-transform:uppercase;cursor:pointer}
.nbo-pay:disabled{opacity:.45;cursor:not-allowed}
.nbo-msg{min-height:18px;font-size:13px;font-weight:600;color:#ff9db3}
.nbo-note{margin:0;font-size:12px;color:var(--nb-muted,#aeb4c2);line-height:1.5}
.nbo-done{text-align:center;display:grid;gap:12px;padding:8px 0}
.nbo-check{width:56px;height:56px;border-radius:50%;background:#39c99b;color:#06111f;font-size:28px;font-weight:900;display:grid;place-items:center;margin:0 auto}
.nbo-done h2{margin:0}
.nbo-recap{text-align:left;padding:12px 14px;border-radius:14px;background:#0d1320;border:1px solid #2b3a55;display:grid;gap:4px;font-size:14px}
.nbo-recap small{color:var(--nb-muted,#aeb4c2);font-size:12px}
.nbo-sec{border:1px solid #304363;background:#15233a;color:inherit;border-radius:15px;padding:13px;font:inherit;font-weight:800;cursor:pointer}
`;

function injectStyle() {
  if (document.getElementById('nbo-style')) return;
  const s = document.createElement('style');
  s.id = 'nbo-style';
  s.textContent = CSS;
  document.head.append(s);
}

// Crée le PIN si l'utilisateur n'en a pas encore. Retourne null si prêt, sinon un message d'erreur ('' = annulé).
async function ensurePin(auth) {
  const st = await api(auth, '/api/pin/status');
  if (!st.data?.ok) return messageFor(st.data?.status);
  if (st.data.configured) return null;
  const v = await askForm({
    title: 'Crée ton code PIN', text: 'Ce code à 4 chiffres protège tes opérations sur solde.', submit: 'Créer le PIN',
    fields: [
      { name: 'pin', label: 'PIN (4 chiffres)', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' },
      { name: 'pin2', label: 'Confirme le PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' }
    ],
    validate: x => !PIN_RE.test(x.pin) ? 'Le PIN doit contenir exactement 4 chiffres.' : x.pin !== x.pin2 ? 'Les deux PIN ne correspondent pas.' : ''
  });
  if (!v) return '';
  const r = await api(auth, '/api/pin/set', { method: 'POST', body: { pin: v.pin } });
  if (!r.data?.ok && r.data?.status !== 'pin_already_set') return messageFor(r.data?.status);
  return null;
}

// Demande le PIN et retourne { authorization } ou { error } ('' = annulé).
async function authorizePurchase(auth, text) {
  const pin = await askForm({
    title: 'Confirme avec ton PIN', text, submit: 'Confirmer',
    fields: [{ name: 'pin', label: 'PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'current-password' }],
    validate: x => (PIN_RE.test(x.pin) ? '' : 'Le PIN doit contenir 4 chiffres.')
  });
  if (!pin) return { error: '' };
  const ver = await api(auth, '/api/pin/verify', { method: 'POST', body: { pin: pin.pin, action: 'purchase' } });
  if (!ver.data?.ok) return { error: messageFor(ver.data?.status) };
  return { authorization: ver.data.authorization };
}

/**
 * Ouvre la page de commande.
 * @param {object} o
 * @param {object} o.auth client Neon Auth
 * @param {{code:string,name:string,category:string,subtitle?:string,auto?:boolean}} o.service
 * @param {() => (number|null)} o.getBalance solde actuel en HTG (null si inconnu)
 * @param {() => Promise<void>} o.onPaid appelé après un achat réussi (rafraîchit le compte)
 * @param {() => void} o.onAddFunds ouvre le portefeuille
 */
export function openOrder({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  const cfg = TARGET[service.category] || TARGET.finance;
  const root = document.createElement('div');
  root.className = 'nbo';
  document.body.append(root);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  let amount = '', conf = false, warn = false, busy = false, reqId = null, reqKey = '';
  const close = () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; root.remove(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);

  root.innerHTML = `<div class="nbo-in">
    <button class="nbo-back" type="button" id="nboBack">← Retour aux services</button>
    <h1>Recharger ${esc(service.name)}${service.auto ? '<span class="nbo-badge">Auto</span>' : ''}</h1>
    ${service.subtitle ? `<p class="nbo-sub">${esc(service.subtitle)}</p>` : ''}
    <div class="nbo-price" id="nboPrice">—</div>
    <div class="nbo-packs" id="nboPacks">${PRESETS.map(p => `<button type="button" class="nbo-pack" data-amt="${p}">${p} HTG</button>`).join('')}</div>
    <div class="nbo-card">
      <label class="nbo-field">Montant (HTG)<input id="nboAmount" inputmode="decimal" autocomplete="off" placeholder="1000"></label>
      <label class="nbo-field">${esc(cfg.label)}<input id="nboTarget" type="${cfg.mode}" maxlength="120" autocomplete="off" placeholder="${esc(cfg.placeholder)}"><p class="nbo-help">${esc(cfg.help)}</p></label>
      <div class="nbo-wallet"><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="nboBal">Solde : …</small></div><button type="button" class="nbo-add" id="nboAdd">+ Fonds</button></div>
      <div class="nbo-hint" id="nboHint" hidden role="status"></div>
      <label class="nbo-conf" id="nboConfBox"><input type="checkbox" id="nboConf"><span>Je confirme que ces informations sont correctes</span></label>
      <button type="button" class="nbo-pay" id="nboPay">Acheter maintenant</button>
      <div class="nbo-msg" id="nboMsg" role="alert"></div>
      <p class="nbo-note">Ton solde n’est débité qu’après confirmation avec ton PIN. Remboursement automatique si la commande échoue.</p>
    </div>
  </div>`;

  const $ = id => root.querySelector('#' + id);
  const msg = t => { $('nboMsg').textContent = t || ''; };
  const num = () => (AMOUNT_RE.test(amount) ? Number(amount) : NaN);

  function paint() {
    const n = num(), bal = getBalance();
    $('nboPrice').textContent = Number.isFinite(n) && n > 0 ? htg(n) : '—';
    root.querySelectorAll('[data-amt]').forEach(b => b.classList.toggle('sel', Number(b.dataset.amt) === n));
    $('nboBal').textContent = bal == null ? 'Solde : indisponible' : `Solde : ${htg(bal)}`;
    const hint = $('nboHint');
    if (bal != null && Number.isFinite(n) && n > bal) { hint.textContent = `Solde insuffisant : il te manque ${htg(n - bal)}. Ajoute des fonds pour continuer.`; hint.hidden = false; }
    else hint.hidden = true;
    $('nboConfBox').classList.toggle('warn', warn && !conf);
    $('nboPay').disabled = busy;
    $('nboPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
  }

  function showDone(order) {
    $('nboPay').closest('.nbo-card').innerHTML = `<div class="nbo-done"><div class="nbo-check">✓</div><h2>Commande enregistrée</h2><p class="nbo-sub">Ton paiement est confirmé. Retrouve le suivi dans « Mes commandes ».</p><div class="nbo-recap"><small>Service</small><b>${esc(service.name)}</b><small>Montant</small><b>${esc(htg(order.amount))}</b><small>${esc(cfg.label)}</small><b>${esc(order.target)}</b><small>Nouveau solde</small><b>${esc(htg(order.balance))}</b></div><button type="button" class="nbo-pay" id="nboClose">Terminer</button><button type="button" class="nbo-sec" id="nboAgain">Commander à nouveau</button></div>`;
    $('nboClose').onclick = close;
    $('nboAgain').onclick = () => { close(); openOrder({ auth, service, getBalance, onPaid, onAddFunds }); };
    root.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function pay() {
    if (busy) return;
    const target = $('nboTarget').value.trim(), n = num();
    if (!Number.isFinite(n) || n <= 0) return msg('Montant invalide (2 décimales maximum).');
    if (!target) return msg(`${cfg.label} requis.`);
    if (cfg.mode === 'email' && !/^\S+@\S+\.\S+$/.test(target)) return msg('Adresse e-mail invalide.');
    const bal = getBalance();
    if (bal != null && n > bal) return msg('Solde insuffisant. Ajoute des fonds dans ton portefeuille.');
    if (!conf) { warn = true; msg(''); paint(); try { navigator.vibrate?.(60); } catch { /* sans effet */ } $('nboConfBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const a = await authorizePurchase(auth, `${service.name} · ${htg(n)}`);
      if (a.error !== undefined) return msg(a.error);
      // Même requête rejouée = même request_id (idempotence côté serveur) ; nouvelle saisie = nouvel identifiant.
      const key = `${service.code}|${amount}|${target}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const buy = await api(auth, '/api/purchase', {
        method: 'POST',
        body: { request_id: reqId, service_code: service.code, amount_usd: amount, target: { account: target }, pin_authorization: a.authorization }
      });
      if (!buy.data?.ok) return msg(messageFor(buy.data?.status));
      reqId = null;
      showDone({ amount: n, target, balance: buy.data.balance_usd });
      try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
    } catch (error) {
      console.error('Commande Nova Boost :', error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      if ($('nboPay')) paint();
    }
  }

  $('nboBack').onclick = close;
  $('nboAdd').onclick = () => { close(); onAddFunds(); };
  $('nboPacks').onclick = e => { const b = e.target.closest('[data-amt]'); if (!b) return; amount = b.dataset.amt; $('nboAmount').value = amount; msg(''); paint(); };
  $('nboAmount').addEventListener('input', e => { amount = e.target.value.trim().replace(',', '.'); msg(''); paint(); });
  $('nboConf').addEventListener('change', e => { conf = e.target.checked; warn = false; paint(); });
  $('nboPay').onclick = pay;
  paint();
  $('nboAmount').focus({ preventScroll: true });
}
