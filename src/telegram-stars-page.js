// Page de commande Telegram Stars : pseudo (avec « Compte trouvé »), quantité, PIN puis achat.
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, openPage, BAL_EVENT, CLOSE_EVENT } from './order.js';
import { askPad, closePinScreen } from './pin-pad.js';

const PRICE = 3.3, MIN = 50, MAX = 100000; // affichage seulement : la base recalcule le prix
const QUICK = [50, 100, 250, 500, 1000, 2500];
const USER_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const clean = v => v.trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '');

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
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let busy = false, reqId = null, reqKey = '', timer = 0, checked = '';
  root.innerHTML = `<div class="nbo-in"><button class="nbo-back" type="button" id="sBack">← Retour aux services</button><h1>${esc(service.name)}</h1>
    <div class="nbo-card">
    <label class="nbo-field"><span>Pseudo Telegram</span><input id="sUser" maxlength="45" placeholder="@pseudo" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <p class="nbo-help" id="sFound" aria-live="polite"></p>
    <label class="nbo-field"><span>Nombre de Stars (${MIN} à 100 000)</span><input id="sQty" inputmode="numeric" maxlength="7" autocomplete="off"></label>
    <div class="nbo-packs grid">${QUICK.map(q => `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack" data-qty="${q}"><span>★ ${q}</span></button></div>`).join('')}</div>
    <div class="nbo-price" id="sPrice">—</div>
    <div class="nbo-wallet"><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="sBal">Solde : …</small></div><button type="button" class="nbo-add" id="sAdd">+ Fonds</button></div>
    <button type="button" class="nbo-pay" id="sPay" disabled>Acheter maintenant</button><div class="nbo-msg" id="sMsg" role="alert"></div>
    <p class="nbo-note">Vérifie bien le pseudo : des Stars envoyées ne peuvent pas être reprises.</p></div></div>`;
  const $ = id => root.querySelector('#' + id);
  const msg = t => { if ($('sMsg')) $('sMsg').textContent = t || ''; };
  const qty = () => { const n = Number($('sQty').value.replace(/\s/g, '')); return Number.isInteger(n) && n >= MIN && n <= MAX ? n : 0; };
  const total = n => Math.round(n * PRICE * 100) / 100;
  const paint = () => {
    if (!$('sPay')) return;
    const n = qty(), b = getBalance();
    $('sPrice').textContent = n ? htg(total(n)) : '—';
    $('sBal').textContent = b == null ? 'Solde : …' : `Solde : ${htg(b)}`;
    root.querySelectorAll('[data-qty]').forEach(el => el.classList.toggle('sel', Number(el.dataset.qty) === n));
    $('sPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
    $('sPay').disabled = busy || !n || !USER_RE.test(clean($('sUser').value));
  };
  // Vérification du pseudo, une fois la saisie terminée. Informative : elle ne bloque pas l'achat.
  const lookup = () => {
    clearTimeout(timer);
    const name = clean($('sUser').value);
    if (name === checked) return;
    checked = '';
    $('sFound').textContent = '';
    if (!USER_RE.test(name)) return;
    timer = setTimeout(async () => {
      try {
        const r = await api(auth, '/api/stars/check?username=' + encodeURIComponent(name));
        if (!$('sFound') || clean($('sUser').value) !== name) return;
        const a = r.data?.account;
        checked = name;
        $('sFound').textContent = a?.status === 'found' ? `Compte trouvé : ${a.name}` : a?.status === 'not_found' ? 'Aucun compte trouvé avec ce pseudo. Vérifie-le.' : '';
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
    if (el) { $('sQty').value = el.dataset.qty; msg(''); paint(); }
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
      root.querySelector('.nbo-card').innerHTML = `<h2>Commande confirmée</h2><p>${n} Stars pour @${esc(username)}. Suis la commande dans « Commandes ».</p>`;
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
