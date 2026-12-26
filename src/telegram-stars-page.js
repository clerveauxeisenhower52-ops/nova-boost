// Page de commande Telegram Stars : pseudo (avec « Compte trouvé »), forfait ou quantité libre, PIN puis achat.
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, openPage, BAL_EVENT, CLOSE_EVENT } from './order.js';
import { askPad, closePinScreen } from './pin-pad.js';

const PRICE = 3.3, MIN = 50, MAX = 100000; // affichage seulement : la base recalcule le prix
const QUICK = [50, 100, 250, 500, 1000, 2500];
const USER_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const clean = v => v.trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '');
const count = n => n.toLocaleString('fr-FR');

const CSS = `
.nbo .nbs-in{display:flex;flex-direction:column;gap:12px;min-height:calc(100vh - 56px);min-height:calc(100dvh - 56px - env(safe-area-inset-bottom))}
.nbs-form{display:grid;gap:12px}
.nbs-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.nbs-tile{min-height:64px;border:2px solid #222b42;border-radius:16px;background:#0f1524;color:inherit;font:inherit;font-size:20px;font-weight:800;cursor:pointer}
.nbs-tile i{font-style:normal;color:#ffc93c;margin-right:6px}
.nbs-tile.sel{border-color:#4b9bff;background:#142446}
.nbs-tile:focus-visible{outline:2px solid #8fc0ff;outline-offset:2px}
.nbo .nbs-form .nbo-price{font-size:36px}
.nbs-foot{margin-top:auto;display:grid;gap:10px}
.nbs-bal{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:14px;color:var(--nb-muted,#aeb4c2)}
.nbo .nbs-foot .nbo-pay{background:#1f6feb;color:#fff;text-transform:none;font-size:17px;padding:16px}
`;

function injectStarsStyle() {
  if (document.getElementById('nbs-style')) return;
  const s = document.createElement('style');
  s.id = 'nbs-style';
  s.textContent = CSS;
  document.head.append(s);
}

// Renvoie l'autorisation d'achat donnée par le serveur, ou null si le client annule.
async function askPin(auth) {
  let authorization = null;
  const r = await askPad({
    title: 'Confirme avec ton PIN',
    sub: 'Entre ton code PIN pour payer.',
    links: [['cancel', 'Annuler']],
    check: async pin => {
      const v = await api(auth, '/api/pin/verify', { method: 'POST', body: { pin, action: 'purchase' } });
      if (v.data?.ok) { authorization = v.data.authorization; return null; }
      if (v.data?.status === 'invalid_pin') return 'Code incorrect.';
      if (v.data?.status === 'locked') return 'Trop d’essais. Réessaie dans 15 minutes.';
      return messageFor(v.data?.status);
    }
  });
  closePinScreen();
  return r.pin ? authorization : null;
}

