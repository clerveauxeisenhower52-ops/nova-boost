// Page de commande Call of Duty Mobile : pack de CP + connexion au compte du joueur. Livraison manuelle par l'équipe.
// Les packs sont disposés comme sur Free Fire (order.js) : fourchette de prix, boutons, « EFFACER », prix du pack choisi.
// Le mot de passe n'est gardé nulle part côté navigateur ; le serveur le chiffre (src/codm-api.js).
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, openPage, BAL_EVENT, CLOSE_EVENT } from './order.js';
import { CP_COIN } from './cp-coin.js';

// La première entrée est vide : le client doit choisir lui-même son type de compte.
const TYPES = [['', '-- Choisir --'], ['callofduty', 'Compte COD'], ['google', 'Google'], ['facebook', 'Facebook']];
// « 80 CP » s'affiche avec la pièce à la place de « CP » (comme le diamant de Free Fire) ; les autres libellés restent tels quels.
const cpLabel = l => {
  const m = /^\s*(\d+)\s*CP\s*$/i.exec(String(l ?? ''));
  return m ? `<img src="${CP_COIN}" alt="" width="27" height="18" style="vertical-align:-3px;margin-right:5px;pointer-events:none">${esc(m[1])}` : esc(l);
};
const WALLET_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16.5" cy="14" r="1.2"/></svg>';
// Indicatifs proposés pour WhatsApp (Haïti par défaut) : drapeau, indicatif, pays, exemple de numéro.
const DIALS = [['🇭🇹', '+509', 'Haïti', '3712 3456'], ['🇩🇴', '+1', 'Rép. dominicaine', '809 555 1234'], ['🇺🇸', '+1', 'États-Unis', '212 555 1234'], ['🇨🇦', '+1', 'Canada', '416 555 1234'], ['🇫🇷', '+33', 'France', '6 12 34 56 78'], ['🇨🇱', '+56', 'Chili', '9 1234 5678'], ['🇧🇷', '+55', 'Brésil', '11 91234 5678'], ['🇲🇽', '+52', 'Mexique', '55 1234 5678']];
const PHONE_CSS = '.nbo .cphone{display:flex;align-items:stretch;border:1px solid #304363;border-radius:12px;background:#0d1320}.nbo .cphone:focus-within{border-color:#3986f6}.nbo .cdial{position:relative;display:flex;align-items:center;gap:8px;padding:0 12px;border-right:1px solid #304363;color:#fff;font-size:16px;font-weight:800;white-space:nowrap}.nbo .cdial i{width:7px;height:7px;margin-top:-4px;border:solid #aeb4c2;border-width:0 2px 2px 0;transform:rotate(45deg)}.nbo .cdial select{position:absolute;inset:0;width:100%;opacity:0;cursor:pointer}.nbo .cphone input{flex:1;min-width:0;border:0;background:none;outline:none}';
// Menu « Type de compte » : le menu natif du téléphone ne se referme pas toujours au deuxième appui.
const MENU_CSS = '.nbo .csel{position:relative}.nbo .csel-btn{display:flex;align-items:center;justify-content:space-between;width:100%;padding:13px;border:1px solid #304363;border-radius:12px;background:#0d1320;color:#fff;font:inherit;font-size:16px;text-align:left;cursor:pointer}.nbo .csel-btn::after{content:"";width:7px;height:7px;margin:0 4px;border:solid #aeb4c2;border-width:0 2px 2px 0;transform:rotate(45deg)}.nbo .csel-btn[aria-expanded="true"]{border-color:#3986f6}.nbo .csel-btn[aria-expanded="true"]::after{transform:rotate(225deg)}.nbo .csel-list{position:absolute;z-index:5;top:calc(100% + 4px);left:0;right:0;overflow:hidden;border:1px solid #304363;border-radius:12px;background:#252527}.nbo .csel-list[hidden]{display:none}.nbo .csel-list button{display:block;width:100%;padding:14px;border:0;border-bottom:1px solid #555;background:none;color:#fff;font:inherit;font-size:16px;text-align:left;cursor:pointer}.nbo .csel-list button:last-child{border-bottom:0}.nbo .csel-list button[aria-selected="true"]{background:#16294a}';

// Déroule ou replie le prix du pack (même animation que order.js).
function slidePrice(el, show) {
  const want = show ? 'open' : 'closed';
  if (el.dataset.slide === want) return;
  const first = !el.dataset.slide;
  el.dataset.slide = want;
  const from = el.getBoundingClientRect().height;
  el.getAnimations?.().forEach(a => a.cancel());
  el.classList.toggle('empty', !show);
  el.style.height = show ? 'auto' : '0px';
  const to = show ? el.getBoundingClientRect().height : 0;
  if (first || from === to || !el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: 200, easing: 'cubic-bezier(.02,.01,.47,1)' });
}

