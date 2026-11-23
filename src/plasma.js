// Page de commande Plasma One (même parcours que « Plasma One — Traitement Automatisé » de Cash Boost) :
// le client choisit un nombre d'USDT, colle deux fois son adresse BNB Smart Chain (BEP20, 0x…), paie avec son solde HTG
// et confirme avec son PIN. Les USDT partent automatiquement depuis le wallet du site (voir src/payout.js).
// Le prix est recalculé par le serveur (USDT × taux × (1 + frais)) : le montant affiché ici n'est qu'une indication.
// Une adresse en majuscules et minuscules mélangées est contrôlée (somme de contrôle EIP-55) pour repérer une faute de frappe.
import { keccak_256 } from '@noble/hashes/sha3';
import { api, esc, htg, messageFor } from './live.js';
import { injectStyle, ensurePin, authorizePurchase } from './order.js';

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const USDT_RE = /^\d{1,4}(\.\d{1,2})?$/;
const POLL_MS = 5000;
const POLL_MAX_MS = 30 * 60 * 1000;

const MSG = {
  invalid_address: 'Adresse invalide : elle doit commencer par 0x et contenir 42 caractères.',
  address_mismatch: 'Les deux adresses ne sont pas identiques.',
  amount_out_of_range: 'Nombre d’USDT hors limites.',
  service_unavailable: 'Plasma One est indisponible pour le moment.'
};
const msgOf = code => MSG[code] || messageFor(code);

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
  root.className = 'nbo nbo-scroll';
  document.body.append(root);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  let cfg = null, usdt = '', conf = false, warn = false, busy = false, reqId = null, reqKey = '';
  const close = () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; root.remove(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);

  root.innerHTML = `<div class="nbo-in">
    <button class="nbo-back" type="button" id="nboBack">← Retour aux services</button>
    <h1>${esc(service.name)}<span class="nbo-badge">Auto</span></h1>
    <div class="nbo-card">
      <div class="nbp-rate"><span>TAUX EN DIRECT</span><span id="nbpRate">Chargement…</span></div>
      <label class="nbo-field"><span>Entrer le nombre d’USDT</span><div class="nbp-qty"><input id="nbpUsdt" inputmode="decimal" autocomplete="off" placeholder="Nombre d’USDT"><span class="nbp-badge">USDT</span></div><p class="nbo-help" id="nbpLimits"></p></label>
      <label class="nbo-field"><span>Adresse USDT (BNB Smart Chain · BEP20)</span><input id="nbpAddr" class="nbp-addr" type="text" maxlength="42" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x..."></label>
      <label class="nbo-field"><span>Confirme ton adresse</span><input id="nbpAddr2" class="nbp-addr" type="text" maxlength="42" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Colle-la une deuxième fois"><p class="nbo-help" id="nbpHelp">Copie l’adresse de réception USDT depuis ton wallet, réseau BNB Smart Chain (BEP20).</p></label>
      <div class="nbp-recap" id="nbpRecap" hidden><div><span>Montant demandé</span><b id="nbpAsk"></b></div><div><span id="nbpFeeLabel">Frais</span><b id="nbpFee"></b></div><div class="tot"><span>Total à payer</span><b><i id="nbpTotU"></i> · <i id="nbpTotal"></i></b></div></div>
      <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">◈</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="nboBal">Solde : …</small></div><button type="button" class="nbo-add" id="nboAdd">+ Fonds</button></div>
      <div class="nbo-hint" id="nboHint" hidden role="status"></div>
      <label class="nbo-conf" id="nboConfBox"><input type="checkbox" id="nboConf"><span>Je confirme que cette adresse BNB Smart Chain (BEP20) est correcte et qu’elle m’appartient.</span></label>
      <div class="nbp-warn">Un envoi sur une mauvaise adresse ou sur un autre réseau (TRON, Ethereum…) est perdu et ne peut pas être annulé.</div>
      <button type="button" class="nbo-pay" id="nboPay">Acheter maintenant</button>
      <div class="nbo-msg" id="nboMsg" role="alert"></div>
      <p class="nbo-note">Ton solde n’est débité qu’après confirmation avec ton PIN. Remboursement automatique si l’envoi échoue.</p>
    </div>
  </div>`;

  const $ = id => root.querySelector('#' + id);
  const msg = t => { $('nboMsg').textContent = t || ''; };
  const addr = () => $('nbpAddr').value.trim();
  const addr2 = () => $('nbpAddr2').value.trim();
  const qty = () => (USDT_RE.test(usdt) ? Number(usdt) : NaN);
  const inRange = q => cfg && Number.isFinite(q) && q >= Number(cfg.min_usdt) && q <= Number(cfg.max_usdt);
  const feePct = () => Number(cfg?.fee_pct || 0);
  // Même calcul que le serveur (USDT × taux × (1 + frais), arrondi au centime), en centimes entiers pour éviter les arrondis.
  const price = () => {
    if (!cfg || !Number.isFinite(qty())) return NaN;
    const q = Math.round(qty() * 100), r = Math.round(Number(cfg.rate_htg) * 100), f = Math.round(feePct() * 100);
    const num = q * r * (10000 + f), den = 1000000;
    return Math.floor((2 * num + den) / (2 * den)) / 100;
  };
  const usd = v => `${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`;
  const addrOk = () => ADDR_RE.test(addr()) && addressChecksumOk(addr()) && !/^0x0{40}$/i.test(addr());
  const sameAddr = () => addr().toLowerCase() === addr2().toLowerCase();

  function paint() {
    const n = price(), bal = getBalance(), q = qty();
    // Taux en direct en haut ; récapitulatif (montant, frais, total) dès qu'une quantité est saisie, comme Cash Boost.
    if (cfg) {
      $('nbpRate').textContent = `1 USDT = ${Number(cfg.rate_htg).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} HTG`;
      const lim = $('nbpLimits'), off = usdt !== '' && !inRange(q);
      lim.className = 'nbo-help' + (off ? ' ko' : '');
      lim.textContent = `${off ? 'Quantité hors limites : ' : ''}de ${Number(cfg.min_usdt)} à ${Number(cfg.max_usdt)} USDT par commande (2 décimales au plus).`;
    }
    const showRecap = Number.isFinite(n) && n > 0;
    $('nbpRecap').hidden = !showRecap;
    if (showRecap) {
      const fee = Math.round(q * feePct()) / 100;
      $('nbpAsk').textContent = usd(q);
      $('nbpFeeLabel').textContent = `Frais (${feePct().toLocaleString('fr-FR')} %)`;
      $('nbpFee').textContent = usd(fee);
      $('nbpTotU').textContent = usd(Math.round((q + fee) * 100) / 100);
      $('nbpTotal').textContent = htg(n);
    }
    $('nboBal').textContent = bal == null ? 'Solde : indisponible' : `Solde : ${htg(bal)}`;
    const hint = $('nboHint');
    if (bal != null && Number.isFinite(n) && n > bal) { hint.textContent = `Solde insuffisant : il te manque ${htg(n - bal)}. Ajoute des fonds pour continuer.`; hint.hidden = false; }
    else hint.hidden = true;
    const a = addr(), b = addr2(), help = $('nbpHelp'), in1 = $('nbpAddr'), in2 = $('nbpAddr2');
    in1.classList.toggle('bad', a.length > 0 && !addrOk());
    in2.classList.toggle('bad', b.length > 0 && !sameAddr());
    in2.classList.toggle('good', b.length > 0 && sameAddr() && addrOk());
    if (a.length > 0 && !ADDR_RE.test(a)) { help.className = 'nbo-help ko'; help.textContent = 'Adresse invalide : 0x suivi de 40 caractères (chiffres et lettres a à f).'; }
    else if (a.length > 0 && !addrOk()) { help.className = 'nbo-help ko'; help.textContent = 'Cette adresse contient une faute de frappe (somme de contrôle incorrecte). Copie-la à nouveau depuis ton wallet.'; }
    else if (b.length > 0 && !sameAddr()) { help.className = 'nbo-help ko'; help.textContent = 'Les deux adresses ne sont pas identiques.'; }
    else if (b.length > 0 && addrOk()) { help.className = 'nbo-help ok'; help.textContent = '✓ Les deux adresses sont identiques.'; }
    else { help.className = 'nbo-help'; help.textContent = 'Copie l’adresse de réception USDT depuis ton wallet, réseau BNB Smart Chain (BEP20).'; }
    $('nboConfBox').classList.toggle('warn', warn && !conf);
    $('nboPay').disabled = busy || !cfg || !inRange(q) || !addrOk() || !sameAddr();
    $('nboPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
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

  const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;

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
    view('pending');
    root.scrollTo({ top: 0, behavior: 'smooth' });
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
    if (!inRange(q)) return msg(`Choisis entre ${Number(cfg.min_usdt)} et ${Number(cfg.max_usdt)} USDT (2 décimales au plus).`);
    if (!addrOk()) return msg(msgOf('invalid_address'));
    if (!sameAddr()) return msg(msgOf('address_mismatch'));
    const bal = getBalance();
    if (bal != null && n > bal) return msg('Solde insuffisant. Ajoute des fonds dans ton portefeuille.');
    if (!conf) { warn = true; msg('⚠ Coche la case de confirmation avant d’acheter.'); paint(); try { navigator.vibrate?.(60); } catch { /* sans effet */ } $('nboConfBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const au = await authorizePurchase(auth, `${service.name} · ${q} USDT vers ${short(a)} · ${htg(n)}`);
      if (au.error !== undefined) return msg(au.error);
      const key = `${service.code}|${q}|${a.toLowerCase()}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const buy = await api(auth, '/api/purchase', { method: 'POST', body: {
        request_id: reqId, service_code: service.code, amount_htg: n.toFixed(2),
        target: { address: a, address_confirm: addr2(), usdt: String(q) }, pin_authorization: au.authorization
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

  $('nboBack').onclick = close;
  $('nboAdd').onclick = () => { close(); onAddFunds(); };
  $('nbpUsdt').addEventListener('input', e => { usdt = e.target.value.trim().replace(',', '.'); msg(''); paint(); });
  $('nbpAddr').addEventListener('input', () => { msg(''); paint(); });
  $('nbpAddr2').addEventListener('input', () => { msg(''); paint(); });
  $('nboConf').addEventListener('change', e => { conf = e.target.checked; warn = false; msg(''); paint(); });
  $('nboPay').onclick = pay;
  paint();
  loadConfig();
}