export function openStars({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  injectStarsStyle();
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let busy = false, reqId = null, reqKey = '', timer = 0, checked = '', picked = QUICK[0];
  root.innerHTML = `<div class="nbo-in nbs-in"><button class="nbo-back" type="button" id="sBack">← Retour aux services</button><h1>${esc(service.name)}</h1>
    <div class="nbs-form" id="sForm">
    <label class="nbo-field"><span>Pseudo Telegram</span><input id="sUser" maxlength="45" placeholder="@pseudo" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <p class="nbo-help" id="sFound" aria-live="polite"></p>
    <div class="nbs-grid">${QUICK.map(q => `<button type="button" class="nbs-tile" data-qty="${q}" aria-label="${count(q)} Stars"><i aria-hidden="true">★</i>${count(q)}</button>`).join('')}</div>
    <label class="nbo-field"><span>Autre quantité (${MIN} à ${count(MAX)})</span><input id="sQty" inputmode="numeric" maxlength="7" autocomplete="off" placeholder="Ex. 750"></label>
    <div class="nbo-price" id="sPrice" aria-live="polite">—</div>
    <p class="nbo-note">Vérifie bien le pseudo : des Stars envoyées ne peuvent pas être reprises.</p>
    </div>
    <div class="nbs-foot" id="sFoot"><div class="nbs-bal"><span id="sBal">Solde : …</span><button type="button" class="nbo-add" id="sAdd">+ Fonds</button></div>
    <button type="button" class="nbo-pay" id="sPay" disabled>Acheter maintenant</button><div class="nbo-msg" id="sMsg" role="alert"></div></div></div>`;
  const $ = id => root.querySelector('#' + id);
  const msg = t => { if ($('sMsg')) $('sMsg').textContent = t || ''; };
  // La quantité libre, si elle est remplie, remplace le forfait choisi.
  const qty = () => {
    const typed = $('sQty').value.replace(/\s/g, '');
    const n = typed ? Number(typed) : picked;
    return Number.isInteger(n) && n >= MIN && n <= MAX ? n : 0;
  };
  const total = n => Math.round(n * PRICE * 100) / 100;
  const found = (text, cls = '') => { $('sFound').className = 'nbo-help' + (cls ? ' ' + cls : ''); $('sFound').textContent = text; };
  const paint = () => {
    if (!$('sPay') || !$('sQty')) return;
    const n = qty(), b = getBalance();
    $('sPrice').textContent = n ? htg(total(n)) : '—';
    $('sBal').textContent = b == null ? 'Solde : …' : `Solde : ${htg(b)}`;
    root.querySelectorAll('[data-qty]').forEach(el => {
      const on = Number(el.dataset.qty) === n;
      el.classList.toggle('sel', on);
      el.setAttribute('aria-pressed', on);
    });
    $('sPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
    $('sPay').disabled = busy || !n || !USER_RE.test(clean($('sUser').value));
  };
  // Vérification du pseudo, une fois la saisie terminée. Informative : elle ne bloque pas l'achat.
  const lookup = () => {
    clearTimeout(timer);
    const name = clean($('sUser').value);
    if (name === checked) return;
    checked = '';
    found('');
    if (!USER_RE.test(name)) return;
    timer = setTimeout(async () => {
      try {
        const r = await api(auth, '/api/stars/check?username=' + encodeURIComponent(name));
        if (!$('sFound') || clean($('sUser').value) !== name) return;
        const a = r.data?.account;
        checked = name;
        if (a?.status === 'found') found(`✓ Compte trouvé : ${a.name}`, 'ok');
        else if (a?.status === 'not_found') found('Aucun compte trouvé avec ce pseudo. Vérifie-le.', 'ko');
      } catch (error) { console.warn('Vérification Telegram :', error?.message || error); }
    }, 600);
  };
  const close = () => { clearTimeout(timer); window.removeEventListener(BAL_EVENT, paint); window.removeEventListener(CLOSE_EVENT, close); leave(); };
  window.addEventListener(BAL_EVENT, paint);
  window.addEventListener(CLOSE_EVENT, close);
  $('sUser').addEventListener('input', () => { msg(''); lookup(); paint(); });
  $('sQty').addEventListener('input', () => { msg(''); paint(); });
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-qty]');
    if (el) { picked = Number(el.dataset.qty); $('sQty').value = ''; msg(''); paint(); }
  });
  $('sBack').onclick = close;
  $('sAdd').onclick = () => { close(); onAddFunds(); };
  $('sPay').onclick = async () => {
    const n = qty(), username = clean($('sUser').value);
    if (busy || !n || !USER_RE.test(username)) return;
    const b = getBalance();
    if (b != null && total(n) > b) return msg('Solde insuffisant. Ajoute des fonds.');
    busy = true; msg(''); paint();
    try {
      // Même demande renvoyée après une coupure = même identifiant, pour ne pas débiter deux fois.
      if (!reqId || reqKey !== `${username}|${n}`) { reqId = crypto.randomUUID(); reqKey = `${username}|${n}`; }
      const authorization = await askPin(auth);
      if (!authorization) return;
      const buy = await api(auth, '/api/stars/order', { method: 'POST', body: { request_id: reqId, username, quantity: n, pin_authorization: authorization } });
      if (!buy.data?.ok) return msg(messageFor(buy.data?.status));
      reqId = null;
      $('sForm').innerHTML = `<div class="nbo-card"><h2>Commande confirmée</h2><p>${count(n)} Stars pour @${esc(username)}. Suis la commande dans « Commandes ».</p></div>`;
      $('sFoot').remove();
      await onPaid();
    } catch (error) {
      console.error('Commande Telegram Stars :', error?.message || error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      paint();
    }
  };
  paint();
}
