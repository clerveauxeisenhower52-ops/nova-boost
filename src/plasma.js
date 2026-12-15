// Page de commande Plasma One, Pocket Option, Binance USDT et Karta (même parcours que « Plasma One — Traitement Automatisé » de Cash Boost) :
// le client choisit un nombre d'USDT, colle son adresse BNB Smart Chain (BEP20, 0x…), paie avec son solde HTG
// et confirme l'achat. Les USDT partent automatiquement depuis le wallet du site (voir src/payout.js).
// Le prix est recalculé par le serveur : (USDT + frais) × taux, arrondi à la gourde supérieure ; frais = pourcentage du montant,
// avec un minimum en USDT si le service en a un (min_fee_usdt), et un pourcentage réduit à partir d'un montant
// (tier_from_usdt, tier_fee_pct), puis un second palier (tier2_from_usdt, tier2_fee_pct) pour les plus grosses commandes.
// Le montant affiché ici n'est qu'une indication.
// Une adresse en majuscules et minuscules mélangées est contrôlée (somme de contrôle EIP-55) pour repérer une faute de frappe.
// Adresses déjà utilisées : sous le champ, les adresses de tes commandes réussies de ce service (5 au plus, la plus
// récente d'abord), lues dans « Mes commandes » (nova_my_orders, champ usdt_address). Un toucher remplit le champ.
// Karta : même page, mais livraison MANUELLE comme sur Cash Boost (5 min à 2 h) : pas de badge « Auto », pas de suivi
// de l'envoi ; la commande reste « En attente » jusqu'à ce que l'équipe envoie les USDT (voir migration 0048, auto_send).
import { keccak_256 } from '@noble/hashes/sha3';
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, ensurePin, authorizePurchase, openPage, BAL_EVENT, CLOSE_EVENT } from './order.js';

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const USDT_RE = /^\d{1,4}(\.\d{1,2})?$/;
const POLL_MS = 5000;
const POLL_MAX_MS = 30 * 60 * 1000;

const MSG = {
  invalid_address: 'Adresse invalide : elle doit commencer par 0x et contenir 42 caractères.',
  address_mismatch: 'Les deux adresses ne sont pas identiques.',
  amount_out_of_range: 'Nombre d’USDT hors limites.',
  service_unavailable: 'Ce service est indisponible pour le moment.'
};
const msgOf = code => MSG[code] || messageFor(code);

// Où trouver l'adresse de réception, selon le service (aide sous le champ d'adresse).
const HOW = {
  binance_usdt: 'Dans l’application Binance : Portefeuille › Dépôt › USDT, choisis le réseau BNB Smart Chain (BEP20), puis copie l’adresse.',
  karta: 'Dans l’application Karta, ouvre la réception d’USDT, choisis le réseau BNB Smart Chain (BEP20), puis copie l’adresse (elle commence par 0x).'
};
// Services livrés à la main par l'équipe (pas d'envoi automatique).
const MANUAL = new Set(['karta']);
const HOW_DEFAULT = 'Copie l’adresse de réception USDT depuis ton wallet, réseau BNB Smart Chain (BEP20).';
// Même icône de portefeuille que les autres pages de commande (order.js).
const WALLET_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16.5" cy="14" r="1.2"/></svg>';

