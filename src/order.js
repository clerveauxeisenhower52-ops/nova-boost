// Page de commande d'un service (plein écran) : pack ou montant, identifiant du compte, paiement avec le solde.
// Aucun appel fournisseur ici : l'achat passe par /api/purchase, désactivé côté serveur
// tant que FINANCIAL_OPS_ENABLED n'est pas à true sur le Worker.
// Si le service a des packs (table service_packs), le prix vient du serveur : le client n'envoie que le code du pack.
// Blood Strike : l'ID joueur doit être vérifié (/api/bloodstrike/validate) avant l'achat ; le serveur l'impose aussi.
// Free Fire (serveur NA) : même principe avec /api/freefire/validate (ID de 5 à 15 chiffres).
// Cartes cadeaux (Apple, Netflix, Nintendo) : aucun e-mail ni identifiant demandé, comme sur Cash Boost.
// Après l'achat : « Ta carte est en préparation… », puis le code s'affiche dès que la commande est livrée.
// Monnaie : HTG. Le nom historique amount_usd n'est plus utilisé côté client.
import { api, askForm, esc, htg, messageFor, date } from './live.js';

const PIN_RE = /^\d{4}$/;
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;
const PRESETS = [250, 500, 1000, 2500, 5000];
const POLL_MS = 4000;
const POLL_MAX = 75; // ~5 minutes
const DELIVERED = new Set(['completed', 'delivered']);
const FAILED = new Set(['refunded', 'cancelled', 'failed']);

const PACK_MSG = {
  pack_unavailable: 'Ce pack n’est plus disponible. Choisis-en un autre.',
  pack_required: 'Ce service se commande par pack. Choisis un pack.',
  id_not_verified: 'Vérifie ton ID joueur avant de payer.',
  player_not_found: 'Aucun joueur trouvé avec cet ID.',
  region_not_supported: 'Ce service est réservé aux comptes du serveur NA.',
  rate_limited: 'Trop de vérifications. Réessaie dans quelques minutes.',
  unavailable: 'La vérification est indisponible pour le moment. Réessaie plus tard.'
};
const msgOf = code => PACK_MSG[code] || messageFor(code);

const TARGET = {
  games: { label: 'ID joueur', help: 'Vérifie soigneusement ton ID avant de confirmer.', placeholder: 'ID', mode: 'text' },
  finance: { label: 'Identifiant du compte à recharger', help: 'ID de compte, e-mail ou adresse selon le service.', placeholder: 'ID ou e-mail', mode: 'text' }
};