export function openCodm({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let packs = null, packCode = '', busy = false, reqId = null, reqKey = '';
  root.innerHTML = `<style>${MENU_CSS}${PHONE_CSS}</style><div class="nbo-in"><button class="nbo-back" type="button" id="cBack">← Retour aux services</button><h1>${esc(service.name)}</h1>
    <div class="nbo-range" id="cRange">&nbsp;</div>
    <div class="nbo-packs" id="cPacks"><span class="nbo-loading">Chargement des packs…</span></div>
    <div class="nbo-selection-block"><div class="nbo-clear-wrap empty" id="cClearWrap"><div class="nbo-clear-inner"><button type="button" class="nbo-clear" id="cClear" aria-label="Effacer le pack sélectionné">EFFACER</button></div></div><hr class="nbo-sep"><div class="nbo-selected-price empty" id="cSelected"><div class="nbo-price-inner"><div class="nbo-price" id="cPrice">—</div></div></div></div>
    <div class="nbo-card">
    <div class="nbo-field"><span>Type de compte</span><div class="csel"><button type="button" class="csel-btn" id="cTypeBtn" aria-haspopup="listbox" aria-expanded="false">${TYPES[0][1]}</button><div class="csel-list" id="cTypeList" role="listbox" aria-label="Type de compte" hidden>${TYPES.map(([v, l], i) => `<button type="button" role="option" data-type="${v}" aria-selected="${i === 0}">${l}</button>`).join('')}</div></div><input type="hidden" id="cType" value="${TYPES[0][0]}"></div>
    <label class="nbo-field"><span>E-mail ou identifiant du compte</span><input id="cLogin" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <label class="nbo-field"><span>Mot de passe du compte</span><input id="cPass" type="password" maxlength="128" autocomplete="new-password"></label>
    <div class="nbo-field"><span>Numéro WhatsApp</span><div class="cphone"><div class="cdial"><span id="cDialShow">🇭🇹 +509</span><i aria-hidden="true"></i><select id="cDial" aria-label="Indicatif du pays">${DIALS.map(([f, d, n], i) => `<option value="${i}">${f} ${n} (${d})</option>`).join('')}</select></div><input id="cPhone" type="tel" inputmode="tel" maxlength="20" placeholder="${DIALS[0][3]}" aria-label="Numéro WhatsApp"></div><p class="nbo-help">Pour te demander le code de vérification si le jeu en envoie un.</p></div>
    <p class="nbo-help">Ton mot de passe est chiffré, lu seulement par l’équipe pour livrer, puis effacé. Il reste un risque : le partage de compte est à tes risques, et un mot de passe Google ouvre aussi ta boîte Gmail.</p>
    <label class="nbo-conf"><input type="checkbox" id="cOk"> <span>J’accepte de confier l’accès à mon compte pour cette recharge.</span></label>
    <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">${WALLET_ICON}</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="cBal">Solde : …</small></div><button type="button" class="nbo-add" id="cAdd">+ Fonds</button></div>
    <button type="button" class="nbo-pay" id="cPay" disabled>Acheter maintenant</button><div class="nbo-msg" id="cMsg" role="alert"></div>
    <p class="nbo-note">Livraison manuelle. Ton solde est débité dès l’achat ; il est remboursé si la recharge est impossible.</p></div></div>`;
  const $ = id => root.querySelector('#' + id);
  const msg = t => { if ($('cMsg')) $('cMsg').textContent = t || ''; };
  const pack = () => (packs || []).find(p => p.code === packCode);
  const dial = () => DIALS[Number($('cDial').value)] || DIALS[0];
  // Ouvre ou ferme le menu « Type de compte ».
  const menu = open => {
    if (!$('cTypeList')) return;
    $('cTypeList').hidden = !open;
    $('cTypeBtn').setAttribute('aria-expanded', String(open));
  };
  // Un appui sur le bouton ouvre puis referme ; un appui ailleurs referme aussi.
  root.addEventListener('click', e => {
    if (e.target.closest('#cTypeBtn')) return menu($('cTypeList').hidden);
    const option = e.target.closest('[data-type]');
    if (option) {
      $('cType').value = option.dataset.type;
      $('cTypeBtn').textContent = option.textContent;
      root.querySelectorAll('[data-type]').forEach(el => el.setAttribute('aria-selected', String(el === option)));
      msg('');
    }
    menu(false);
  });
  // Numéro complet avec indicatif ; accepte aussi un numéro collé avec son indicatif. Renvoie '' s'il est incomplet.
  const phone = () => {
    const code = dial()[1], digits = code.slice(1);
    let n = $('cPhone').value.replace(/[\s().-]/g, '');
    if (n.startsWith(code)) n = n.slice(code.length);
    else if (code === '+509' && n.length === 11 && n.startsWith(digits)) n = n.slice(3);
    else if (code === '+1' && n.length === 11 && n.startsWith(digits)) n = n.slice(1);
    // En France, le 0 du début ne se compose pas après +33.
    if (code === '+33') n = n.replace(/^0/, '');
    const ok = code === '+509' ? /^[0-9]{8}$/.test(n) : code === '+1' ? /^[0-9]{10}$/.test(n) : /^[0-9]{7,12}$/.test(n);
    return ok ? code + n : '';
  };
  const paint = () => {
    if (!$('cPay')) return;
    const p = pack(), b = getBalance();
    const prices = (packs || []).map(x => Number(x.price_htg)).filter(v => Number.isFinite(v) && v > 0);
    $('cRange').textContent = prices.length ? `${htg(Math.min(...prices))} – ${htg(Math.max(...prices))}` : packs === null ? '\u00a0' : '—';
    // Le dernier prix reste écrit pendant le repli.
    if (p) $('cPrice').textContent = htg(p.price_htg);
    $('cClearWrap').classList.toggle('empty', !p);
    slidePrice($('cSelected'), !!p);
    root.querySelectorAll('[data-pack]').forEach(el => el.classList.toggle('sel', el.dataset.pack === packCode));
    $('cDialShow').textContent = `${dial()[0]} ${dial()[1]}`;
    $('cPhone').placeholder = dial()[3];
    $('cBal').textContent = b == null ? 'Solde : …' : `Solde : ${htg(b)}`;
    $('cPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
    $('cPay').disabled = busy || !p || !$('cOk').checked;
  };
  const close = () => { window.removeEventListener(BAL_EVENT, paint); window.removeEventListener(CLOSE_EVENT, close); leave(); };
  window.addEventListener(BAL_EVENT, paint);
  window.addEventListener(CLOSE_EVENT, close);
  root.addEventListener('input', () => { msg(''); paint(); });
  root.addEventListener('change', paint);
  $('cBack').onclick = close;
  $('cClear').onclick = () => { packCode = ''; msg(''); paint(); };
  $('cPacks').onclick = e => {
    const el = e.target.closest('[data-pack]');
    if (el) { packCode = el.dataset.pack; msg(''); paint(); }
  };
  $('cAdd').onclick = () => { close(); onAddFunds(); };
  $('cPay').onclick = async () => {
    const p = pack(), type = $('cType').value;
    const login = $('cLogin').value.trim(), password = $('cPass').value, whatsapp = phone();
    if (busy || !p || !$('cOk').checked) return;
    if (!type) return msg('Choisis le type de compte.');
    if (login.length < 3) return msg('Entre l’e-mail ou l’identifiant du compte.');
    if (!password) return msg('Entre le mot de passe du compte.');
    if (!whatsapp) return msg(dial()[1] === '+509' ? 'Numéro WhatsApp incomplet : 8 chiffres.' : 'Numéro WhatsApp incomplet.');
    const b = getBalance();
    if (b != null && Number(p.price_htg) > b) return msg('Solde insuffisant. Ajoute des fonds.');
    busy = true; msg(''); paint();
    try {
      // Même demande renvoyée après une coupure = même identifiant, pour ne pas débiter deux fois.
      if (!reqId || reqKey !== `${p.code}|${type}|${login}`) { reqId = crypto.randomUUID(); reqKey = `${p.code}|${type}|${login}`; }
      const buy = await api(auth, '/api/codm/order', { method: 'POST', body: { request_id: reqId, pack_code: p.code, account_type: type, login, password, whatsapp } });
      if (!buy.data?.ok) return msg(messageFor(buy.data?.status));
      reqId = null;
      root.querySelectorAll('.nbo-in > :not(.nbo-back):not(h1):not(.nbo-card)').forEach(el => { el.hidden = true; });
      root.querySelector('.nbo-card').innerHTML = '<h2>Commande confirmée</h2><p>L’équipe va recharger ton compte et peut t’écrire sur WhatsApp pour un code. Suis la commande dans « Commandes ».</p>';
      await onPaid();
    } catch (error) {
      console.error('Commande COD Mobile :', error?.message || error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      paint();
    }
  };
  paint();
  api(auth, '/api/packs?service=codm_cp').then(r => {
    if (!r.data?.ok) return msg(messageFor(r.data?.status));
    packs = r.data.packs || [];
    if (!$('cPacks')) return;
    $('cPacks').className = 'nbo-packs grid';
    $('cPacks').innerHTML = packs.map(p => `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack" data-pack="${esc(p.code)}" aria-label="${esc(p.label)}"><span>${cpLabel(p.label)}</span></button></div>`).join('');
    paint();
  }).catch(() => msg(messageFor('server_error')));
}
