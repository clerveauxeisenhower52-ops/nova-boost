// Page de commande Meru : montant en dollars + e-mail du compte Meru. Livraison manuelle par l'équipe.
// Le prix affiché est indicatif : le serveur le recalcule.
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, ensurePin, authorizePurchase, openPage, BAL_EVENT, CLOSE_EVENT } from './order.js';

const MAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function openMeru({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let cfg = null, busy = false, reqId = null, reqKey = '';
  root.innerHTML = `<div class="nbo-in"><button class="nbo-back" type="button" id="mBack">← Retour aux services</button><h1>${esc(service.name)}</h1><div class="nbo-card">
    <label class="nbo-field"><span>Montant à recevoir (USD)</span><input id="mQty" inputmode="decimal" autocomplete="off"><p class="nbo-help" id="mLim">Chargement du taux…</p></label>
    <label class="nbo-field"><span>E-mail de ton compte Meru</span><input id="mMail" type="email" maxlength="120" autocapitalize="off"></label>
    <label class="nbo-field"><span>Confirme l’e-mail</span><input id="mMail2" type="email" maxlength="120" autocapitalize="off"></label>
    <p class="nbo-help" id="mTotal"></p><p class="nbo-help" id="mBal"></p><button type="button" class="nbo-add" id="mAdd">+ Fonds</button>
    <button type="button" class="nbo-pay" id="mPay">Acheter maintenant</button><div class="nbo-msg" id="mMsg" role="alert"></div>
    <p class="nbo-note">Livraison en 5 min à 2 h. Ton solde est débité dès l’achat ; il est remboursé si l’envoi est impossible.</p></div></div>`;
  const $ = id => root.querySelector('#' + id);
  const msg = t => { $('mMsg').textContent = t || ''; };
  const qty = () => { const v = $('mQty').value.trim().replace(',', '.'); return /^\d{1,4}(\.\d{1,2})?$/.test(v) ? Number(v) : NaN; };
  const inRange = q => cfg && q >= Number(cfg.min_usdt) && q <= Number(cfg.max_usdt);
  // Même calcul que le serveur, en entiers, arrondi à la gourde supérieure.
  const price = q => {
    let pct = Number(cfg.fee_pct);
    if (cfg.tier2_from_usdt && q >= Number(cfg.tier2_from_usdt)) pct = Number(cfg.tier2_fee_pct);
    else if (cfg.tier_from_usdt && q >= Number(cfg.tier_from_usdt)) pct = Number(cfg.tier_fee_pct);
    const c = Math.round(q * 100), fee = Math.max(c * Math.round(pct * 100), Math.round(Number(cfg.min_fee_usdt || 0) * 100) * 10000);
    return Math.ceil((c * 10000 + fee) * Math.round(Number(cfg.rate_htg) * 100) / 100000000);
  };
  const paint = () => {
    const q = qty(), b = getBalance();
    if (cfg) $('mLim').textContent = `1 USD = ${cfg.rate_htg} HTG · de ${cfg.min_usdt} à ${cfg.max_usdt} USD`;
    $('mTotal').textContent = inRange(q) ? `Total à payer (frais compris) : ${htg(price(q))}` : '';
    $('mBal').textContent = b == null ? 'Solde : …' : `Solde : ${htg(b)}`;
    $('mPay').disabled = busy || !inRange(q);
  };
  const close = () => { window.removeEventListener(BAL_EVENT, paint); window.removeEventListener(CLOSE_EVENT, close); leave(); };
  window.addEventListener(BAL_EVENT, paint);
  window.addEventListener(CLOSE_EVENT, close);
  ['mQty', 'mMail', 'mMail2'].forEach(id => $(id).addEventListener('input', () => { msg(''); paint(); }));
  $('mBack').onclick = close;
  $('mAdd').onclick = () => { close(); onAddFunds(); };
  $('mPay').onclick = async () => {
    const q = qty(), mail = $('mMail').value.trim().toLowerCase();
    if (busy || !inRange(q)) return;
    if (!MAIL.test(mail)) return msg('E-mail Meru invalide.');
    if (mail !== $('mMail2').value.trim().toLowerCase()) return msg('Les deux e-mails ne sont pas identiques.');
    const n = price(q), b = getBalance();
    if (b != null && n > b) return msg('Solde insuffisant. Ajoute des fonds.');
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const au = await authorizePurchase(auth, `Meru · ${q} USD vers ${mail} · ${htg(n)}`);
      if (au.error !== undefined) return msg(au.error);
      if (!reqId || reqKey !== `${q}|${mail}`) { reqId = crypto.randomUUID(); reqKey = `${q}|${mail}`; }
      const buy = await api(auth, '/api/purchase', { method: 'POST', body: { request_id: reqId, service_code: service.code, amount_htg: n.toFixed(2), target: { address: mail, address_confirm: mail, usdt: String(q) }, pin_authorization: au.authorization } });
      if (!buy.data?.ok) return msg(messageFor(buy.data?.status));
      reqId = null;
      root.querySelector('.nbo-card').innerHTML = '<h2>Commande confirmée</h2><p>Tes dollars arriveront sur ton compte Meru en 5 min à 2 h. Suis la commande dans « Commandes ».</p>';
      await onPaid();
    } catch (error) {
      console.error('Commande Meru :', error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      if ($('mPay')) paint();
    }
  };
  paint();
  api(auth, `/api/payout/config?service=${service.code}`).then(r => {
    if (!r.data?.ok) return msg(messageFor(r.data?.status));
    cfg = r.data; paint();
  }).catch(() => msg(messageFor('server_error')));
}
