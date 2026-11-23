// Page de commande Free Fire (serveur NA), même parcours que Cash Boost :
// fourchette de prix, packs compacts avec diamant, vérification automatique de l'ID joueur (pastille d'état),
// carte « Compte Free Fire confirmé », case de confirmation, paiement avec le solde, suivi de la livraison.
// L'achat passe par /api/purchase ; la vérification par /api/freefire/validate (imposée aussi côté serveur à l'achat).
import { api, esc, htg, messageFor } from './live.js';

const POLL_MS = 5000;
const POLL_MAX = 120; // ~10 minutes
const DELIVERED = new Set(['completed', 'delivered']);
const FAILED = new Set(['refunded', 'cancelled', 'failed']);
const NF = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const fmt = n => NF.format(Number(n));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CSS = `
.nbo.nff{overflow:auto!important}
.nff-badge{display:block;padding:10px 14px;border-radius:999px;font-size:14px;font-weight:700;background:rgba(245,190,60,.16);border:1px solid rgba(245,190,60,.5);color:#f8f8fb}
.nff-badge.load{background:rgba(57,134,246,.16);border-color:rgba(57,134,246,.5);color:#8fc0ff}
.nff-in{position:relative}
.nff-in input{width:100%;box-sizing:border-box;padding-right:46px}
.nff-dot{position:absolute;right:14px;top:50%;width:20px;height:20px;margin-top:-10px;border-radius:50%;border:2px solid #3a4558;box-sizing:border-box}
.nff-dot.load{border-color:#3986f6;border-top-color:transparent;animation:nff-spin .8s linear infinite}
.nff-dot.ok{background:#34d399;border-color:#34d399}
.nff-dot.err{background:#ff5a5f;border-color:#ff5a5f}
@keyframes nff-spin{to{transform:rotate(360deg)}}
@keyframes nff-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}
.nff-card{padding:12px 14px;border-radius:14px;font-size:15px;line-height:1.5}
.nff-card small{display:block;color:var(--nb-muted,#aeb4c2);margin-top:6px;font-size:12px}
.nff-card.load{background:#10213d;border:1px solid #2b3a55}
.nff-card.ok{background:#0f2a26;border:1px solid rgba(52,211,153,.28)}
.nff-card.err{background:#3a1c27;color:#ff9db3;font-weight:600}
.nff-retry{margin-top:8px;padding:8px 16px;border-radius:999px;border:1px solid #304363;background:#15233a;color:inherit;font:inherit;font-weight:600;font-size:13px;cursor:pointer}
.nff-conf{display:flex;align-items:center;gap:12px;margin-top:10px;padding:13px;border:1.5px solid rgba(124,196,255,.7);border-radius:14px;background:rgba(56,168,255,.16);font-size:14px;font-weight:700;line-height:1.35;cursor:pointer}
.nff-conf input{width:22px;height:22px;flex:none;margin:0;accent-color:#3986f6}
.nff-conf.on{border-color:#34d399;background:rgba(52,211,153,.18)}
.nff-conf.warn{border-color:#ff5a5f;background:rgba(255,90,95,.16);animation:nff-shake .4s}
.nff-conf-err{margin:6px 2px 0;color:#ff6b6f;font-size:13px;font-weight:700;line-height:1.4}
.nff-wait{width:56px;height:56px;margin:0 auto;box-sizing:border-box;border-radius:50%;border:4px solid #303b4d;border-top-color:#3986f6;animation:nff-spin .9s linear infinite}
.nff-gem{font-size:13px;line-height:1;margin-right:5px}
`;

function injectFfStyle() {
  if (document.getElementById('nff-style')) return;
  const s = document.createElement('style');
  s.id = 'nff-style';
  s.textContent = CSS;
  document.head.append(s);
}

// « 110 💎 » devient « 💎 110 » (diamant à gauche du nombre) ; les autres libellés restent tels quels.
function packLabel(label) {
  const m = /^\s*(\d+)\s*(?:💎|diamants?)\s*$/iu.exec(label || '');
  return m ? `<span class="nff-gem" aria-hidden="true">💎</span>${esc(m[1])}` : esc(label);
}

/**
 * @param {object} o
 * @param {object} o.auth client Neon Auth
 * @param {{code:string,name:string}} o.service
 * @param {() => (number|null)} o.getBalance solde en HTG
 * @param {() => Promise<void>} o.onPaid rafraîchit le compte après achat
 * @param {() => void} o.onAddFunds ouvre le portefeuille
 * @param {{injectStyle:Function, ensurePin:Function, authorizePurchase:Function, msgOf:Function}} o.helpers
 */