const CSS = `
.nbo{position:fixed;inset:0;z-index:900;overflow:auto;background:var(--nb-bg,#08090d);color:var(--nb-text,#f8f8fb);padding:16px 16px calc(40px + env(safe-area-inset-bottom));animation:nb-enter .2s ease both}
.nbo-in{max-width:560px;margin:0 auto;display:grid;gap:14px}
.nbo-back{justify-self:start;border:0;background:none;color:#9db5d6;font:inherit;font-size:14px;padding:8px 0;cursor:pointer}
.nbo h1{margin:0;font-size:clamp(24px,6vw,32px);font-weight:850;letter-spacing:-.8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.nbo-badge{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:4px 10px;border-radius:20px;background:#123a36;color:#63dfbd}
.nbo-sub{margin:0;color:var(--nb-muted,#aeb4c2);font-size:14px;line-height:1.5}
.nbo-price{font-size:30px;font-weight:800;letter-spacing:-1px;min-height:38px}
.nbo-range{font-size:30px;font-weight:800;letter-spacing:-1px;min-height:38px}
.nbo-packs{display:flex;flex-wrap:wrap;gap:8px}
.nbo-packs.grid{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px;margin:12px 0 4px}.nbo-pack-wrap{display:flex;flex-direction:column;align-items:flex-start;gap:4px}.nbo-packs.grid .nbo-pack{display:inline-flex;align-items:center;justify-content:center;flex:none;width:auto;padding:6px 12px;border:1px solid #282b34;border-radius:8px;background:#090b10;color:inherit;font-size:16px;white-space:nowrap}.nbo-packs.grid .nbo-pack.sel{border-color:#3986f6;background:#172a4b;color:#8fc0ff}.nbo-packs.grid .nbo-pack:disabled{opacity:.45;cursor:not-allowed}.nbo-packs.grid .nbo-pack small{display:none}.nbo-packs.grid .nbo-stock{font-size:11px;line-height:1.2;color:#aeb4c2;padding-left:2px;white-space:nowrap}.nbo-price.hidden{display:none}.nbo-clear{display:block;margin:2px 0 0;padding:2px 0;border:0;background:none;color:#aeb4c2;font:inherit;font-size:13px;letter-spacing:.06em;cursor:pointer}.nbo-sep{border:0;border-top:1px solid #303541;margin:8px 0}
.nbo-pack{padding:9px 16px;border-radius:12px;border:1px solid #304363;background:#15233a;color:inherit;font:inherit;font-weight:800;font-size:15px;cursor:pointer}
.nbo-packs.grid .nbo-pack{display:grid;gap:3px;text-align:center;align-content:center;min-width:0;flex:1 0 calc(20% - 8px);padding:9px 7px;word-break:normal;background:#090b10;border-color:#282b34;border-radius:11px}.nbo-packs.grid .nbo-pack small{display:none}.nbo-packs.grid .nbo-stock{display:block;font-size:11px;font-weight:500;color:#aeb4c2;white-space:nowrap}
.nbo-pack small{font-size:12px;font-weight:700;color:#aeb4c2}
.nbo-pack.sel{border-color:#3986f6;background:#172a4b;color:#8fc0ff}
.nbo-pack.sel small{color:#8fc0ff}
.nbo-loading{font-size:13px;color:var(--nb-muted,#aeb4c2)}
.nbo-card{background:linear-gradient(145deg,#141e31,#10141e);border:1px solid #2b3a55;border-radius:22px;padding:18px;display:grid;gap:14px}
.nbo-field{display:grid;gap:6px;font-size:13px;color:var(--nb-muted,#aeb4c2)}
.nbo [hidden]{display:none!important}
.nbo-field input{padding:13px;border-radius:12px;border:1px solid #304363;background:#0d1320;color:#fff;font-size:16px}
.nbo-help{margin:0;font-size:12px;color:var(--nb-muted,#aeb4c2)}
.nbo-vrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:-6px}
.nbo-vstat{font-size:13px;font-weight:700;color:var(--nb-muted,#aeb4c2)}
.nbo-vstat.ok{color:#63dfbd}
.nbo-vstat.ko{color:#ff9db3}
.nbo-wallet{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid #3986f6;border-radius:16px;background:#0f1d36}
.nbo-wallet .info{flex:1;min-width:0}
.nbo-wallet-icon{width:38px;height:38px;flex:none;display:grid;place-items:center;border-radius:12px;background:#1b3154;color:#58a5ff;font-size:24px;font-weight:900}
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
.nbo-steps{display:grid;grid-template-columns:1fr;gap:0;margin:8px 0 12px;text-align:left}.nbo-step{position:relative;display:grid;grid-template-columns:24px minmax(0,1fr);grid-template-rows:auto auto auto;column-gap:4px;align-items:start;min-height:96px;color:#aeb4c2;font-size:19px;font-weight:800;line-height:1.3}.nbo-step:not(:last-child):after{content:'';position:absolute;left:12px;top:36px;bottom:8px;width:3px;border-radius:4px;background:#303b4d}.nbo-step-dot{grid-column:1;grid-row:1;width:24px;height:24px;align-self:start;border-radius:50%;display:grid;place-items:center;border:2px solid #526075;background:transparent;color:#aeb4c2;font-size:16px;z-index:1}.nbo-step-label{grid-column:2;grid-row:1;align-self:start;margin-top:-2px}.nbo-step-detail{grid-column:2;grid-row:2;color:#929cad;font-size:16px;font-weight:500;margin-top:12px}.nbo-step-state{grid-column:2;grid-row:3;justify-self:start;margin-top:14px;padding:7px 14px;border-radius:999px;background:#153b35;color:#00c995;font-size:14px;font-weight:800}.nbo-step.active .nbo-step-state{background:#12375a;color:#20a9ff}.nbo-step.pending .nbo-step-state{display:none}.nbo-step.pending .nbo-step-dot{background:#8494aa;border-color:#8494aa}.nbo-step.done{color:#f5f7fb}.nbo-step.done .nbo-step-dot{background:#00c995;border-color:#00c995;color:#071b1b}.nbo-step.active{color:#f5f7fb}.nbo-step.active .nbo-step-dot{border:3px solid #13bde8;color:#13bde8}.nbo-step-line{display:none}.nbo-code-card{display:grid;gap:16px;text-align:left;padding:18px;border-radius:18px;background:#0b1424;border:1px solid #1c2a40;margin:8px 0}.nbo-code-head{font-size:12px;color:#aeb8c8;font-weight:700;letter-spacing:.03em}.nbo-code-value{font-size:25px;line-height:1.4;font-weight:850;letter-spacing:.04em;text-align:center;color:#00d5a0;word-break:break-word;padding:8px 0}.nbo-copy{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;border:0;border-radius:999px;padding:14px;background:#009b39;color:#fff;font:inherit;font-weight:850;cursor:pointer}.nbo-delivery-row{display:flex;justify-content:space-between;gap:12px;align-items:center;font-size:14px;padding:3px 0}.nbo-delivery-row span{color:#aeb4c2}.nbo-delivery-row strong{color:#f5f7fb;text-align:right}.nbo-delivery-row .success{color:#00d5a0}.nbo-finish{border:0;border-radius:999px;padding:15px;background:#f4f5f7;color:#111827;font:inherit;font-weight:800;cursor:pointer;width:100%}.nbo-gift-ready{text-align:center;display:grid;gap:14px}.nbo-gift-ready h2{margin:0}.nbo-ready-mark{font-size:48px;color:#00d5a0;line-height:1}
.nbo-check{width:56px;height:56px;border-radius:50%;background:#39c99b;color:#06111f;font-size:28px;font-weight:900;display:grid;place-items:center;margin:0 auto}
.nbo-done h2{margin:0}
.nbo-recap{text-align:left;padding:12px 14px;border-radius:14px;background:#0d1320;border:1px solid #2b3a55;display:grid;gap:4px;font-size:14px}
.nbo-recap small{color:var(--nb-muted,#aeb4c2);font-size:12px}
.nbo-code{display:grid;gap:8px;text-align:left;padding:12px 14px;border-radius:14px;background:#0d1320;border:1px solid #2b3a55}
.nbo-code code{display:block;word-break:break-all;font-size:16px;font-weight:800;letter-spacing:.06em}
.nbo-sec{border:1px solid #304363;background:#15233a;color:inherit;border-radius:15px;padding:13px;font:inherit;font-weight:800;cursor:pointer}
.nbo-stock{font-size:12px;color:var(--nb-muted,#aeb4c2);font-weight:500}
.nbo-disclaimer{padding:12px 14px;border:1px solid #75602d;border-radius:16px;color:#e8e8eb;font-size:13px;line-height:1.55}
.nbo-description{border-top:3px solid #3986f6;padding:14px 4px;color:inherit}
.nbo-description summary{font-weight:800;cursor:pointer;list-style:none}
.nbo-description summary::-webkit-details-marker{display:none}
.nbo-description p{color:var(--nb-muted,#aeb4c2);font-size:13px;line-height:1.55}
/* Espacement resserré (aligné sur Cash Boost) */
.nbo .nbo-in{gap:10px}
.nbo .nbo-back{padding:4px 0}
.nbo h1{line-height:1.1}
.nbo .nbo-range,.nbo .nbo-price{min-height:0;line-height:1.15;font-size:28px}
.nbo .nbo-packs.grid{margin:2px 0 0;gap:6px 8px}
.nbo .nbo-pack-wrap{gap:2px}
.nbo .nbo-packs.grid .nbo-pack{padding:5px 12px}
.nbo .nbo-sep{margin:0}
.nbo .nbo-clear{margin:0;padding:0}
.nbo .nbo-disclaimer{padding:10px 12px}
.nbo .nbo-card{padding:14px;gap:10px;border-radius:20px}
.nbo .nbo-conf{padding:9px 12px;gap:10px;font-size:13.5px}
.nbo .nbo-wallet{padding:8px 12px}
.nbo .nbo-hint{padding:8px 12px}
.nbo .nbo-pay{padding:13px}
.nbo .nbo-msg{min-height:0}
.nbo .nbo-msg:empty{display:none}
.nbo .nbo-note{margin-top:-2px}
.nbo .nbo-description{padding:10px 4px}
/* Page fixe : pas de défilement si elle tient dans l'écran (défilement rétabli sur écran très court ou description dépliée) */
@media (min-height:680px){.nbo{overflow:hidden;overscroll-behavior:none}.nbo:has(details[open]){overflow:auto}}
` ;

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
  if (!st.data?.ok) return msgOf(st.data?.status);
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
  if (!r.data?.ok && r.data?.status !== 'pin_already_set') return msgOf(r.data?.status);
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
  if (!ver.data?.ok) return { error: msgOf(ver.data?.status) };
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
  const isBS = service.code === 'blood_strike';
  const isFF = service.code === 'free_fire';
  // Jeux dont l'ID joueur est vérifié côté serveur avant l'achat (Blood Strike, Free Fire serveur NA).
  const needsId = isBS || isFF;
  const idMax = isFF ? 15 : 20;
  const isApple = service.code === 'apple_gift_card';
  // Cartes cadeaux (Apple, Netflix, Nintendo) : pas d'e-mail ni d'identifiant, le code arrive dans « Mes Gift Codes ».
  const isGift = service.category === 'gift';
  // Services dont le stock fournisseur est suivi (synchronisation admin) : un pack sans stock connu est bloqué.
  const stocked = isApple || service.code === 'netflix_card_usd' || service.code === 'nintendo_eshop_usa';
  const root = document.createElement('div');
  root.className = 'nbo';
  document.body.append(root);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  let amount = '', conf = false, warn = false, busy = false, reqId = null, reqKey = '';
  let packs = null, packMode = false, packCode = '';
  let bsChecked = ''; // ID joueur vérifié (Blood Strike ou Free Fire) ; le serveur l'impose aussi à l'achat
  const close = () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; root.remove(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);

  root.innerHTML = `<div class="nbo-in">
    <button class="nbo-back" type="button" id="nboBack">← Retour aux services</button>
    <h1>${isGift ? esc(service.name) : `Recharger ${esc(service.name)}`}${service.auto ? '<span class="nbo-badge">Auto</span>' : ''}</h1>
    ${service.subtitle ? `<p class="nbo-sub">${esc(service.subtitle)}</p>` : ''}
    ${isApple ? '<div class="nbo-range" id="nboRange">—</div>' : '<div class="nbo-price" id="nboPrice">—</div>'}
    <div class="nbo-packs" id="nboPacks"><span class="nbo-loading">Chargement des packs…</span></div>
    ${isApple ? '<button type="button" class="nbo-clear" id="nboClear" hidden>EFFACER</button><hr class="nbo-sep"><div class="nbo-price hidden" id="nboPrice">—</div>' : ''}
    ${isApple ? '<div class="nbo-disclaimer">Carte en USD : utilisable uniquement avec un compte Apple configuré sur la région <strong>États-Unis</strong>. Vérifie la région de ton identifiant Apple avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}
    <div class="nbo-card">
      <label class="nbo-field" id="nboAmountField">Montant (HTG)<input id="nboAmount" inputmode="decimal" autocomplete="off" placeholder="1000"></label>
      ${!isGift ? `<label class="nbo-field"><span>${esc(cfg.label)}</span><input id="nboTarget" type="${cfg.mode}" maxlength="120" autocomplete="off" placeholder="${esc(cfg.placeholder)}"><p class="nbo-help">${esc(cfg.help)}</p></label>` : ''}
      <div class="nbo-vrow" id="nboVerify" hidden><button type="button" class="nbo-add" id="nboVerifyBtn">Vérifier l’ID</button><span class="nbo-vstat" id="nboVStat" role="status"></span></div>
      <label class="nbo-conf" id="nboConfBox"><input type="checkbox" id="nboConf"><span>${isApple ? 'Je confirme que mon identifiant Apple utilise la région États-Unis.' : 'Je confirme que ces informations sont correctes'}</span></label>
      <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">▣</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="nboBal">Solde : …</small></div><button type="button" class="nbo-add" id="nboAdd">+ Fonds</button></div>
      <div class="nbo-hint" id="nboHint" hidden role="status"></div>
      <button type="button" class="nbo-pay" id="nboPay">Acheter maintenant</button>
      <div class="nbo-msg" id="nboMsg" role="alert"></div>
      <p class="nbo-note">Ton solde n’est débité qu’après confirmation avec ton PIN. Remboursement automatique si la commande échoue.</p>
    </div>
    ${isApple ? '<details class="nbo-description"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Connecte-toi à ton compte Apple configuré sur la région États-Unis, puis utilise le code dans la section d’échange de cartes cadeaux de ton compte.</p></details>' : ''}
  </div>`;

  const $ = id => root.querySelector('#' + id);
  const msg = t => { $('nboMsg').textContent = t || ''; };
  const num = () => (AMOUNT_RE.test(amount) ? Number(amount) : NaN);
  const curPack = () => (packMode ? packs.find(p => p.code === packCode) || null : null);
  const price = () => (packMode ? (curPack() ? Number(curPack().price_htg) : NaN) : num());
  const cleanId = () => $('nboTarget')?.value.replace(/\s/g, '') || '';
  const vstat = (text, cls = '') => { const el = $('nboVStat'); el.className = 'nbo-vstat' + (cls ? ' ' + cls : ''); el.textContent = text; };

  function renderPacks() {
    const box = $('nboPacks');
    if (packMode) {
      box.className = 'nbo-packs grid';
      box.innerHTML = packs.map(p => { const appleLabel = String(p.label).match(/(\d+(?:\.\d+)?\s*USD)/i)?.[1] || p.label; const stockLabel = Number.isInteger(p.stock) ? (p.stock < 1 ? 'Rupture de stock' : `${p.stock} en stock`) : 'Stock indisponible'; const blocked = stocked && (!Number.isInteger(p.stock) || p.stock < 1); return `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack${packCode === p.code ? ' sel' : ''}" data-pack="${esc(p.code)}" ${blocked ? 'disabled' : ''}><span>${esc(isApple ? appleLabel : p.label)}</span><small>${esc(htg(p.price_htg))}</small></button>${stocked ? `<span class="nbo-stock">${stockLabel}</span>` : ''}</div>`; }).join('');
      $('nboAmountField').hidden = true;
    } else {
      box.className = 'nbo-packs';
      box.innerHTML = PRESETS.map(p => `<button type="button" class="nbo-pack" data-amt="${p}">${p} HTG</button>`).join('');
      $('nboAmountField').hidden = false;
    }
  }

  function paint() {
    const n = price(), bal = getBalance();
    if (isApple) {
      const prices = (packs || []).map(p => Number(p.price_htg)).filter(v => Number.isFinite(v) && v > 0);
      $('nboRange').textContent = prices.length ? `${htg(Math.min(...prices))} – ${htg(Math.max(...prices))}` : '—';
      $('nboPrice').textContent = curPack() ? htg(n) : '—';
      $('nboPrice').classList.toggle('hidden', !curPack());
      if ($('nboClear')) $('nboClear').hidden = !curPack();
    } else $('nboPrice').textContent = Number.isFinite(n) && n > 0 ? htg(n) : '—';
    root.querySelectorAll('[data-amt]').forEach(b => b.classList.toggle('sel', !packMode && Number(b.dataset.amt) === n));
    root.querySelectorAll('[data-pack]').forEach(b => b.classList.toggle('sel', packMode && b.dataset.pack === packCode));
    $('nboBal').textContent = bal == null ? 'Solde : indisponible' : `Solde : ${htg(bal)}`;
    const hint = $('nboHint');
    if (bal != null && Number.isFinite(n) && n > bal) { hint.textContent = `Solde insuffisant : il te manque ${htg(n - bal)}. Ajoute des fonds pour continuer.`; hint.hidden = false; }
    else hint.hidden = true;
    $('nboConfBox').classList.toggle('warn', warn && !conf);
    $('nboPay').disabled = busy || packs === null;
    $('nboPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
  }

  async function loadPacks() {
    try {
      const r = await api(auth, `/api/packs?service=${encodeURIComponent(service.code)}`);
      if (!r.data?.ok || !Array.isArray(r.data.packs)) {
        packs = null;
        packMode = false;
        msg(msgOf(r.data?.status || 'server_error'));
        paint();
        return;
      }
      packs = r.data.packs;
      packMode = packs.length > 0;
    } catch (error) {
      console.error('Packs Nova Boost non chargés :', error);
      // Fail closed: never fall back to free-form amount when the server catalogue failed.
      packs = null;
      packMode = false;
      msg(messageFor('server_error'));
      paint();
      return;
    }
    if (!$('nboPacks')) return;
    renderPacks();
    paint();
  }

  // Blood Strike / Free Fire : vérifie l'ID joueur côté serveur (le résultat est enregistré et autorise l'achat).
  async function verifyId() {
    const id = cleanId();
    if (!new RegExp(`^\\d{5,${idMax}}$`).test(id)) { bsChecked = ''; return vstat(`ID invalide : 5 à ${idMax} chiffres.`, 'ko'); }
    const btn = $('nboVerifyBtn');
    btn.disabled = true; vstat('Vérification…');
    try {
      const r = await api(auth, isFF ? '/api/freefire/validate' : '/api/bloodstrike/validate', { method: 'POST', body: { player_id: id } });
      const d = r.data || {};
      if (cleanId() !== id) return; // l'ID a changé pendant la vérification
      if (d.ok && d.status === 'valid') { bsChecked = id; vstat(`✓ Joueur trouvé : ${d.player_name}`, 'ok'); }
      else if (d.ok && d.status === 'invalid') { bsChecked = ''; vstat('Aucun joueur avec cet ID.', 'ko'); }
      else { bsChecked = ''; vstat(msgOf(d.ok ? 'unavailable' : (d.status === 'invalid_format' ? 'invalid_input' : d.status)), 'ko'); }
    } catch (error) {
      console.error('Vérification ID joueur :', error);
      bsChecked = ''; vstat(messageFor('server_error'), 'ko');
    } finally {
      btn.disabled = false;
    }
  }

  const recapHtml = order => `<div class="nbo-recap"><small>Service</small><b>${esc(service.name)}</b>${order.pack ? `<small>Pack</small><b>${esc(order.pack)}</b>` : ''}<small>Montant</small><b>${esc(htg(order.amount))}</b>${order.target ? `<small>${esc(cfg.label)}</small><b>${esc(order.target)}</b>` : ''}<small>Nouveau solde</small><b>${esc(htg(order.balance))}</b></div>`;

  function showDone(order) {
    $('nboPay').closest('.nbo-card').innerHTML = `<div class="nbo-done"><div class="nbo-check">✓</div><h2>Commande enregistrée</h2><p class="nbo-sub">Le montant a été débité de ton portefeuille. La livraison peut être en cours : suis son statut dans « Mes commandes ».</p>${recapHtml(order)}<button type="button" class="nbo-pay" id="nboClose">Terminer</button><button type="button" class="nbo-sec" id="nboAgain">Commander à nouveau</button></div>`;
    $('nboClose').onclick = close;
    $('nboAgain').onclick = () => { close(); openOrder({ auth, service, getBalance, onPaid, onAddFunds }); };
    root.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Carte cadeau : « en préparation », puis le code s'affiche dès que la commande est livrée (comme sur Cash Boost).
  function showPrep(order, orderId) {
    // Comme sur Cash Boost : on cache tout le haut de la page (fourchette de prix, packs, EFFACER, prix, avertissement, description).
    // Il ne reste que « Retour aux services », le titre et la carte de suivi.
    root.querySelectorAll('.nbo-in > :not(.nbo-back):not(h1):not(.nbo-card)').forEach(el => { el.hidden = true; });
    $('nboPay').closest('.nbo-card').innerHTML = `<div class="nbo-done" id="nboPrep"><div class="nbo-ready-mark" id="nboPrepIcon"><svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 17.5 24 8l16 9.5v17L24 44 8 34.5z"/><path d="M8 17.5 24 27l16-9.5M24 27v17M17 12l16 9.5"/><path d="m31 29 4 4 7-8"/></svg></div><h2 id="nboPrepTitle">Préparation de ta carte</h2><p class="nbo-sub" id="nboPrepText">Nous préparons actuellement ton code cadeau.</p><div class="nbo-steps" id="nboSteps"><div class="nbo-step done"><span class="nbo-step-dot">✓</span><span class="nbo-step-label">Paiement confirmé</span><span class="nbo-step-detail">Transaction validée</span><span class="nbo-step-state">Terminé</span></div><div class="nbo-step active"><span class="nbo-step-dot"></span><span class="nbo-step-label">Préparation</span><span class="nbo-step-detail">En cours de traitement</span><span class="nbo-step-state">En cours</span></div><div class="nbo-step pending"><span class="nbo-step-dot"></span><span class="nbo-step-label">Code disponible</span><span class="nbo-step-detail">En attente</span><span class="nbo-step-state">En attente</span></div></div><div id="nboCodes"></div></div>`;
    root.scrollTo({ top: 0, behavior: 'smooth' });
    if (orderId) waitForCode(orderId);
    else $('nboPrepText').textContent = 'Ta commande est enregistrée. Ton code apparaîtra dans « Mes Gift Codes » dès sa livraison.';
  }

  const setPrep = (title, text) => {
    if ($('nboPrepTitle') && title) $('nboPrepTitle').textContent = title;
    if ($('nboPrepText')) $('nboPrepText').textContent = text;
    const steps = $('nboSteps')?.querySelectorAll('.nbo-step');
    if (steps?.length === 3 && title === 'Ta carte est prête') {
      steps.forEach(step => { step.classList.remove('active','pending'); step.classList.add('done'); const dot = step.querySelector('.nbo-step-dot'); if (dot) dot.textContent = '✓'; const detail = step.querySelector('.nbo-step-detail'); if (detail) detail.textContent = 'Terminé'; const state = step.querySelector('.nbo-step-state'); if (state) state.textContent = 'Terminé'; });
      if ($('nboPrepIcon')) $('nboPrepIcon').innerHTML = '<svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="18"/><path d="m15 24 6 6 13-14"/></svg>';
    } else if (steps?.length === 3 && title === 'Commande non livrée') {
      steps[1].classList.remove('active'); steps[1].classList.add('pending');
      if ($('nboPrepIcon')) $('nboPrepIcon').textContent = '!';
    }
  };

  async function waitForCode(orderId) {
    for (let i = 0; i < POLL_MAX; i++) {
      await new Promise(r => setTimeout(r, POLL_MS));
      if (!root.isConnected) return; // page fermée : le code restera dans « Mes Gift Codes »
      let status = '';
      try {
        const r = await api(auth, '/api/orders?limit=20');
        status = (r.data?.items || []).find(o => o.id === orderId)?.status || '';
      } catch { continue; }
      if (DELIVERED.has(status)) return showCode(orderId);
      if (FAILED.has(status)) {
        setPrep('Commande non livrée', status === 'refunded' ? 'La carte n’a pas pu être livrée. Ton solde a été recrédité automatiquement.' : 'La commande n’a pas abouti. Consulte « Mes commandes ».');
        try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
        return;
      }
    }
    setPrep('', 'La livraison prend plus de temps que prévu. Pas d’inquiétude : ton code apparaîtra dans « Mes Gift Codes » dès sa livraison.');
  }

  async function showCode(orderId) {
    let entries = [], deliveredAt = '';
    try {
      const r = await api(auth, '/api/gift-codes');
      const items = r.data?.items || [];
      const latest = [...items].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
      const mine = items.find(g => g.order_id === orderId) || (items.every(g => !g.order_id) ? latest : null);
      entries = (Array.isArray(mine?.codes) ? mine.codes : []).map(c => String(typeof c === 'string' ? c : (c?.code || c?.pin || JSON.stringify(c))));
      deliveredAt = mine?.created_at || ''; // même date que celle affichée dans « Mes Gift Codes »
    } catch (error) { console.warn('Lecture du code échouée :', error); }
    try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
    if (!$('nboPrep')) return;
    if (!entries.length) { setPrep('Ta carte est livrée', 'Retrouve ton code dans « Mes Gift Codes ».'); return; }
    setPrep('Ta carte est prête', 'Ton code cadeau a été livré avec succès. Tu peux maintenant le récupérer.');
    const codeMarkup = entries.map((c, i) => `<div class="nbo-code-value">${esc(c)}</div><button type="button" class="nbo-copy" data-copy="${i}">▢ &nbsp; COPIER MON CODE</button>`).join('');
    $('nboCodes').innerHTML = `<div class="nbo-gift-ready"><div class="nbo-code-card"><div class="nbo-code-head">${esc(service.name.toUpperCase())} · USA</div><div style="font-size:30px;font-weight:850;text-align:center;padding:12px 0">${esc((curPack()?.label || '').match(/[0-9]+(?:\.[0-9]+)?\s*USD/i)?.[0] || curPack()?.label || '')}</div><div style="height:1px;background:#273449"></div><small style="color:#aeb4c2;font-weight:700">TON CODE CADEAU</small>${codeMarkup}</div><div class="nbo-delivery-row"><span>Service</span><strong>${esc(service.name)}</strong></div><div class="nbo-delivery-row"><span>Montant payé</span><strong>${esc(htg(order.amount))}</strong></div><div class="nbo-delivery-row"><span>Statut</span><strong class="success">Livrée</strong></div><button type="button" class="nbo-finish" id="nboFinish">TERMINER</button><p class="nbo-note">Ton code reste accessible dans « Mes Gift Codes ».</p></div>`;
    $('nboFinish').onclick = close;
    $('nboCodes').onclick = async e => {
      const b = e.target.closest('[data-copy]');
      if (!b) return;
      try { await navigator.clipboard.writeText(entries[Number(b.dataset.copy)]); b.textContent = 'Copié'; }
      catch { b.textContent = 'Copie impossible'; }
    };
  }

  async function pay() {
    if (busy || packs === null) return;
    const target = isGift ? '' : (needsId ? cleanId() : $('nboTarget').value.trim()), n = price(), pk = curPack();
    if (packMode && !pk) return msg('Choisis un pack.');
    if (!Number.isFinite(n) || n <= 0) return msg('Montant invalide (2 décimales maximum).');
    if (!isGift && !target) return msg(`${cfg.label} requis.`);
    if (needsId && bsChecked !== target) return msg('Vérifie ton ID joueur avant de payer.');
    const bal = getBalance();
    if (bal != null && n > bal) return msg('Solde insuffisant. Ajoute des fonds dans ton portefeuille.');
    if (!conf) { warn = true; msg(''); paint(); try { navigator.vibrate?.(60); } catch { /* sans effet */ } $('nboConfBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const a = await authorizePurchase(auth, `${pk ? `${service.name} · ${pk.label}` : service.name} · ${htg(n)}`);
      if (a.error !== undefined) return msg(a.error);
      // Même requête rejouée = même request_id (idempotence côté serveur) ; nouvelle saisie = nouvel identifiant.
      const key = `${service.code}|${pk ? `pack:${pk.code}` : amount}|${target}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const body = { request_id: reqId, service_code: service.code, target: isGift ? {} : (needsId ? { player_id: target } : { account: target }), pin_authorization: a.authorization };
      if (pk) body.pack_code = pk.code; else body.amount_htg = amount;
      const buy = await api(auth, '/api/purchase', { method: 'POST', body });
      if (!buy.data?.ok) return msg(msgOf(buy.data?.status));
      reqId = null;
      const done = { amount: n, target, balance: buy.data.balance_usd, pack: pk?.label || '' };
      if (isGift) showPrep(done, buy.data.order_id); else showDone(done);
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
  if ($('nboClear')) $('nboClear').onclick = () => { packCode = ''; msg(''); paint(); };
  $('nboAdd').onclick = () => { close(); onAddFunds(); };
  $('nboPacks').onclick = e => {
    const p = e.target.closest('[data-pack]');
    if (p && !p.disabled) { packCode = p.dataset.pack; msg(''); paint(); return; }
    const b = e.target.closest('[data-amt]');
    if (!b) return;
    amount = b.dataset.amt; $('nboAmount').value = amount; msg(''); paint();
  };
  $('nboAmount').addEventListener('input', e => { amount = e.target.value.trim().replace(',', '.'); msg(''); paint(); });
  $('nboConf').addEventListener('change', e => { conf = e.target.checked; warn = false; paint(); });
  if (!isGift) $('nboTarget').addEventListener('input', () => { msg(''); if (needsId && cleanId() !== bsChecked) { bsChecked = ''; vstat(''); } });
  if (needsId) {
    $('nboVerify').hidden = false;
    $('nboVerifyBtn').onclick = verifyId;
  }
  $('nboPay').onclick = pay;
  paint();
  loadPacks();
}
