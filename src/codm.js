// Page de commande Call of Duty Mobile : pack de CP + connexion au compte du joueur. Livraison manuelle par l'équipe.
// Le mot de passe n'est gardé nulle part côté navigateur ; le serveur le chiffre (src/codm-api.js).
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, openPage, BAL_EVENT, CLOSE_EVENT } from './order.js';

const TYPES = [['callofduty', 'Call of Duty (recommandé)'], ['google', 'Google'], ['facebook', 'Facebook']];

export function openCodm({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let packs = [], busy = false, reqId = null, reqKey = '';
  root.innerHTML = `<style>.nbo .nbo-field select{padding:13px;border-radius:12px;border:1px solid #304363;background:#0d1320;color:#fff;font-size:16px}</style><div class="nbo-in"><button class="nbo-back" type="button" id="cBack">← Retour aux services</button><h1>${esc(service.name)}</h1><div class="nbo-card">
    <label class="nbo-field"><span>Pack de CP (version mondiale)</span><select id="cPack"><option value="">Chargement…</option></select></label>
    <label class="nbo-field"><span>Type de compte</span><select id="cType">${TYPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
    <label class="nbo-field"><span>E-mail ou identifiant du compte</span><input id="cLogin" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <label class="nbo-field"><span>Mot de passe du compte</span><input id="cPass" type="password" maxlength="128" autocomplete="new-password"></label>
    <label class="nbo-field"><span>Numéro WhatsApp</span><input id="cPhone" type="tel" maxlength="20" value="+509"><p class="nbo-help">Pour te demander le code de vérification si le jeu en envoie un.</p></label>
    <p class="nbo-help">Ton mot de passe est chiffré, lu seulement par l’équipe pour livrer, puis effacé. Il reste un risque : le partage de compte est à tes risques, et un mot de passe Google ouvre aussi ta boîte Gmail.</p>
    <label class="nbo-conf"><input type="checkbox" id="cOk"> <span>J’accepte de confier l’accès à mon compte pour cette recharge.</span></label>
    <p class="nbo-help" id="cBal"></p><button type="button" class="nbo-add" id="cAdd">+ Fonds</button>
    <button type="button" class="nbo-pay" id="cPay" disabled>Acheter maintenant</button><div class="nbo-msg" id="cMsg" role="alert"></div>
    <p class="nbo-note">Livraison manuelle. Ton solde est débité dès l’achat ; il est remboursé si la recharge est impossible.</p></div></div>`;
  const $ = id => root.querySelector('#' + id);
  const msg = t => { if ($('cMsg')) $('cMsg').textContent = t || ''; };
  const pack = () => packs.find(p => p.code === $('cPack').value);
  const paint = () => {
    if (!$('cPay')) return;
    const p = pack(), b = getBalance();
    $('cBal').textContent = b == null ? 'Solde : …' : `Solde : ${htg(b)}`;
    $('cPay').textContent = p ? `Acheter · ${htg(p.price_htg)}` : 'Acheter maintenant';
    $('cPay').disabled = busy || !p || !$('cOk').checked;
  };
  const close = () => { window.removeEventListener(BAL_EVENT, paint); window.removeEventListener(CLOSE_EVENT, close); leave(); };
  window.addEventListener(BAL_EVENT, paint);
  window.addEventListener(CLOSE_EVENT, close);
  root.addEventListener('input', () => { msg(''); paint(); });
  root.addEventListener('change', paint);
  $('cBack').onclick = close;
  $('cAdd').onclick = () => { close(); onAddFunds(); };
  $('cPay').onclick = async () => {
    const p = pack(), type = $('cType').value;
    const login = $('cLogin').value.trim(), password = $('cPass').value, whatsapp = $('cPhone').value.replace(/[\s()-]/g, '');
    if (busy || !p || !$('cOk').checked) return;
    if (login.length < 3) return msg('Entre l’e-mail ou l’identifiant du compte.');
    if (!password) return msg('Entre le mot de passe du compte.');
    if (!/^\+?[0-9]{11,15}$/.test(whatsapp)) return msg('Numéro WhatsApp incomplet (avec l’indicatif, ex. +509…).');
    const b = getBalance();
    if (b != null && Number(p.price_htg) > b) return msg('Solde insuffisant. Ajoute des fonds.');
    busy = true; msg(''); paint();
    try {
      // Même demande renvoyée après une coupure = même identifiant, pour ne pas débiter deux fois.
      if (!reqId || reqKey !== `${p.code}|${type}|${login}`) { reqId = crypto.randomUUID(); reqKey = `${p.code}|${type}|${login}`; }
      const buy = await api(auth, '/api/codm/order', { method: 'POST', body: { request_id: reqId, pack_code: p.code, account_type: type, login, password, whatsapp } });
      if (!buy.data?.ok) return msg(messageFor(buy.data?.status));
      reqId = null;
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
    if (!$('cPack')) return;
    $('cPack').innerHTML = '<option value="">Choisis un pack</option>' + packs.map(p => `<option value="${esc(p.code)}">${esc(p.label)} · ${esc(htg(p.price_htg))}</option>`).join('');
    paint();
  }).catch(() => msg(messageFor('server_error')));
}