const CSS = `
.nbp-rate{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:14px 16px;border-radius:14px;background:#0d2a30;border:1px solid #1f5b66;color:#5fe0c8;font-weight:800;font-size:15px}
.nbp-rate span:first-child{letter-spacing:.02em}
.nbp-recap{display:grid;gap:8px;padding:14px 16px;border-radius:14px;background:#0d2a30;border:1px solid #1f5b66;font-size:15px}
.nbp-recap div{display:flex;justify-content:space-between;gap:10px}
.nbp-recap span{color:#c9d3df}
.nbp-recap b{font-weight:700;text-align:right}
.nbp-recap .tot{border-top:1px solid #1f5b66;padding-top:10px;margin-top:2px;font-size:14px;gap:8px}
.nbp-recap .tot span{color:#f8f8fb;font-weight:800;white-space:nowrap}
.nbp-recap .tot b{color:#f8f8fb;min-width:0}
.nbp-recap .tot b i{font-style:normal;white-space:nowrap}
.nbp-qty{position:relative}
.nbp-qty input{width:100%;box-sizing:border-box;padding-right:86px}
.nbp-badge{position:absolute;right:8px;top:50%;transform:translateY(-50%);padding:6px 12px;border-radius:999px;background:#2b2410;border:1px solid #6b5a2a;color:#f3c84b;font-size:13px;font-weight:800;letter-spacing:.03em;pointer-events:none}
.nbp-addr{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px!important;letter-spacing:0}
.nbp-net{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:#2b2410;color:#f3c84b;font-size:12px;font-weight:700;margin:2px 0 10px}
.nbp-warn{padding:10px 12px;border-radius:12px;background:#2a1a12;border:1px solid #5a3a22;color:#ffcf9d;font-size:13px;line-height:1.45;margin:8px 0}
.nbp-tx{word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.nbp-scan-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;margin-top:9px;padding:10px 13px;border:1px solid #355a86;border-radius:11px;background:#14243b;color:#dbeafe;font:600 13px Inter,system-ui,sans-serif;cursor:pointer}
.nbp-scan-btn:disabled{opacity:.5;cursor:not-allowed}
.nbp-scan-overlay{position:fixed;inset:0;z-index:10050;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(3,7,15,.94)}
.nbp-scan-panel{width:min(100%,440px);padding:16px;border:1px solid #355078;border-radius:18px;background:#101a2b;color:#f5f7fb;box-shadow:0 20px 70px #0009}
.nbp-scan-panel h2{margin:0 0 8px;font-size:18px}
.nbp-scan-panel p{margin:0 0 12px;color:#b9c5d6;font-size:13px;line-height:1.45}
.nbp-scan-video{display:block;width:100%;max-height:55vh;aspect-ratio:4/3;object-fit:cover;border-radius:12px;background:#05080e}
.nbp-scan-actions{display:flex;gap:9px;margin-top:12px}
.nbp-scan-actions button{flex:1;padding:12px;border:1px solid #355078;border-radius:10px;background:#182a43;color:#fff;font-weight:700}
.nbp-scan-actions button:last-child{background:#26384f}
.nbp-scan-status{min-height:20px;margin-top:9px!important;color:#79ddc5!important}
.nbp-saved{margin:10px 0 0}
.nbp-saved small{display:block;color:#aeb4c2;font-size:12px;margin-bottom:7px}
.nbp-saved div{display:flex;flex-wrap:wrap;gap:7px}
.nbp-saved button{display:inline-flex;align-items:center;gap:6px;border:1px solid #304363;border-radius:999px;background:#111a2b;color:#dbeafe;padding:8px 12px;font:600 13px ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;-webkit-tap-highlight-color:transparent}
.nbp-saved button.on{border-color:#19c6e6;background:#0d2a30;color:#5fe0c8}
.nbp-saved button i{font-style:normal;font-size:11px;font-family:Inter,system-ui,sans-serif;color:#8d96a8}
`;

// Somme de contrôle EIP-55 : vraie si l'adresse est toute en minuscules / majuscules, ou si sa casse est correcte.
export function addressChecksumOk(addr) {
  if (!ADDR_RE.test(addr)) return false;
  const a = addr.slice(2);
  if (a === a.toLowerCase() || a === a.toUpperCase()) return true;
  const h = Array.from(keccak_256(new TextEncoder().encode(a.toLowerCase())), b => b.toString(16).padStart(2, '0')).join('');
  for (let i = 0; i < 40; i++) {
    const c = a[i];
    if (/[a-f]/.test(c) && parseInt(h[i], 16) >= 8) return false;
    if (/[A-F]/.test(c) && parseInt(h[i], 16) < 8) return false;
  }
  return true;
}

