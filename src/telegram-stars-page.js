// Page de commande Telegram Stars, même mise en page que Free Fire : forfaits, prix, puis carte (pseudo, quantité, achat).
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, openPage, authorizePurchase, BAL_EVENT, CLOSE_EVENT } from './order.js';

const PRICE = 3.3, MIN = 50, MAX = 100000; // affichage seulement : la base recalcule le prix
const QUICK = [50, 100, 250, 500, 1000, 2500];
const USER_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const clean = v => v.trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '');
const count = n => n.toLocaleString('fr-FR');
const WALLET_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16.5" cy="14" r="1.2"/></svg>';

// Avertissement sous le champ « Autre quantité » (vide si la saisie convient ou si le champ est vide).
const qtyWarning = typed => {
  if (!typed) return '';
  if (!/^\d+$/.test(typed)) return '⚠ Entre un nombre entier, sans virgule.';
  if (Number(typed) < MIN) return `⚠ Le minimum est de ${MIN} Stars.`;
  if (Number(typed) > MAX) return `⚠ Le maximum est de ${count(MAX)} Stars.`;
  return '';
};

// Explications et questions fréquentes, sous la carte d'achat.
const STEPS = [
  ['Ton pseudo', 'Entre le pseudo Telegram qui doit recevoir les Stars. Le nom du compte s’affiche quand il est trouvé.'],
  ['Choisis et paie', 'Choisis un forfait ou une quantité, puis paie en gourdes avec ton portefeuille Cash Boost.'],
  ['Reçois tes Stars', 'Elles arrivent directement sur le compte Telegram. Aucun code à saisir.']
];
const FAQ = [
  ['Où trouver mon pseudo Telegram ?', 'Ouvre Telegram, puis Paramètres. Le pseudo commence par @. Si tu n’en as pas, crée-le dans « Nom d’utilisateur ».'],
  ['Faut-il donner mon mot de passe ou mon numéro ?', 'Non. Seul le pseudo Telegram est nécessaire.'],
  ['En combien de temps je reçois mes Stars ?', 'En général en quelques minutes. Si la commande doit être vérifiée à la main, cela peut prendre plus longtemps. Suis-la dans « Commandes ».'],
  ['Et si la commande échoue ?', 'Quand une commande est refusée, le montant revient sur ton portefeuille.'],
  ['Puis-je offrir des Stars à quelqu’un ?', 'Oui. Entre le pseudo de la personne et vérifie bien le nom affiché : des Stars envoyées ne peuvent pas être reprises.'],
  ['À quoi servent les Telegram Stars ?', 'À payer dans les mini-applications et les bots, soutenir des créateurs, débloquer du contenu payant et envoyer des cadeaux.']
];
const BOX = 'border:1px solid #29364d;border-radius:15px;background:#111722;padding:14px 15px;margin-top:9px';
const INFO = `<section style="margin-top:28px"><h2>Comment ça marche</h2>
  ${STEPS.map(([t, d], i) => `<div style="${BOX}"><strong>${i + 1}. ${t}</strong><p class="nbo-help" style="margin:6px 0 0">${d}</p></div>`).join('')}
  <h2 style="margin-top:28px">Questions fréquentes</h2>
  ${FAQ.map(([q, a]) => `<details style="${BOX}"><summary style="cursor:pointer;font-weight:700">${q}</summary><p class="nbo-help" style="margin:10px 0 0">${a}</p></details>`).join('')}</section>`;