export function openFreeFireOrder({ auth, service, getBalance, onPaid, onAddFunds, helpers }) {
  const { injectStyle, ensurePin, authorizePurchase, msgOf } = helpers;
  injectStyle();
  injectFfStyle();

  const root = document.createElement('div');
  root.className = 'nbo nff';
  document.body.append(root);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  let packs = null, packCode = '', busy = false, reqId = null, reqKey = '';
  let vstate = '', vmsg = '', canRetry = false, okPid = '', playerName = '';
  let conf = false, warn = false, seq = 0, timer = null;

  const close = () => { clearTimeout(timer); document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; root.remove(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);

  root.innerHTML = `<div class="nbo-in">
    <button class="nbo-back" type="button" id="ffBack">← Retour aux services</button>
    <h1>Free Fire Automatique<span class="nbo-badge">Auto</span></h1>
    <div class="nbo-range" id="ffRange">—</div>
    <div class="nbo-packs grid" id="ffPacks"><span class="nbo-loading">Chargement des packs…</span></div>
    <button type="button" class="nbo-clear" id="ffClear" hidden>EFFACER</button>
    <hr class="nbo-sep">
    <div class="nbo-price hidden" id="ffPrice">—</div>
    <div class="nbo-card">
      <div class="nff-badge" id="ffBadge">Vérification requise</div>
      <label class="nbo-field"><span>ID joueur Free Fire</span>
        <div class="nff-in"><input id="ffPid" inputmode="numeric" maxlength="15" autocomplete="off" placeholder="ID"><span class="nff-dot" id="ffDot"></span></div>
        <p class="nbo-help">Vérification ID requise pour Free Fire Automatique.</p>
        <p class="nbo-help">Réservé aux comptes du serveur Nord-Amérique (NA).</p>
      </label>
      <div id="ffV"></div>
      <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">▣</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="ffBal">Solde : …</small></div><button type="button" class="nbo-add" id="ffAdd">+ Fonds</button></div>
      <div class="nbo-hint" id="ffHint" hidden role="status"></div>
      <button type="button" class="nbo-pay" id="ffPay">Acheter maintenant</button>
      <div class="nbo-msg" id="ffMsg" role="alert"></div>
      <p class="nbo-note">Vérifie soigneusement ton ID joueur avant de confirmer. Remboursement automatique si la recharge échoue.</p>
    </div>
  </div>`;

  const $ = id => root.querySelector('#' + id);
  const msg = t => { const m = $('ffMsg'); if (m) m.textContent = t || ''; };
  const curPid = () => ($('ffPid')?.value || '').replace(/\s/g, '');
  const curPack = () => (packs ? packs.find(p => p.code === packCode) || null : null);
  const verified = () => vstate === 'ok' && okPid === curPid();

  function renderPacks() {
    $('ffPacks').innerHTML = packs.length
      ? packs.map(p => `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack${packCode === p.code ? ' sel' : ''}" data-pack="${esc(p.code)}" aria-label="${esc(p.label)}"><span>${packLabel(p.label)}</span></button></div>`).join('')
      : '<span class="nbo-loading">Aucun pack disponible</span>';
  }

  function paint() {
    if (!$('ffPacks')) return;
    const p = curPack(), bal = getBalance();
    // Haut de page : fourchette de prix. Sous les packs : prix du pack choisi + EFFACER.
    if (packs?.length) {
      const prices = packs.map(x => Number(x.price_htg)).filter(v => Number.isFinite(v) && v > 0);
      $('ffRange').textContent = prices.length ? `${fmt(Math.min(...prices))} – ${fmt(Math.max(...prices))} HTG` : '—';
    } else $('ffRange').textContent = '—';
    $('ffPrice').classList.toggle('hidden', !p);
    $('ffClear').hidden = !p;
    if (p) $('ffPrice').textContent = `${fmt(p.price_htg)} HTG`;
    root.querySelectorAll('[data-pack]').forEach(b => b.classList.toggle('sel', b.dataset.pack === packCode));

    $('ffDot').className = 'nff-dot' + (vstate ? ' ' + vstate : '');
    const bd = $('ffBadge');
    bd.style.display = verified() ? 'none' : '';
    if (vstate === 'load') { bd.className = 'nff-badge load'; bd.textContent = 'Vérification en cours…'; }
    else { bd.className = 'nff-badge'; bd.textContent = 'Vérification requise'; }

    const v = $('ffV');
    if (vstate === 'load') v.innerHTML = '<div class="nff-card load">Vérification du compte en cours…</div>';
    else if (verified()) {
      v.innerHTML = `<div class="nff-card ok"><b>✓ Compte Free Fire confirmé</b><small>Nom du joueur</small><b id="ffName"></b><small>ID joueur</small>${esc(okPid)}<small>Serveur</small>NA</div>`
        + `<label class="nff-conf${conf ? ' on' : (warn ? ' warn' : '')}"><input type="checkbox" id="ffConf"${conf ? ' checked' : ''}><span>Je confirme que ce compte est le mien</span></label>`
        + (warn && !conf ? '<div class="nff-conf-err" role="alert">⚠ Coche la case « Je confirme que ce compte est le mien » avant d’acheter.</div>' : '');
      $('ffName').textContent = playerName || '—';
      $('ffConf').onchange = () => { conf = $('ffConf').checked; warn = false; paint(); };
    } else if (vstate === 'err') {
      v.innerHTML = `<div class="nff-card err">${esc(vmsg)}${canRetry ? '<br><button type="button" id="ffRetry" class="nff-retry">Réessayer</button>' : ''}</div>`;
      if (canRetry) $('ffRetry').onclick = check;
    } else v.innerHTML = '';

    $('ffBal').textContent = bal == null ? 'Solde : indisponible' : `Solde : ${htg(bal)}`;
    const hint = $('ffHint'), n = p ? Number(p.price_htg) : NaN;
    if (bal != null && Number.isFinite(n) && n > bal) { hint.textContent = `Solde insuffisant : il te manque ${htg(n - bal)}. Ajoute des fonds pour continuer.`; hint.hidden = false; }
    else hint.hidden = true;
    // Actif dès qu'un pack est choisi et que le compte est vérifié ; si la case n'est pas cochée, un message rouge s'affiche au clic.
    $('ffPay').disabled = busy || packs === null || !p || !verified();
    $('ffPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
  }

  // Vérifie l'ID auprès du fournisseur (aucun débit). Seul un compte du serveur NA permet de payer.
  async function check() {
    const pid = curPid(), my = ++seq;
    okPid = ''; playerName = '';
    if (!/^\d{8,15}$/.test(pid)) { vstate = 'err'; vmsg = 'ID joueur invalide : 8 chiffres minimum.'; canRetry = false; return paint(); }
    vstate = 'load'; paint();
    let d = null;
    try { d = (await api(auth, '/api/freefire/validate', { method: 'POST', body: { player_id: pid } })).data; } catch (error) { console.error('Vérification ID Free Fire :', error); }
    if (my !== seq || curPid() !== pid) return;
    if (d?.ok && d.status === 'valid') { okPid = pid; playerName = d.player_name || ''; vstate = 'ok'; }
    else if (d?.status === 'player_not_found') { vstate = 'err'; vmsg = 'Aucun compte Free Fire trouvé avec cet ID.'; canRetry = false; }
    else if (d?.status === 'region_not_supported') { vstate = 'err'; vmsg = 'Ce service est réservé aux comptes du serveur NA.'; canRetry = false; }
    else if (d?.status === 'rate_limited') { vstate = 'err'; vmsg = 'Trop de vérifications. Réessaie dans quelques minutes.'; canRetry = true; }
    else if (d?.status === 'invalid_format') { vstate = 'err'; vmsg = 'ID joueur invalide.'; canRetry = false; }
    else { vstate = 'err'; vmsg = 'Vérification indisponible pour le moment.'; canRetry = true; }
    paint();
  }

  // ---------- Suivi de la livraison ----------
  const recap = o => `<div class="nbo-recap"><small>Pseudo du joueur</small><b>${esc(o.name || 'Non disponible')}</b><small>Diamants</small><b>${esc(o.pack)}</b><small>Numéro de commande</small><b>${esc(o.ref)}</b></div>`;

  function showState(kind, o, text) {
    root.querySelectorAll('.nbo-in > :not(.nbo-back):not(.nbo-card)').forEach(el => { el.hidden = true; });
    const card = root.querySelector('.nbo-card');
    if (kind === 'received') {
      card.innerHTML = `<div class="nbo-done"><div class="nbo-check">✓</div><h2>Recharge Free Fire reçue</h2><p class="nbo-sub">Tes diamants ont été livrés sur ton compte.</p>${recap(o)}<button type="button" class="nbo-pay" id="ffFinish">Terminer</button><button type="button" class="nbo-sec" id="ffAgain">Commander à nouveau</button></div>`;
      $('ffAgain').onclick = () => { close(); openFreeFireOrder({ auth, service, getBalance, onPaid, onAddFunds, helpers }); };
    } else if (kind === 'failed') {
      card.innerHTML = `<div class="nbo-done"><div class="nbo-check" style="background:#ff5a5f">!</div><h2>Recharge non effectuée</h2><p class="nbo-sub" id="ffFailText"></p>${recap(o)}<button type="button" class="nbo-pay" id="ffFinish">Terminer</button></div>`;
      $('ffFailText').textContent = text;
    } else {
      card.innerHTML = `<div class="nbo-done"><div class="nff-wait" role="status" aria-label="Traitement en cours"></div><h2>Commande confirmée</h2><p class="nbo-sub" id="ffPendText">Ton portefeuille a été débité. La recharge de tes diamants est en cours de traitement. Cette page se mettra à jour dès que la livraison sera confirmée.</p>${recap(o)}<button type="button" class="nbo-sec" id="ffFinish">Terminer</button></div>`;
    }
    $('ffFinish').onclick = close;
    root.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function watchDelivery(orderId, o) {
    for (let i = 0; i < POLL_MAX; i++) {
      await sleep(POLL_MS);
      if (!root.isConnected) return; // page fermée : le suivi reste dans « Mes commandes »
      let status = '';
      try {
        const r = await api(auth, '/api/orders?limit=20');
        status = (r.data?.items || []).find(x => x.id === orderId)?.status || '';
      } catch { continue; }
      if (DELIVERED.has(status)) { showState('received', o); try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); } return; }
      if (FAILED.has(status)) {
        showState('failed', o, status === 'refunded' ? 'La recharge a échoué. Ton portefeuille a été recrédité automatiquement.' : 'La commande n’a pas abouti. Consulte « Mes commandes ».');
        try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
        return;
      }
    }
    if ($('ffPendText')) $('ffPendText').textContent = 'La livraison prend plus de temps que prévu. Tu peux suivre ta commande dans « Mes commandes ».';
  }

  // ---------- Achat ----------
  async function pay() {
    if (busy || packs === null) return;
    const pid = curPid(), p = curPack();
    if (!p) return msg('Choisis un pack.');
    if (vstate === 'load') return msg('Vérification du compte en cours. Patiente un instant.');
    if (!verified()) return msg('Vérifie ton ID joueur avant de payer.');
    const n = Number(p.price_htg), bal = getBalance();
    if (bal != null && n > bal) return msg('Solde insuffisant. Ajoute des fonds dans ton portefeuille.');
    if (!conf) {
      warn = true; msg(''); paint();
      try { navigator.vibrate?.(60); } catch { /* sans effet */ }
      $('ffConf')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const a = await authorizePurchase(auth, `${service.name} · ${p.label} · ${htg(n)}`);
      if (a.error !== undefined) return msg(a.error);
      // Même requête rejouée = même request_id (idempotence côté serveur) ; nouvelle saisie = nouvel identifiant.
      const key = `${service.code}|${p.code}|${pid}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const buy = await api(auth, '/api/purchase', { method: 'POST', body: { request_id: reqId, service_code: service.code, pack_code: p.code, target: { player_id: pid }, pin_authorization: a.authorization } });
      if (!buy.data?.ok) {
        reqId = null;
        // Vérification expirée côté serveur : on revérifie l'ID.
        if (buy.data?.status === 'id_not_verified') {
          okPid = ''; vstate = ''; conf = false; warn = false; paint();
          msg('Vérification expirée : on revérifie ton ID. Coche la confirmation puis reclique sur Acheter.');
          check();
          return;
        }
        return msg(msgOf(buy.data?.status));
      }
      reqId = null;
      const o = { name: playerName, pack: p.label, ref: String(buy.data.order_id || '').replace(/-/g, '').slice(0, 8).toUpperCase() || '—' };
      showState('pending', o);
      try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
      if (buy.data.order_id) watchDelivery(buy.data.order_id, o);
    } catch (error) {
      console.error('Commande Free Fire :', error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      if ($('ffPay')) paint();
    }
  }

  // ---------- Événements ----------
  $('ffBack').onclick = close;
  $('ffAdd').onclick = () => { close(); onAddFunds(); };
  $('ffClear').onclick = () => { packCode = ''; msg(''); paint(); };
  $('ffPacks').onclick = e => {
    const b = e.target.closest('[data-pack]');
    if (!b) return;
    packCode = b.dataset.pack; msg(''); paint();
  };
  $('ffPid').addEventListener('input', () => {
    clearTimeout(timer); seq++;
    okPid = ''; playerName = ''; vstate = ''; vmsg = ''; conf = false; warn = false; msg('');
    if (curPid().length >= 8) timer = setTimeout(check, 600);
    paint();
  });
  $('ffPay').onclick = pay;

  async function loadPacks() {
    try {
      const r = await api(auth, `/api/packs?service=${encodeURIComponent(service.code)}`);
      if (!r.data?.ok || !Array.isArray(r.data.packs)) throw new Error(r.data?.status || 'server_error');
      packs = r.data.packs;
    } catch (error) {
      console.error('Packs Free Fire non chargés :', error);
      packs = null;
      msg(messageFor('server_error'));
      paint();
      return;
    }
    if (!$('ffPacks')) return;
    renderPacks();
    paint();
  }

  paint();
  loadPacks();
}