export function openPlasma({ auth, service, getBalance, onPaid, onAddFunds }) {
  injectStyle();
  if (!document.getElementById('nbp-style')) {
    const s = document.createElement('style'); s.id = 'nbp-style'; s.textContent = CSS; document.head.append(s);
  }
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);
  let cfg = null, usdt = '', conf = false, warn = false, busy = false, reqId = null, reqKey = '';
  const how = HOW[service.code] || HOW_DEFAULT;
  const manual = MANUAL.has(service.code);
  let scanStream = null, scanFrame = 0, scanOverlay = null, scanBusy = false;
  const stopScan = () => {
    if (scanFrame) cancelAnimationFrame(scanFrame);
    scanFrame = 0; scanBusy = false;
    if (scanStream) scanStream.getTracks().forEach(track => track.stop());
    scanStream = null;
    scanOverlay?.remove(); scanOverlay = null;
  };
  const close = () => { stopScan(); document.removeEventListener('keydown', onKey); window.removeEventListener(BAL_EVENT, onBal); window.removeEventListener(CLOSE_EVENT, close); leave(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);
  // Solde chargé (ou rechargé) après l'ouverture de la page : on met l'affichage à jour.
  const onBal = () => { if ($('nboPay')) paint(); };
  window.addEventListener(BAL_EVENT, onBal);
  window.addEventListener(CLOSE_EVENT, close);

  root.innerHTML = `<div class="nbo-in">
    <button class="nbo-back" type="button" id="nboBack">← Retour aux services</button>
    <h1>${esc(service.name)}${manual ? '' : '<span class="nbo-badge">Auto</span>'}</h1>
    <div class="nbo-card">
      <div class="nbp-rate"><span>TAUX EN DIRECT</span><span id="nbpRate">Chargement…</span></div>
      <label class="nbo-field"><span>Entrer le nombre d’USDT</span><div class="nbp-qty"><input id="nbpUsdt" inputmode="decimal" autocomplete="off" placeholder="Nombre d’USDT"><span class="nbp-badge">USDT</span></div><p class="nbo-help" id="nbpLimits"></p></label>
      <label class="nbo-field"><span>Adresse USDT (BNB Smart Chain · BEP20)</span><input id="nbpAddr" class="nbp-addr" type="text" maxlength="42" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x..."><p class="nbo-help" id="nbpHelp">${esc(how)}</p></label>
      <button type="button" class="nbp-scan-btn" id="nbpScan" aria-label="Scanner le QR Code du portefeuille">▦ Scanner un QR Code</button>
      <div class="nbp-saved" id="nbpSaved" hidden><small>Adresses déjà utilisées</small><div id="nbpSavedList"></div></div>
      <div class="nbp-recap" id="nbpRecap" hidden><div><span>Montant demandé</span><b id="nbpAsk"></b></div><div><span id="nbpFeeLabel">Frais</span><b id="nbpFee"></b></div><div class="tot"><span>Total à payer</span><b><i id="nbpTotU"></i> · <i id="nbpTotal"></i></b></div></div>
      <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">${WALLET_ICON}</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="nboBal">Solde : …</small></div><button type="button" class="nbo-add" id="nboAdd">+ Fonds</button></div>
      <div class="nbo-hint" id="nboHint" hidden role="status"></div>
      <label class="nbo-conf" id="nboConfBox"><input type="checkbox" id="nboConf"><span>Je confirme que cette adresse BNB Smart Chain (BEP20) est correcte et qu’elle m’appartient.</span></label>
      <div class="nbp-warn">Un envoi sur une mauvaise adresse ou sur un autre réseau (TRON, Ethereum…) est perdu et ne peut pas être annulé.</div>
      <button type="button" class="nbo-pay" id="nboPay">Acheter maintenant</button>
      <div class="nbo-msg" id="nboMsg" role="alert"></div>
      <p class="nbo-note">${manual ? 'Livraison en 5 min à 2 h. Ton solde est débité dès que tu touches « Acheter maintenant ». Si l’envoi est impossible, ton solde est remboursé.' : 'Ton solde est débité dès que tu touches « Acheter maintenant ». Remboursement automatique si l’envoi échoue.'}</p>
    </div>
  </div>`;

  const $ = id => root.querySelector('#' + id);
  const msg = t => { $('nboMsg').textContent = t || ''; };
  const addr = () => $('nbpAddr').value.trim();
  const qty = () => (USDT_RE.test(usdt) ? Number(usdt) : NaN);
  const inRange = q => cfg && Number.isFinite(q) && q >= Number(cfg.min_usdt) && q <= Number(cfg.max_usdt);
  // Pourcentage de frais pour la quantité saisie : réduit à partir de tier_from_usdt, puis de tier2_from_usdt.
  const feePct = () => {
    const q = qty(), t2 = Number(cfg?.tier2_from_usdt || 0), t1 = Number(cfg?.tier_from_usdt || 0);
    if (t2 > 0 && cfg?.tier2_fee_pct != null && q >= t2) return Number(cfg.tier2_fee_pct);
    if (t1 > 0 && cfg?.tier_fee_pct != null && q >= t1) return Number(cfg.tier_fee_pct);
    return Number(cfg?.fee_pct || 0);
  };
  const minFee = () => Number(cfg?.min_fee_usdt || 0);
  // Le minimum de frais s'applique quand le pourcentage donne moins (calcul en centimes, comme le serveur).
  const usesMin = () => { const q = Math.round(qty() * 100), m = Math.round(minFee() * 100); return m > 0 && q * Math.round(feePct() * 100) < m * 10000; };
  // Même calcul que le serveur : (USDT + frais) × taux, arrondi à la gourde supérieure (total sans centimes).
  // Calcul en entiers (centimes d'USDT, centimes de HTG, centièmes de %) pour éviter les erreurs d'arrondi.
  const price = () => {
    if (!cfg || !Number.isFinite(qty())) return NaN;
    const q = Math.round(qty() * 100), r = Math.round(Number(cfg.rate_htg) * 100), f = Math.round(feePct() * 100);
    if (usesMin()) { const num = (q + Math.round(minFee() * 100)) * r, den = 10000; return Math.floor((num + den - 1) / den); }
    const num = q * r * (10000 + f), den = 100000000;
    return Math.floor((num + den - 1) / den);
  };
  const whole = v => `${Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} HTG`;
  const usd = v => `${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`;
  const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const addrOk = () => ADDR_RE.test(addr()) && addressChecksumOk(addr()) && !/^0x0{40}$/i.test(addr());

  function paint() {
    const n = price(), bal = getBalance(), q = qty();
    // Taux en direct en haut ; récapitulatif (montant, frais, total) dès qu'une quantité est saisie, comme Cash Boost.
    if (cfg) {
      $('nbpRate').textContent = `1 USDT = ${Number(cfg.rate_htg).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} HTG`;
      const lim = $('nbpLimits'), off = usdt !== '' && !inRange(q);
      lim.className = 'nbo-help' + (off ? ' ko' : '');
      lim.textContent = `${off ? 'Quantité hors limites : ' : ''}${Number(cfg.max_usdt) >= 9999 ? `minimum ${Number(cfg.min_usdt)} USDT` : `de ${Number(cfg.min_usdt)} à ${Number(cfg.max_usdt)} USDT`} par commande (2 décimales au plus).`;
    }
    const showRecap = Number.isFinite(n) && n > 0;
    $('nbpRecap').hidden = !showRecap;
    if (showRecap) {
      const min = usesMin(), fee = min ? minFee() : Math.round(q * feePct()) / 100;
      $('nbpAsk').textContent = usd(q);
      $('nbpFeeLabel').textContent = min ? 'Frais (minimum)' : `Frais (${feePct().toLocaleString('fr-FR')} %)`;
      $('nbpFee').textContent = usd(fee);
      $('nbpTotU').textContent = usd(Math.round((q + fee) * 100) / 100);
      $('nbpTotal').textContent = whole(n);
    }
    $('nboBal').textContent = bal === undefined ? 'Solde : …' : bal == null ? 'Solde : indisponible' : `Solde : ${htg(bal)}`;
    const hint = $('nboHint');
    if (bal != null && Number.isFinite(n) && n > bal) { hint.textContent = `Solde insuffisant : il te manque ${htg(n - bal)}. Ajoute des fonds pour continuer.`; hint.hidden = false; }
    else hint.hidden = true;
    const a = addr(), help = $('nbpHelp'), in1 = $('nbpAddr');
    in1.classList.toggle('bad', a.length > 0 && !addrOk());
    in1.classList.toggle('good', addrOk());
    if (a.length > 0 && !ADDR_RE.test(a)) { help.className = 'nbo-help ko'; help.textContent = 'Adresse invalide : 0x suivi de 40 caractères (chiffres et lettres a à f).'; }
    else if (a.length > 0 && !addrOk()) { help.className = 'nbo-help ko'; help.textContent = 'Cette adresse contient une faute de frappe (somme de contrôle incorrecte). Copie-la à nouveau depuis ton wallet.'; }
    else if (addrOk()) { help.className = 'nbo-help ok'; help.textContent = `✓ Adresse valide : ${short(a)}. Vérifie qu’elle correspond bien à ton wallet.`; }
    else { help.className = 'nbo-help'; help.textContent = how; }
    $('nboConfBox').classList.toggle('warn', warn && !conf);
    root.querySelectorAll('#nbpSavedList button').forEach(b => b.classList.toggle('on', b.dataset.addr.toLowerCase() === a.toLowerCase()));
    $('nboPay').disabled = busy || !cfg || !inRange(q) || !addrOk();
    $('nboPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
  }

  function qrAddress(value) {
    const raw = String(value || '').trim();
    const plain = raw.match(/^0x[0-9a-fA-F]{40}$/);
    if (plain) return { address: plain[0], chain: 56 };
    // Format EIP-681 couramment utilisé par les wallets : ethereum:0x...@56
    const uri = raw.match(/^ethereum:(0x[0-9a-fA-F]{40})(?:@(\\d+))?(?:\\?.*)?$/i);
    if (uri) return { address: uri[1], chain: uri[2] ? Number(uri[2]) : 56 };
    return null;
  }

  async function startScan() {
    if (scanStream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      msg('La caméra nécessite un navigateur compatible et une connexion HTTPS.');
      return;
    }
    if (!('BarcodeDetector' in window)) {
      msg('Le scanner QR natif n’est pas disponible dans ce navigateur. Utilise Chrome à jour ou colle ton adresse manuellement.');
      return;
    }
    try {
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      scanOverlay = document.createElement('div');
      scanOverlay.className = 'nbp-scan-overlay';
      scanOverlay.innerHTML = `<section class="nbp-scan-panel" role="dialog" aria-modal="true" aria-label="Scanner une adresse USDT">
        <h2>Scanner ton portefeuille</h2>
        <p>Place le QR Code de réception USDT devant la caméra. Vérifie que le réseau est BNB Smart Chain (BEP20).</p>
        <video class="nbp-scan-video" id="nbpScanVideo" autoplay muted playsinline></video>
        <p class="nbp-scan-status" id="nbpScanStatus" role="status">Demande d’accès à la caméra…</p>
        <div class="nbp-scan-actions"><button type="button" id="nbpScanClose">Fermer</button></div>
      </section>`;
      root.append(scanOverlay);
      scanOverlay.querySelector('#nbpScanClose').onclick = stopScan;
      scanStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      const video = scanOverlay.querySelector('#nbpScanVideo');
      video.srcObject = scanStream;
      await video.play();
      scanOverlay.querySelector('#nbpScanStatus').textContent = 'Caméra active. Aligne le QR Code dans le cadre.';
      const scan = async () => {
        if (!scanStream || !video.isConnected || scanBusy) return;
        scanBusy = true;
        try {
          const codes = await detector.detect(video);
          for (const code of codes) {
            const decoded = qrAddress(code.rawValue);
            if (!decoded) {
              scanOverlay.querySelector('#nbpScanStatus').textContent = 'QR Code non reconnu. Scanne une adresse de wallet compatible.';
              continue;
            }
            if (decoded.chain !== 56) {
              scanOverlay.querySelector('#nbpScanStatus').textContent = 'Mauvais réseau : ce QR Code ne précise pas BNB Smart Chain (chain ID 56).';
              continue;
            }
            if (!addressChecksumOk(decoded.address) || /^0x0{40}$/i.test(decoded.address)) {
              scanOverlay.querySelector('#nbpScanStatus').textContent = 'Adresse invalide. Essaie un autre QR Code.';
              continue;
            }
            $('nbpAddr').value = decoded.address;
            msg('');
            stopScan();
            paint();
            $('nbpAddr').focus();
            return;
          }
        } catch (error) {
          console.warn('Lecture du QR Code impossible :', error);
        } finally {
          scanBusy = false;
        }
        if (scanStream) scanFrame = requestAnimationFrame(scan);
      };
      scanFrame = requestAnimationFrame(scan);
    } catch (error) {
      stopScan();
      console.warn('Accès caméra refusé ou indisponible :', error);
      msg(error?.name === 'NotAllowedError'
        ? 'Autorise l’accès à la caméra dans ton navigateur pour scanner le QR Code.'
        : 'Impossible d’ouvrir la caméra. Vérifie ses autorisations puis réessaie.');
    }
  }

  async function loadConfig() {
    try {
      const r = await api(auth, `/api/payout/config?service=${encodeURIComponent(service.code)}`);
      if (!r.data?.ok) { $('nbpRate').textContent = msgOf(r.data?.status || 'server_error'); return; }
      cfg = r.data;
    } catch (error) {
      console.error('Taux Plasma One non chargé :', error);
      $('nbpRate').textContent = messageFor('server_error');
      return;
    }
    if (root.isConnected) paint();
  }

  // Adresses des commandes réussies de ce service, sans doublon (même adresse écrite en majuscules ou minuscules).
  async function loadSaved() {
    let items = [];
    try { items = (await api(auth, '/api/orders?limit=100')).data?.items || []; } catch { return; }
    const seen = new Set(), list = [];
    for (const o of items) {
      const a = String(o.usdt_address || '');
      if (o.service_code !== service.code || !ADDR_RE.test(a) || !addressChecksumOk(a) || seen.has(a.toLowerCase())) continue;
      seen.add(a.toLowerCase()); list.push({ a, when: o.created_at });
      if (list.length === 5) break;
    }
    const box = $('nbpSaved');
    if (!box || !list.length) return;
    const day = d => { try { return new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); } catch { return ''; } };
    $('nbpSavedList').innerHTML = list.map(x => `<button type="button" data-addr="${esc(x.a)}" aria-label="Utiliser l’adresse ${esc(x.a)}">${esc(short(x.a))}<i>${esc(day(x.when))}</i></button>`).join('');
    $('nbpSavedList').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { $('nbpAddr').value = b.dataset.addr; msg(''); paint(); }));
    box.hidden = false;
    paint();
  }

  function showDelivery(order, orderId) {
    root.querySelectorAll('.nbo-in > :not(.nbo-back):not(h1):not(.nbo-card)').forEach(el => { el.hidden = true; });
    const card = $('nboPay').closest('.nbo-card');
    const ref = String(orderId || '').replace(/-/g, '').slice(0, 8).toUpperCase() || '—';
    const fiche = (cls, extra = '') => `<div class="nbo-ffcard ${cls}" style="text-align:left"><small>Montant</small><b>${esc(Number(order.usdt).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))} USDT</b><small>Adresse (BNB Smart Chain)</small><b>${esc(short(order.address))}</b><small>Numéro de commande</small><b>${esc(ref)}</b>${extra}</div>`;
    const view = (kind, text, tx) => {
      if (!card.isConnected) return;
      if (kind === 'received') card.innerHTML = `<div class="nbo-done"><div class="nbo-check">✓</div><h2>USDT envoyés</h2><p class="nbo-sub">Les USDT sont arrivés sur ton adresse.</p>${fiche('ok', tx ? `<small>Transaction</small><a class="nbp-tx" href="https://bscscan.com/tx/${esc(tx)}" target="_blank" rel="noopener">${esc(tx)}</a>` : '')}<button type="button" class="nbo-pay" id="nboOrders">Voir mes commandes</button><button type="button" class="nbo-sec" id="nboAgain">Commander à nouveau</button></div>`;
      else if (kind === 'failed') card.innerHTML = `<div class="nbo-done"><div class="nbo-check" style="background:#ff5a5f">!</div><h2>Envoi non effectué</h2><div class="nbo-ffcard err">${esc(text)}</div><small class="nbo-help">Commande : ${esc(ref)}</small><button type="button" class="nbo-pay" id="nboOrders">Voir mes commandes</button></div>`;
      else card.innerHTML = `<div class="nbo-done"><div class="nbo-wait" role="status" aria-label="Envoi en cours"></div><h2>Commande confirmée</h2><p class="nbo-sub">${esc(text || 'Ton portefeuille a été débité. L’envoi des USDT est en cours. Cette page se met à jour toute seule.')}</p>${fiche('load')}<button type="button" class="nbo-pay" id="nboOrders">Voir mes commandes</button></div>`;
      $('nboOrders').onclick = () => { close(); document.querySelector('.navitem[data-tab="orders"]')?.click(); };
      const again = $('nboAgain');
      if (again) again.onclick = () => { close(); openPlasma({ auth, service, getBalance, onPaid, onAddFunds }); };
    };
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // Livraison manuelle : rien à suivre ici, l'équipe envoie les USDT puis la commande passe en « Terminée ».
    if (manual) { view('pending', 'Ton portefeuille a été débité. Les USDT seront envoyés sur ton adresse en 5 min à 2 h. Tu peux suivre ta commande dans « Voir mes commandes ».'); return; }
    view('pending');
    (async () => {
      const started = Date.now();
      while (Date.now() - started < POLL_MAX_MS) {
        await new Promise(r => setTimeout(r, POLL_MS));
        if (!root.isConnected) return;
        let d = {};
        try { d = (await api(auth, `/api/payout/status?order=${encodeURIComponent(orderId)}`)).data || {}; } catch { continue; }
        if (!d.ok) continue;
        if (d.payout_status === 'confirmed') { view('received', '', d.tx_hash); try { await onPaid(); } catch { /* sans effet */ } return; }
        if (d.order_status === 'refunded' || d.payout_status === 'failed') {
          view('failed', 'Les USDT n’ont pas pu être envoyés. Ton solde a été recrédité automatiquement.');
          try { await onPaid(); } catch { /* sans effet */ }
          return;
        }
      }
      view('pending', 'L’envoi prend plus de temps que prévu. Tu peux suivre ta commande dans « Voir mes commandes ».');
    })();
  }

  async function pay() {
    if (busy || !cfg) return;
    const q = qty(), n = price(), a = addr();
    if (!inRange(q)) return msg(Number(cfg.max_usdt) >= 9999 ? `Minimum ${Number(cfg.min_usdt)} USDT (2 décimales au plus).` : `Choisis entre ${Number(cfg.min_usdt)} et ${Number(cfg.max_usdt)} USDT (2 décimales au plus).`);
    if (!addrOk()) return msg(msgOf('invalid_address'));
    const bal = getBalance();
    if (bal != null && n > bal) return msg('Solde insuffisant. Ajoute des fonds dans ton portefeuille.');
    if (!conf) { warn = true; msg('⚠ Coche la case de confirmation avant d’acheter.'); paint(); try { navigator.vibrate?.(60); } catch { /* sans effet */ } $('nboConfBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const au = await authorizePurchase(auth, `${service.name} · ${q} USDT vers ${short(a)} · ${whole(n)}`);
      if (au.error !== undefined) return msg(au.error);
      const key = `${service.code}|${q}|${a.toLowerCase()}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const buy = await api(auth, '/api/purchase', { method: 'POST', body: {
        request_id: reqId, service_code: service.code, amount_htg: n.toFixed(2),
        target: { address: a, address_confirm: a, usdt: String(q) }, pin_authorization: au.authorization
      } });
      if (!buy.data?.ok) return msg(msgOf(buy.data?.status));
      reqId = null;
      showDelivery({ usdt: q, address: a }, buy.data.order_id);
      try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
    } catch (error) {
      console.error('Commande Plasma One :', error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      if ($('nboPay')) paint();
    }
  }

  $('nbpScan').onclick = startScan;
  $('nboBack').onclick = close;
  $('nboAdd').onclick = () => { close(); onAddFunds(); };
  $('nbpUsdt').addEventListener('input', e => { usdt = e.target.value.trim().replace(',', '.'); msg(''); paint(); });
  $('nbpAddr').addEventListener('input', () => { msg(''); paint(); });
  $('nboConf').addEventListener('change', e => { conf = e.target.checked; warn = false; msg(''); paint(); });
  $('nboPay').onclick = pay;
  paint();
  loadConfig();
  loadSaved();
}