export function openStars({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let busy = false, reqId = null, reqKey = '', timer = 0, checked = '', picked = 0;
  const total = n => Math.round(n * PRICE * 100) / 100;
  root.innerHTML = `<div class="nbo-in" style="padding-bottom:80px"><button class="nbo-back" type="button" id="sBack">← Retour aux services</button><h1>${esc(service.name)}<span class="nbo-badge">Auto</span></h1>
    <div class="nbo-range" id="sRange">${htg(total(QUICK[0]))} – ${htg(total(QUICK[QUICK.length - 1]))}</div>
    <div class="nbo-packs grid" id="sPacks">${QUICK.map(q => `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack" data-qty="${q}" aria-label="${count(q)} Stars"><span><span class="nbo-gem" aria-hidden="true">⭐</span>${count(q)}</span></button></div>`).join('')}</div>
    <div class="nbo-selection-block" id="sSelection"><hr class="nbo-sep"><div class="nbo-price" id="sPrice" aria-live="polite" hidden></div></div>
    <div class="nbo-card" id="sCard">
    <label class="nbo-field"><span>Pseudo Telegram</span><input id="sUser" maxlength="45" placeholder="@pseudo" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <p class="nbo-help" id="sFound" aria-live="polite"></p>
    <label class="nbo-field"><span>Autre quantité (${MIN} à ${count(MAX)})</span><input id="sQty" inputmode="numeric" maxlength="7" autocomplete="off" placeholder="Ex. 750"></label>
    <div class="nbo-hint" id="sWarn" role="alert" hidden></div>
    <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">${WALLET_ICON}</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="sBal">Solde : …</small></div><button type="button" class="nbo-add" id="sAdd">+ Fonds</button></div>
    <button type="button" class="nbo-pay" id="sPay" disabled>Acheter maintenant</button><div class="nbo-msg" id="sMsg" role="alert"></div>
    <p class="nbo-note c">Vérifie bien le pseudo : des Stars envoyées ne peuvent pas être reprises.</p></div>
    ${INFO}</div>`;
  const $ = id => root.querySelector('#' + id);
  const msg = t => { if ($('sMsg')) $('sMsg').textContent = t || ''; };
  const typedQty = () => $('sQty').value.replace(/\s/g, '');
  // La quantité libre, si elle est remplie, remplace le forfait choisi.
  const qty = () => {
    const typed = typedQty();
    const n = typed ? Number(typed) : picked;
    return Number.isInteger(n) && n >= MIN && n <= MAX ? n : 0;
  };
  const found = (text, cls = '') => { $('sFound').className = 'nbo-help' + (cls ? ' ' + cls : ''); $('sFound').textContent = text; };
  const paint = () => {
    if (!$('sPay') || !$('sQty')) return;
    const n = qty(), b = getBalance(), warning = qtyWarning(typedQty());
    // Texte réécrit seulement s'il change, pour ne pas répéter l'annonce aux lecteurs d'écran.
    if ($('sWarn').textContent !== warning) $('sWarn').textContent = warning;
    $('sWarn').hidden = !warning;
    // Quantité refusée : le contour rouge remplace le contour bleu du champ actif.
    $('sQty').classList.toggle('bad', !!warning);
    $('sQty').style.outline = warning ? '2px solid #ff5a5f' : '';
    $('sQty').style.outlineOffset = warning ? '0' : '';
    $('sQty').style.boxShadow = warning ? 'none' : '';
    $('sPrice').hidden = !n;
    $('sPrice').textContent = n ? htg(total(n)) : '';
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
  // Toucher le champ de quantité désélectionne le forfait.
  $('sQty').addEventListener('focus', () => { picked = 0; msg(''); paint(); });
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
      // PIN retiré du site : le serveur demande seulement un identifiant au format UUID.
      const { authorization } = await authorizePurchase();
      const buy = await api(auth, '/api/stars/order', { method: 'POST', body: { request_id: reqId, username, quantity: n, pin_authorization: authorization } });
      if (!buy.data?.ok) return msg(messageFor(buy.data?.status));
      reqId = null;
      ['sRange', 'sPacks', 'sSelection'].forEach(id => $(id).remove());
      $('sCard').innerHTML = `<h2>Commande confirmée</h2><p>${count(n)} Stars pour @${esc(username)}. Suis la commande dans « Commandes ».</p>`;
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
