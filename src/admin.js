// Espace admin Nova Boost : tableau de bord, files à traiter (dépôts, retraits, commandes) et interrupteur des services.
// Le bouton n'apparaît dans l'onglet Compte que pour un compte autorisé : le rôle est vérifié côté serveur
// (fonctions SQL nova_admin_*). Les actions d'écriture restent bloquées tant que FINANCIAL_OPS_ENABLED n'est pas à true sur le Worker.
import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { api, askForm, esc, htg, date, messageFor } from './live.js';

const auth = createAuthClient(AUTH_BASE_URL);

const ADMIN_MSG = {
  invalid_status: 'Statut invalide.',
  invalid_transition: 'Ce changement de statut n’est pas possible depuis l’état actuel.',
  invalid_state: 'Cette demande n’est plus dans le bon état.',
  order_not_refundable: 'Cette commande ne peut pas être remboursée.',
  no_debit: 'Aucun débit à rembourser pour cette commande.',
  invalid_codes: 'Codes invalides.',
  order_not_found: 'Commande introuvable.'
};
const msgFor = code => ADMIN_MSG[code] || messageFor(code);

const CSS = `
.nba{position:fixed;inset:0;z-index:900;overflow:auto;background:var(--nb-bg,#08090d);color:var(--nb-text,#f8f8fb);padding:16px 16px calc(40px + env(safe-area-inset-bottom))}
.nba-in{max-width:720px;margin:0 auto;display:grid;gap:14px}
.nba-top{display:flex;align-items:center;justify-content:space-between;gap:10px;position:sticky;top:-16px;z-index:20;margin:-16px -16px 0;padding:12px 16px;background:rgba(8,9,13,.94);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-bottom:1px solid #1c2638}
.nba-back,.nba-refresh{border:1px solid #304363;background:#15233a;color:inherit;border-radius:12px;padding:9px 14px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.nba-back{border:0;background:none;color:#9db5d6;padding-left:0}
.nba h1{margin:0;font-size:clamp(24px,6vw,30px);font-weight:850;letter-spacing:-.8px}
.nba h2{margin:8px 0 0;font-size:13px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#aeb4c2}
.nba-stats{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.nba-stat{padding:14px;border-radius:16px;border:1px solid #2b3a55;background:#10141e;display:grid;gap:4px}
.nba-stat strong{font-size:20px}
.nba-stat span{font-size:12px;color:#aeb4c2}
.nba-card{padding:14px;border-radius:16px;border:1px solid #2b3a55;background:linear-gradient(145deg,#141e31,#10141e);display:grid;gap:8px}
.nba-line{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.nba-line b{font-size:15px}
.nba-line small,.nba-meta{color:#aeb4c2;font-size:12px;line-height:1.5;word-break:break-word}
.nba-acts{display:flex;flex-wrap:wrap;gap:8px}
.nba-btn{border:1px solid #304363;background:#15233a;color:inherit;border-radius:10px;padding:8px 12px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.nba-btn.ok{border-color:#1f8f6c;background:#123a36;color:#63dfbd}
.nba-btn.bad{border-color:#8f2f45;background:#3a1c27;color:#ff9db3}
.nba-btn.main{border-color:#1f8f6c;background:#1f8f6c;color:#fff}
.nba-btn:disabled{opacity:.5;cursor:not-allowed}
.nba-empty{padding:14px;border-radius:14px;border:1px dashed #2b3a55;color:#aeb4c2;font-size:13px}
.nba-msg{min-height:18px;font-size:13px;font-weight:600;color:#ff9db3}
.nba-msg.good{color:#63dfbd}
.nba-tag{font-size:11px;font-weight:800;padding:3px 8px;border-radius:20px;background:#172a4b;color:#8fc0ff;white-space:nowrap}
.nba-tag.wait{background:#3d2e12;color:#ffc861}
.nba-tag.run{background:#172a4b;color:#8fc0ff}
.nba-sw{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:14px;border:1px solid #2b3a55;background:#10141e}
.nba-sub{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#aeb4c2;font-size:12px}
.nba-box{display:grid;gap:8px;padding:10px 12px;border-radius:12px;background:#0b0f18;border:1px solid #223049}
.nba-f{display:grid;gap:3px}
.nba-f span{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#7f8aa3}
.nba-f strong{font-size:15px}
.nba-v{display:flex;align-items:center;gap:8px}
.nba-v code{flex:1;min-width:0;font:600 13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;color:#f8f8fb}
.nba-copy{flex:none;border:1px solid #304363;background:#15233a;color:#8fc0ff;border-radius:8px;padding:5px 10px;font:inherit;font-size:12px;font-weight:800;cursor:pointer}
.nba-copy.done{border-color:#1f8f6c;color:#63dfbd}
.nba-wal{display:grid;gap:10px}
.nba-bal{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
.nba-bal div{padding:10px 12px;border-radius:12px;background:#0b0f18;border:1px solid #223049;display:grid;gap:2px}
.nba-bal strong{font-size:22px;letter-spacing:-.4px}
.nba-bal span{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#7f8aa3}
.nba-bal .low strong{color:#ffc861}
.nba-bal .crit strong{color:#ff9db3}
.nba-bal .good strong{color:#63dfbd}
.nba-warn{font-size:12px;font-weight:700;color:#ffc861}
.nba-warn.crit{color:#ff9db3}
.nba-pr{display:grid;gap:4px;font-size:13px;color:#c9d3df}
.nba-pr b{color:#f8f8fb}
.nba-ex{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
.nba-ex span{padding:4px 9px;border-radius:999px;background:#0b0f18;border:1px solid #223049;font-size:12px;color:#aeb4c2}
.nba-ex span b{color:#5fe0c8}
.nba-form{display:grid;gap:10px}
.nba-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.nba-in-f{display:grid;gap:4px;font-size:11px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:#7f8aa3}
.nba-in-f input{width:100%;box-sizing:border-box;padding:10px 11px;border-radius:10px;border:1px solid #304363;background:#0b0f18;color:#f8f8fb;font:inherit;font-size:16px;font-weight:600;letter-spacing:0;text-transform:none}
.nba-in-f input:focus{outline:none;border-color:#19c6e6}
.nba-sub2{font-size:12px;font-weight:800;color:#aeb4c2;margin-top:2px}
.nba-chk{display:flex;gap:9px;align-items:flex-start;font-size:13px;color:#c9d3df;line-height:1.4}
.nba-chk input{width:18px;height:18px;margin:1px 0 0;flex:none}
.nba-chips{display:flex;flex-wrap:wrap;gap:7px}
.nba-chip{border:1px solid #304363;background:#111a2b;color:#dbeafe;border-radius:999px;padding:7px 12px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.nba-chip.on{border-color:#19c6e6;background:#0d2a30;color:#5fe0c8}
.nba-pk{display:grid;grid-template-columns:1fr 104px auto;gap:8px;align-items:center;padding:9px 10px;border-radius:12px;background:#0b0f18;border:1px solid #223049}
.nba-pk.chg{border-color:#c9a227}
.nba-pk.off .nba-pk-l b{color:#7f8aa3;text-decoration:line-through}
.nba-pk-l{display:grid;gap:2px;min-width:0}
.nba-pk-l b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nba-pk-l small{font-size:11px;color:#8d96a8}
.nba-pk-l small.lo{color:#ff9db3}
.nba-pk input{width:100%;box-sizing:border-box;padding:8px 9px;border-radius:9px;border:1px solid #304363;background:#10141e;color:#f8f8fb;font:inherit;font-size:16px;font-weight:700;text-align:right}
.nba-pk input:focus{outline:none;border-color:#19c6e6}
.nba-btn.sm{padding:7px 9px;font-size:12px}
.nba-adj{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:#c9d3df}
.nba-adj input{width:84px;box-sizing:border-box;padding:8px 9px;border-radius:9px;border:1px solid #304363;background:#0b0f18;color:#f8f8fb;font:inherit;font-size:16px;font-weight:700;text-align:right}
`;

function injectStyle() {
  if (document.getElementById('nba-style')) return;
  const s = document.createElement('style');
  s.id = 'nba-style';
  s.textContent = CSS;
  document.head.append(s);
}

const who = x => esc(x.email || 'Client');
const button = (act, id, label, cls = '', extra = '') => `<button type="button" class="nba-btn ${cls}" data-act="${act}" data-id="${esc(id)}" ${extra}>${label}</button>`;

// Libellés français des statuts de commande.
const ORDER_STATUS = {
  pending: ['En attente', 'wait'],
  processing: ['En cours', 'run'],
  completed: ['Terminée', ''],
  failed: ['Échec', ''],
  cancelled: ['Annulée', '']
};
const statusTag = s => { const [label, cls] = ORDER_STATUS[s] || [s || '', '']; return `<span class="nba-tag ${cls}">${esc(label)}</span>`; };

// « il y a 12 min » : aide à repérer les commandes qui attendent depuis longtemps.
function ago(value) {
  const t = new Date(value).getTime();
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `il y a ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `il y a ${Math.floor(h / 24)} j`;
}

// Transitions de statut autorisées par la fonction SQL nova_admin_order_status.
// « Envoyé → Terminer » enchaîne pending → processing → completed en un seul geste.
const ORDER_NEXT = {
  pending: [['processing', 'Mettre en cours', ''], ['failed', 'Échec', 'bad'], ['cancelled', 'Annuler', 'bad']],
  processing: [['completed', 'Terminer', 'main'], ['failed', 'Échec', 'bad'], ['cancelled', 'Annuler', 'bad']]
};
const statusButtons = o => (o.status === 'pending' && o.service_category !== 'gift' ? button('ord_finish', o.id, 'Envoyé → Terminer', 'main') : '')
  + (ORDER_NEXT[o.status] || []).map(([s, label, cls]) => button('ord_status', o.id, label, cls, `data-status="${s}"`)).join('');

// Champ copiable (adresse, identifiant…).
const copyField = (label, value) => `<div class="nba-f"><span>${esc(label)}</span><div class="nba-v"><code>${esc(value)}</code><button type="button" class="nba-copy" data-act="copy" data-copy="${esc(value)}">Copier</button></div></div>`;
const plainField = (label, value) => `<div class="nba-f"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;

const TARGET_LABELS = {
  account: 'Compte', account_name: 'Nom sur le compte', player_id: 'ID joueur', playerId: 'ID joueur', uid: 'ID joueur', user_id: 'ID joueur', server: 'Serveur', zone_id: 'Zone',
  email: 'E-mail', phone: 'Téléphone', username: 'Nom d’utilisateur', name: 'Nom', network: 'Réseau', memo: 'Mémo'
};

// Transforme le « compte visé » (souvent du JSON) en lignes lisibles.
function targetBox(raw) {
  let t = raw;
  if (typeof t === 'string') { const s = t.trim(); if (s.startsWith('{')) { try { t = JSON.parse(s); } catch { /* texte brut */ } } }
  if (t == null || t === '') return '';
  if (typeof t !== 'object') return `<div class="nba-box">${copyField('Compte visé', String(t))}</div>`;
  const rows = [];
  if (t.usdt != null) rows.push(plainField('Montant à envoyer', `${t.usdt} ${String(t.address || '').includes('@') ? '$' : 'USDT'}`));
  if (t.address) rows.push(copyField(String(t.address).includes('@') ? 'E-mail Meru' : 'Adresse USDT', String(t.address)));
  for (const [k, v] of Object.entries(t)) {
    if (k === 'usdt' || k === 'address' || v == null || v === '' || typeof v === 'object') continue;
    rows.push(copyField(TARGET_LABELS[k] || k, String(v)));
  }
  return rows.length ? `<div class="nba-box">${rows.join('')}</div>` : '';
}

function payments(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucune demande de dépôt en attente.</div>';
  return list.map(p => `<div class="nba-card"><div class="nba-line"><b>${esc(htg(p.amount_usd))}</b><span class="nba-tag">${esc(p.method || '')}</span></div><div class="nba-meta">${who(p)} · ${esc(date(p.created_at))}${p.reference ? `<br>Référence : ${esc(p.reference)}` : ''}</div><div class="nba-acts">${permissions.can_finance_actions ? button('pay_approve', p.id, 'Approuver', 'ok') + button('pay_reject', p.id, 'Rejeter', 'bad') : '<span class="nba-meta">Consultation uniquement</span>'}</div></div>`).join('');
}

function withdrawals(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucun retrait en attente.</div>';
  return list.map(w => `<div class="nba-card"><div class="nba-line"><b>${esc(htg(w.amount_usd))}</b><span class="nba-tag">${esc(w.network || '')} · ${w.status === 'processing' ? 'En cours' : 'En attente'}</span></div><div class="nba-meta">${who(w)} · ${esc(date(w.created_at))}<br>Destination : ${esc(w.destination || '')}</div><div class="nba-acts">${permissions.can_finance_actions ? (w.status === 'pending' ? button('wd_lock', w.id, 'Verrouiller', 'ok') : button('wd_complete', w.id, 'Marquer payé', 'ok', w.payout_nonce ? '' : 'disabled')) + button('wd_fail', w.id, 'Échec + remboursement', 'bad') : '<span class="nba-meta">Consultation uniquement</span>'}</div></div>`).join('');
}

// COD Mobile : identifiants chiffrés, déchiffrés seulement à la demande (chaque consultation est notée).
const codmBox = (o, permissions) => o.service_code === 'codm_cp' && permissions.can_manage_orders
  ? `<div class="nba-acts">${button('codm_show', o.id, 'Afficher les identifiants')}</div>` : '';

function orders(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucune commande à traiter.</div>';
  return list.map(o => `<div class="nba-card"><div class="nba-line"><b>${esc(o.service_name || o.service_code || 'Commande')} · ${esc(htg(o.amount_usd))}</b>${statusTag(o.status)}</div><div class="nba-sub"><span>${who(o)}</span><span>${esc(ago(o.created_at))}</span></div>${targetBox(o.target)}${codmBox(o, permissions)}<div class="nba-meta">Passée le ${esc(date(o.created_at))}</div><div class="nba-acts">${permissions.can_manage_orders ? statusButtons(o) + (o.service_category === 'gift' ? button('ord_codes', o.id, 'Livrer les codes', 'ok') : '') : ''}${permissions.can_finance_actions ? button('ord_refund', o.id, 'Rembourser', 'bad') : ''}${!permissions.can_manage_orders && !permissions.can_finance_actions ? '<span class="nba-meta">Consultation uniquement</span>' : ''}</div></div>`).join('');
}

function services(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucun service.</div>';
  return list.map(s => `<div class="nba-sw"><div><b>${esc(s.name)}</b><div class="nba-meta">${esc(s.code)} · ${s.is_active ? 'Actif' : 'Inactif'}</div></div>${permissions.can_manage_services ? button('svc_toggle', s.code, s.is_active ? 'Désactiver' : 'Activer', s.is_active ? 'bad' : 'ok', `data-active="${s.is_active ? '0' : '1'}"`) : '<span class="nba-meta">Consultation uniquement</span>'}</div>`).join('');
}

function stats(o) {
  const by = o.orders_by_status && typeof o.orders_by_status === 'object' ? Object.entries(o.orders_by_status).map(([k, v]) => `${esc((ORDER_STATUS[k] || [k])[0])} : ${esc(v)}`).join(' · ') : '';
  return `<div class="nba-stats"><div class="nba-stat"><strong>${esc(o.users ?? '—')}</strong><span>Utilisateurs</span></div><div class="nba-stat"><strong>${esc(htg(o.wallet_total_usd))}</strong><span>Total des portefeuilles</span></div><div class="nba-stat"><strong>${esc(o.pending_payment_requests ?? '—')}</strong><span>Dépôts en attente</span></div><div class="nba-stat"><strong>${esc(o.pending_withdrawals ?? '—')}</strong><span>Retraits en attente</span></div><div class="nba-stat"><strong>${esc(o.active_services ?? '—')}</strong><span>Services actifs</span></div></div>${by ? `<p class="nba-meta">Commandes par statut — ${by}</p>` : ''}`;
}

// Synchronisation du stock fournisseur (lecture seule chez FazerCards) : une ligne par service.
const STOCK_SERVICES = [
  { id: 'apple', title: 'Stock Apple Gift Card' },
  { id: 'netflix_card_usd', title: 'Stock Netflix' },
  { id: 'nintendo_eshop_usa', title: 'Stock Nintendo eShop' }
];
const stockCards = () => STOCK_SERVICES.map(s => `<div class="nba-card"><div class="nba-line"><div><b>${esc(s.title)}</b><div class="nba-meta">Actualiser les offres et les stocks depuis FazerCards</div></div>${button('stock_sync', s.id, 'Synchroniser', 'ok')}</div></div>`).join('');

// Carte « Portefeuille USDT » : solde du wallet d'envoi (BNB Smart Chain), comme sur Cash Boost.
const WALLET_MSG = { wallet_not_configured: 'Clé du portefeuille absente dans Cloudflare.', forbidden: 'Accès administrateur refusé.', unauthenticated: 'Session administrateur expirée.' };
function walletCard(w) {
  const head = `<div class="nba-line"><div><b>Portefeuille USDT</b><div class="nba-meta">BNB Smart Chain (BEP-20)</div></div>${button('wallet_check', 'wallet', w.loading ? 'Vérification…' : 'Vérifier', 'ok', w.loading ? 'disabled' : '')}</div>`;
  if (w.loading && !w.data) return `<div class="nba-card nba-wal">${head}<div class="nba-meta">Lecture du solde…</div></div>`;
  if (w.error) return `<div class="nba-card nba-wal">${head}<div class="nba-msg">${esc(w.error)}</div></div>`;
  if (!w.data) return `<div class="nba-card nba-wal">${head}</div>`;
  const rows = (w.data.wallets || []).map(x => {
    if (x.error) return `<div class="nba-meta"><b>${esc(x.label)}</b> : réseau BNB indisponible, réessaie.</div>`;
    const cls = x.level === 'critical' ? 'crit' : x.level === 'low' ? 'low' : 'good';
    const usdt = Number(x.usdt).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const bnb = Number(x.bnb).toLocaleString('fr-FR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
    const warn = x.level === 'critical' ? '<div class="nba-warn crit">Solde USDT critique : recharge le portefeuille, les envois vont se bloquer.</div>'
      : x.level === 'low' ? '<div class="nba-warn">Solde USDT bas (moins de 20 USDT) : pense à recharger.</div>' : '';
    const gas = x.gas_low ? '<div class="nba-warn crit">BNB insuffisant pour les frais : ajoute un peu de BNB.</div>' : '';
    return `${(w.data.wallets || []).length > 1 ? `<div class="nba-meta"><b>${esc(x.label)}</b></div>` : ''}<div class="nba-bal"><div class="${cls}"><span>Solde USDT</span><strong>${esc(usdt)}</strong></div><div class="${x.gas_low ? 'crit' : ''}"><span>BNB (frais)</span><strong>${esc(bnb)}</strong></div></div>${warn}${gas}${copyField('Adresse du portefeuille', x.address)}`;
  }).join('');
  return `<div class="nba-card nba-wal">${head}${rows}<div class="nba-meta">Vérifié à ${esc(new Date(w.data.checked_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))}</div></div>`;
}

// ---- Prix des services USDT (taux, frais, paliers, minimum, maximum), modifiables par owner / admin ----
const fr = (v, d = 2) => Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: 2 });
const PRICE_FIELDS = ['rate_htg', 'fee_pct', 'min_fee_usdt', 'tier_from_usdt', 'tier_fee_pct', 'tier2_from_usdt', 'tier2_fee_pct', 'min_usdt', 'max_usdt'];
const PRICE_MSG = {
  rate_htg: 'Taux invalide (entre 50 et 1 000 HTG).', fee_pct: 'Frais invalides (entre 0 et 50 %).', min_fee_usdt: 'Frais minimum invalides (0 à 50 USDT).',
  min_usdt: 'Minimum par commande invalide.', max_usdt: 'Le maximum doit être supérieur ou égal au minimum.',
  tier: 'Palier 1 : remplis « à partir de » et « frais », ou laisse les deux vides.',
  tier2: 'Palier 2 : il doit commencer après le palier 1 (ou laisse les deux cases vides).',
  decimals: 'Deux décimales au plus.', required: 'Remplis le taux, les frais, le minimum et le maximum.'
};
// Même calcul que le serveur (nova_wallet_purchase) : frais = % du palier, au moins le minimum ; total arrondi à la gourde supérieure.
function quote(c, q) {
  const n = k => (c[k] === '' || c[k] == null ? null : Number(c[k]));
  const t2 = n('tier2_from_usdt'), p2 = n('tier2_fee_pct'), t1 = n('tier_from_usdt'), p1 = n('tier_fee_pct');
  const pct = t2 != null && p2 != null && q >= t2 ? p2 : t1 != null && p1 != null && q >= t1 ? p1 : n('fee_pct');
  const fee = Math.max(q * pct / 100, n('min_fee_usdt') || 0);
  return Math.ceil(Math.round((q + fee) * n('rate_htg') * 1e6) / 1e6);
}
const examples = c => {
  const qs = [Number(c.min_usdt), 10, Number(c.tier_from_usdt) || 0, Number(c.tier2_from_usdt) || 0, 100]
    .filter((q, i, a) => q > 0 && q >= Number(c.min_usdt) && q <= Number(c.max_usdt) && a.indexOf(q) === i).sort((a, b) => a - b).slice(0, 4);
  return qs.map(q => { const t = quote(c, q); return Number.isFinite(t) ? `<span>${esc(fr(q, 0))} USDT → <b>${esc(t.toLocaleString('fr-FR'))} HTG</b></span>` : ''; }).join('');
};
function priceView(c) {
  const tiers = [c.tier_from_usdt != null ? `${fr(c.tier_fee_pct, 0)} % dès ${fr(c.tier_from_usdt, 0)} USDT` : '', c.tier2_from_usdt != null ? `${fr(c.tier2_fee_pct, 0)} % dès ${fr(c.tier2_from_usdt, 0)} USDT` : ''].filter(Boolean).join(' · ');
  return `<div class="nba-pr"><div>Taux : <b>${esc(fr(c.rate_htg))} HTG</b> pour 1 USDT</div><div>Frais : <b>${esc(fr(c.fee_pct, 0))} %</b>${Number(c.min_fee_usdt) > 0 ? ` (minimum ${esc(fr(c.min_fee_usdt))} USDT)` : ''}${tiers ? ` · ${esc(tiers)}` : ''}</div><div>Par commande : <b>${esc(fr(c.min_usdt, 0))} à ${esc(fr(c.max_usdt, 0))} USDT</b></div><div class="nba-ex">${examples(c)}</div></div>`;
}
const inp = (name, label, value) => `<label class="nba-in-f">${esc(label)}<input data-pf="${name}" inputmode="decimal" autocomplete="off" value="${esc(value ?? '')}"></label>`;
function priceForm(c, others) {
  return `<div class="nba-form">${inp('rate_htg', 'Taux (HTG pour 1 USDT)', c.rate_htg)}<div class="nba-row">${inp('fee_pct', 'Frais (%)', c.fee_pct)}${inp('min_fee_usdt', 'Frais minimum (USDT)', c.min_fee_usdt)}</div>
<div class="nba-sub2">Palier 1 (frais réduits) — laisser vide pour aucun</div><div class="nba-row">${inp('tier_from_usdt', 'À partir de (USDT)', c.tier_from_usdt)}${inp('tier_fee_pct', 'Frais (%)', c.tier_fee_pct)}</div>
<div class="nba-sub2">Palier 2 — laisser vide pour aucun</div><div class="nba-row">${inp('tier2_from_usdt', 'À partir de (USDT)', c.tier2_from_usdt)}${inp('tier2_fee_pct', 'Frais (%)', c.tier2_fee_pct)}</div>
<div class="nba-row">${inp('min_usdt', 'Minimum par commande', c.min_usdt)}${inp('max_usdt', 'Maximum par commande', c.max_usdt)}</div>
<div class="nba-sub2">Aperçu du prix client</div><div class="nba-ex" id="nbaPriceEx">${examples(c)}</div>
${others ? `<label class="nba-chk"><input type="checkbox" id="nbaPriceAll"><span>Appliquer aussi le taux, les frais et les paliers aux autres services USDT (${esc(others)}). Leurs minimums et maximums ne changent pas.</span></label>` : ''}
<div class="nba-msg" id="nbaPriceErr"></div><div class="nba-acts">${button('price_save', c.service_code, 'Enregistrer', 'main')}${button('price_cancel', c.service_code, 'Annuler')}</div></div>`;
}
function pricingSection(p) {
  if (p.hidden) return '';
  if (!p.items) return `<h2>Prix des services USDT</h2><div class="nba-empty">${esc(p.error || 'Chargement des prix…')}</div>`;
  return `<h2>Prix des services USDT</h2>${p.items.map(c => {
    const editing = p.editing === c.service_code;
    const others = p.items.filter(x => x.service_code !== c.service_code).map(x => x.name).join(', ');
    return `<div class="nba-card"><div class="nba-line"><div><b>${esc(c.name)}</b><div class="nba-meta">${c.auto_send ? 'Envoi automatique' : 'Envoi manuel'}${c.is_active ? '' : ' · service inactif'}</div></div>${editing ? '' : button('price_edit', c.service_code, 'Modifier', 'ok')}</div>${editing ? priceForm(c, others) : priceView(c)}</div>`;
  }).join('')}`;
}

// ---- Prix des packs (jeux et cartes cadeaux), modifiables par owner / admin (migration 0050) ----
const PACK_MSG = { price_htg: 'Prix invalide (nombre positif, 2 décimales au plus).', pct: 'Pourcentage invalide (entre -50 et +100, sans 0).', required: 'Prix manquant.' };
const packMsg = r => r?.field === 'below_cost' ? `Prix trop bas${r.pack ? ` pour ${r.pack}` : ''} : au moins ${Number(r.min_htg).toLocaleString('fr-FR')} HTG (vente à perte probable).` : (PACK_MSG[r?.field] || msgFor(r?.status));
const ratio = (price, cost) => (cost > 0 && Number.isFinite(price) && price > 0 ? price / cost : null);
function packRow(it, e) {
  const price = e?.price ?? String(it.price_htg), active = e?.active ?? it.active;
  const changed = e && (Number(price) !== Number(it.price_htg) || active !== it.active);
  const cost = Number(it.cost_usd), r = ratio(Number(price), cost);
  const info = cost > 0 ? `Coût ${fr(cost)} $${r ? ` · ${Math.round(r)} HTG/$` : ''}` : 'Coût fournisseur inconnu';
  return `<div class="nba-pk${active ? '' : ' off'}${changed ? ' chg' : ''}"><div class="nba-pk-l"><b>${esc(it.label)}</b><small class="${r && r < 120 ? 'lo' : ''}" data-pkinfo="${esc(it.code)}">${esc(info)}</small></div><input data-pk="${esc(it.code)}" inputmode="decimal" autocomplete="off" value="${esc(price)}" aria-label="Prix en HTG de ${esc(it.label)}">${button('pk_toggle', it.code, active ? 'Affiché' : 'Caché', `sm ${active ? 'ok' : 'bad'}`)}</div>`;
}
function packsSection(p) {
  if (p.hidden) return '';
  const head = '<h2>Prix des packs (jeux et cartes)</h2>';
  if (!p.services) return `${head}<div class="nba-empty">${esc(p.error || 'Chargement des packs…')}</div>`;
  const chips = `<div class="nba-chips">${p.services.map(x => `<button type="button" class="nba-chip${x.code === p.service ? ' on' : ''}" data-act="pk_service" data-id="${esc(x.code)}">${esc(x.name)}</button>`).join('')}</div>`;
  if (!p.items) return `${head}${chips}<div class="nba-empty">${esc(p.error || 'Chargement…')}</div>`;
  const n = Object.keys(p.edits).filter(k => { const it = p.items.find(x => x.code === k), e = p.edits[k]; return it && (Number(e.price ?? it.price_htg) !== Number(it.price_htg) || (e.active ?? it.active) !== it.active); }).length;
  return `${head}${chips}<div class="nba-card"><div class="nba-meta">Prix en HTG payés par le client. « Caché » retire le pack de la page de commande.</div>${p.items.map(it => packRow(it, p.edits[it.code])).join('')}<div class="nba-msg" id="nbaPackErr">${esc(p.error || '')}</div><div class="nba-acts">${button('pk_save', p.service, n ? `Enregistrer (${n})` : 'Enregistrer', 'main', n ? '' : 'disabled')}${n ? button('pk_reset', p.service, 'Annuler les changements') : ''}</div></div><div class="nba-card"><b>Changer tous les prix d’un coup</b><div class="nba-adj"><input id="nbaPackPct" inputmode="decimal" placeholder="+5" autocomplete="off"><span>%</span>${button('pk_adjust', p.service, 'Appliquer à tous les packs', 'ok')}</div><div class="nba-meta">Exemple : 5 = +5 %, -10 = -10 %. Les prix sont arrondis aux 5 HTG supérieurs.</div></div>`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* repli ci-dessous */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch { return false; }
}

export async function openAdmin() {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'nba';
  document.body.append(root);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  const close = () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; root.remove(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);

  let note = '', noteGood = false, busy = false;
  const wallet = { loading: false, data: null, error: '' };
  const paintWallet = () => { const el = root.querySelector('#nbaWallet'); if (el) el.innerHTML = walletCard(wallet); };
  const pricing = { items: null, editing: null, error: '', hidden: false };
  const paintPricing = () => { const el = root.querySelector('#nbaPricing'); if (el) el.innerHTML = pricingSection(pricing); };
  async function loadPricing() {
    try {
      const r = await api(auth, '/api/admin/pricing');
      if (r.data?.ok) { pricing.items = r.data.items || []; pricing.error = ''; }
      else if (r.data?.status === 'forbidden') pricing.hidden = true;
      else pricing.error = 'Impossible de charger les prix pour le moment.';
    } catch (error) { console.error('Prix USDT :', error); pricing.error = 'Impossible de charger les prix pour le moment.'; }
    paintPricing();
  }
  const formValues = () => Object.fromEntries(PRICE_FIELDS.map(f => [f, (root.querySelector(`[data-pf="${f}"]`)?.value || '').trim().replace(',', '.')]));
  root.addEventListener('input', e => {
    if (!e.target.matches('[data-pf]')) return;
    const c = formValues(), ex = root.querySelector('#nbaPriceEx');
    const ok = ['rate_htg', 'fee_pct', 'min_usdt', 'max_usdt'].every(f => c[f] !== '' && Number.isFinite(Number(c[f])));
    if (ex) ex.innerHTML = ok ? examples(c) : '<span>Complète les cases pour voir l’aperçu</span>';
  });
  async function savePricing(code) {
    const v = formValues(), err = root.querySelector('#nbaPriceErr');
    const say = t => { if (err) err.textContent = t; };
    const bad = PRICE_FIELDS.find(f => v[f] !== '' && !/^\d{1,6}(\.\d{1,2})?$/.test(v[f]));
    if (bad) return say('Nombres uniquement, avec 2 décimales au plus.');
    const all = root.querySelector('#nbaPriceAll')?.checked === true;
    const cur = pricing.items.find(x => x.service_code === code);
    const ex = quote(v, 10);
    const text = `Nouveaux prix pour ${cur?.name || code}${all ? ' et les autres services USDT' : ''} :\nTaux ${v.rate_htg} HTG, frais ${v.fee_pct} %${Number.isFinite(ex) ? `\nExemple : 10 USDT = ${ex.toLocaleString('fr-FR')} HTG` : ''}\n\nLes nouvelles commandes utiliseront ces prix tout de suite. Confirmer ?`;
    if (!window.confirm(text)) return;
    const shared = ['rate_htg', 'fee_pct', 'min_fee_usdt', 'tier_from_usdt', 'tier_fee_pct', 'tier2_from_usdt', 'tier2_fee_pct'];
    const targets = all ? pricing.items : [cur];
    busy = true; say('Enregistrement…');
    const done = [];
    try {
      for (const t of targets) {
        const body = t.service_code === code ? v : { ...Object.fromEntries(shared.map(f => [f, v[f]])), min_usdt: String(t.min_usdt), max_usdt: String(t.max_usdt) };
        const r = await api(auth, `/api/admin/pricing/${encodeURIComponent(t.service_code)}`, { method: 'POST', body });
        if (!r.data?.ok) {
          const m = PRICE_MSG[r.data?.field] || msgFor(r.data?.status);
          busy = false;
          say(done.length ? `${t.name} : ${m} (déjà enregistré : ${done.join(', ')})` : m);
          if (done.length) {
            note = `${t.name} : ${m} Prix déjà enregistrés : ${done.join(', ')}.`; noteGood = false;
            const top = root.querySelector('#nbaMsg'); if (top) { top.textContent = note; top.classList.remove('good'); }
            pricing.editing = null; await loadPricing();
          }
          return;
        }
        done.push(t.name);
      }
    } catch (error) { console.error('Prix USDT :', error); busy = false; say(messageFor('server_error')); return; }
    busy = false;
    pricing.editing = null;
    note = `Prix enregistrés : ${done.join(', ')}.`; noteGood = true;
    const m = root.querySelector('#nbaMsg'); if (m) { m.textContent = note; m.classList.add('good'); }
    await loadPricing();
  }
  const packs = { services: null, service: 'free_fire', items: null, edits: {}, error: '', hidden: false };
  const paintPacks = () => { const el = root.querySelector('#nbaPacks'); if (el) el.innerHTML = packsSection(packs); };
  async function loadPacks(service = packs.service) {
    packs.service = service; packs.items = null; packs.edits = {}; packs.error = ''; paintPacks();
    try {
      const r = await api(auth, `/api/admin/packs?service=${encodeURIComponent(service)}`);
      if (r.data?.ok) {
        packs.services = r.data.services || [];
        if (!r.data.items?.length && packs.services.length && !packs.services.some(x => x.code === service)) return loadPacks(packs.services[0].code);
        packs.items = r.data.items || [];
      } else if (r.data?.status === 'forbidden') packs.hidden = true;
      else packs.error = 'Impossible de charger les packs pour le moment.';
    } catch (error) { console.error('Packs :', error); packs.error = 'Impossible de charger les packs pour le moment.'; }
    paintPacks();
  }
  root.addEventListener('input', e => {
    const code = e.target.dataset?.pk;
    if (!code || !packs.items) return;
    const it = packs.items.find(x => x.code === code); if (!it) return;
    const v = e.target.value.trim().replace(',', '.');
    packs.edits[code] = { ...(packs.edits[code] || {}), price: v };
    const row = e.target.closest('.nba-pk'), info = root.querySelector(`[data-pkinfo="${globalThis.CSS.escape(code)}"]`);
    const cost = Number(it.cost_usd), r = ratio(Number(v), cost);
    if (info && cost > 0) { info.textContent = `Coût ${fr(cost)} $${r ? ` · ${Math.round(r)} HTG/$` : ''}`; info.classList.toggle('lo', !!(r && r < 120)); }
    const ed = packs.edits[code];
    row?.classList.toggle('chg', Number(ed.price ?? it.price_htg) !== Number(it.price_htg) || (ed.active ?? it.active) !== it.active);
    const n = Object.keys(packs.edits).filter(k => { const x = packs.items.find(i => i.code === k), d = packs.edits[k]; return x && (Number(d.price ?? x.price_htg) !== Number(x.price_htg) || (d.active ?? x.active) !== x.active); }).length;
    const save = root.querySelector('[data-act="pk_save"]');
    if (save) { save.textContent = n ? `Enregistrer (${n})` : 'Enregistrer'; save.disabled = !n; }
  });
  async function savePacks() {
    const list = packs.items.map(it => ({ it, e: packs.edits[it.code] })).filter(({ it, e }) => e && (Number(e.price ?? it.price_htg) !== Number(it.price_htg) || (e.active ?? it.active) !== it.active));
    if (!list.length) return;
    const bad = list.find(({ e }) => e.price != null && !/^\d{1,6}(\.\d{1,2})?$/.test(e.price));
    if (bad) { packs.error = `${bad.it.label} : ${PACK_MSG.price_htg}`; paintPacks(); return; }
    const lines = list.slice(0, 8).map(({ it, e }) => `• ${it.label} : ${Number(it.price_htg).toLocaleString('fr-FR')} → ${Number(e.price ?? it.price_htg).toLocaleString('fr-FR')} HTG${(e.active ?? it.active) !== it.active ? ((e.active ?? it.active) ? ' (affiché)' : ' (caché)') : ''}`);
    if (!window.confirm(`Enregistrer ${list.length} changement(s) ?\n${lines.join('\n')}${list.length > 8 ? '\n…' : ''}\n\nLes nouvelles commandes utiliseront ces prix tout de suite.`)) return;
    busy = true; packs.error = ''; const save = root.querySelector('[data-act="pk_save"]'); if (save) { save.disabled = true; save.textContent = 'Enregistrement…'; }
    let ok = 0;
    try {
      for (const { it, e } of list) {
        const r = await api(auth, `/api/admin/packs/${encodeURIComponent(packs.service)}/${encodeURIComponent(it.code)}`, { method: 'POST', body: { price_htg: String(e.price ?? it.price_htg), active: e.active ?? it.active } });
        if (!r.data?.ok) { packs.error = `${it.label} : ${packMsg(r.data)}${ok ? ` (${ok} déjà enregistré(s))` : ''}`; break; }
        ok++;
      }
    } catch (error) { console.error('Packs :', error); packs.error = messageFor('server_error'); }
    busy = false;
    const err = packs.error;
    if (ok) { note = `Prix des packs enregistrés : ${ok} changement(s).`; noteGood = true; const m = root.querySelector('#nbaMsg'); if (m) { m.textContent = note; m.classList.add('good'); } }
    if (ok || !err) await loadPacks();
    if (err) { packs.error = err; paintPacks(); }
  }
  async function adjustPacks() {
    const pct = (root.querySelector('#nbaPackPct')?.value || '').trim().replace(',', '.').replace(/^\+/, '');
    if (!/^-?\d{1,3}(\.\d{1,2})?$/.test(pct) || Number(pct) === 0 || Number(pct) < -50 || Number(pct) > 100) { packs.error = PACK_MSG.pct; paintPacks(); return; }
    const name = packs.services?.find(x => x.code === packs.service)?.name || packs.service;
    const ex = packs.items?.[0];
    const exTxt = ex ? `\nExemple : ${ex.label} ${Number(ex.price_htg).toLocaleString('fr-FR')} → ${Math.max(5, Math.ceil(Number(ex.price_htg) * (100 + Number(pct)) / 100 / 5) * 5).toLocaleString('fr-FR')} HTG` : '';
    if (!window.confirm(`${Number(pct) > 0 ? 'Augmenter' : 'Baisser'} de ${Math.abs(Number(pct))} % tous les packs de ${name} ?${exTxt}`)) return;
    busy = true; packs.error = '';
    let r;
    try { r = await api(auth, `/api/admin/packs/${encodeURIComponent(packs.service)}/adjust`, { method: 'POST', body: { pct } }); }
    catch (error) { console.error('Packs :', error); r = { data: { ok: false, status: 'server_error' } }; }
    busy = false;
    if (!r.data?.ok) { packs.error = packMsg(r.data); paintPacks(); return; }
    note = `${name} : ${r.data.changed} prix modifiés (${Number(pct) > 0 ? '+' : ''}${pct} %).`; noteGood = true;
    const m = root.querySelector('#nbaMsg'); if (m) { m.textContent = note; m.classList.add('good'); }
    await loadPacks();
  }
  async function checkWallet() {
    if (wallet.loading) return;
    wallet.loading = true; wallet.error = ''; paintWallet();
    try {
      const r = await api(auth, '/api/admin/wallet');
      if (r.data?.ok) wallet.data = r.data;
      else wallet.error = WALLET_MSG[r.data?.status] || 'Impossible de lire le solde pour le moment.';
    } catch (error) { console.error('Solde wallet :', error); wallet.error = 'Impossible de lire le solde pour le moment.'; }
    wallet.loading = false; paintWallet();
  }

  async function load() {
    root.innerHTML = '<div class="nba-in"><div class="nba-empty">Chargement…</div></div>';
    let o, q;
    try { [o, q] = await Promise.all([api(auth, '/api/admin/overview'), api(auth, '/api/admin/queue')]); }
    catch (error) { console.error('Espace admin :', error); root.innerHTML = `<div class="nba-in"><button class="nba-back" type="button" id="nbaBack">← Retour</button><div class="nba-msg">${esc(messageFor('server_error'))}</div></div>`; root.querySelector('#nbaBack').onclick = close; return; }
    if (!o.data?.ok || !q.data?.ok) {
      const code = !o.data?.ok ? o.data?.status : q.data?.status;
      root.innerHTML = `<div class="nba-in"><button class="nba-back" type="button" id="nbaBack">← Retour</button><h1>Espace admin</h1><div class="nba-msg">${esc(msgFor(code))}</div></div>`;
      root.querySelector('#nbaBack').onclick = close;
      return;
    }
    const d = q.data;
    // Les commandes les plus anciennes d'abord : ce sont celles qui attendent depuis le plus longtemps.
    const orderList = [...(d.orders || [])].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    root.innerHTML = `<div class="nba-in"><div class="nba-top"><button class="nba-back" type="button" id="nbaBack">← Retour</button><button class="nba-refresh" type="button" id="nbaRefresh">Actualiser</button></div><h1>Espace admin</h1><div id="nbaWallet">${walletCard(wallet)}</div><div id="nbaPricing" class="nba-in" style="gap:14px">${pricingSection(pricing)}</div><div id="nbaPacks" class="nba-in" style="gap:14px">${packsSection(packs)}</div>${stockCards()}<div class="nba-msg ${noteGood ? 'good' : ''}" id="nbaMsg" role="status">${esc(note)}</div>${stats(o.data)}<h2>Dépôts à vérifier</h2>${payments(d.payment_requests || [], d.permissions || {})}<h2>Retraits</h2>${withdrawals(d.withdrawals || [], d.permissions || {})}<h2>Commandes à traiter${orderList.length ? ` (${orderList.length})` : ''}</h2>${orders(orderList, d.permissions || {})}<h2>Services</h2>${services(d.services || [], d.permissions || {})}</div>`;
    root.querySelector('#nbaBack').onclick = close;
    root.querySelector('#nbaRefresh').onclick = () => { note = ''; load(); };
  }

  async function send(path, body, okText) {
    busy = true;
    root.querySelectorAll('[data-act]').forEach(b => { b.disabled = true; });
    try {
      const r = await api(auth, path, { method: 'POST', body: body || {} });
      if (r.data?.ok) { note = okText; noteGood = true; } else { note = msgFor(r.data?.status); noteGood = false; }
    } catch (error) { console.error('Action admin :', error); note = messageFor('server_error'); noteGood = false; }
    busy = false;
    await load();
  }

  const reasonForm = title => askForm({ title, submit: 'Valider', fields: [{ name: 'reason', label: 'Motif (optionnel)', maxLength: 200, optional: true }] });

  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    if (act === 'copy') {
      const ok = await copyText(b.dataset.copy || '');
      b.textContent = ok ? 'Copié ✓' : 'Échec';
      b.classList.toggle('done', ok);
      setTimeout(() => { b.textContent = 'Copier'; b.classList.remove('done'); }, 1800);
      return;
    }
    if (act === 'codm_show') {
      b.disabled = true;
      try {
        const r = await api(auth, `/api/admin/codm/${encodeURIComponent(id)}`);
        if (!r.data?.ok) { note = msgFor(r.data?.status); noteGood = false; const m = root.querySelector('#nbaMsg'); if (m) { m.textContent = note; m.classList.remove('good'); } b.disabled = false; return; }
        const d = r.data;
        b.parentElement.innerHTML = `<div class="nba-box">${plainField('Type de compte', d.account_type || '')}${plainField('Pack', d.pack || '')}${copyField('Identifiant', d.login)}${copyField('Mot de passe', d.password)}${copyField('WhatsApp', d.whatsapp || '')}</div>`;
      } catch (error) { console.error('Identifiants COD :', error?.message || error); b.disabled = false; }
      return;
    }
    if (act === 'wallet_check') { checkWallet(); return; }
    if (act === 'price_edit') { pricing.editing = id; paintPricing(); root.querySelector('[data-pf="rate_htg"]')?.focus(); return; }
    if (act === 'price_cancel') { pricing.editing = null; paintPricing(); return; }
    if (act === 'price_save') { if (!busy) savePricing(id); return; }
    if (act === 'pk_service') { if (!busy && id !== packs.service) loadPacks(id); return; }
    if (act === 'pk_toggle') {
      const it = packs.items?.find(x => x.code === id); if (!it) return;
      const e = packs.edits[id] || {};
      packs.edits[id] = { ...e, price: root.querySelector(`[data-pk="${globalThis.CSS.escape(id)}"]`)?.value.trim().replace(',', '.') ?? e.price, active: !(e.active ?? it.active) };
      paintPacks(); return;
    }
    if (act === 'pk_reset') { packs.edits = {}; packs.error = ''; paintPacks(); return; }
    if (act === 'pk_save') { if (!busy) savePacks(); return; }
    if (act === 'pk_adjust') { if (!busy) adjustPacks(); return; }
    if (busy) return;
    if (act === 'stock_sync') {
      const isApple = id === 'apple';
      const label = STOCK_SERVICES.find(s => s.id === id)?.title || 'Stock';
      busy = true;
      b.disabled = true;
      note = 'Synchronisation FazerCards en cours…'; noteGood = false;
      const m = root.querySelector('#nbaMsg'); if (m) m.textContent = note;
      try {
        const r = isApple
          ? await api(auth, '/api/stock/app-store', { method: 'POST', body: {} })
          : await api(auth, '/api/stock/provider', { method: 'POST', body: { service: id } });
        if (r.data?.ok) {
          note = `${label} synchronisé : ${r.data.mapped_packs} packs associés.`;
          noteGood = true;
        } else {
          const code = r.data?.error || r.data?.status || 'stock_sync_failed';
          const labels = { provider_configuration_missing: 'Clé FazerCards absente.', apple_us_category_not_found: 'Catégorie Apple USA introuvable chez FazerCards.', apple_category_ambiguous: 'Plusieurs catégories Apple USA trouvées : association à vérifier.', offer_mapping_incomplete: isApple ? 'Certaines offres Apple ne correspondent pas exactement aux packs Nova Boost.' : `Certaines offres ne correspondent pas exactement aux packs Nova Boost${Array.isArray(r.data?.unmapped) && r.data.unmapped.length ? ` : ${r.data.unmapped.join(', ')}` : ''}.`, no_packs_visible: 'Aucun pack visible : vérifie le rôle administrateur.', unknown_service: 'Service inconnu.', provider_offers_invalid: 'Réponse FazerCards invalide.', provider_unavailable: 'FazerCards ne répond pas correctement.', unauthenticated: 'Session administrateur expirée.', forbidden: 'Accès administrateur refusé.' };
          note = labels[code] || `Échec de synchronisation : ${code}`;
          noteGood = false;
        }
      } catch (error) { console.error('Synchronisation stock :', error); note = 'Impossible de contacter le service de synchronisation.'; noteGood = false; }
      busy = false;
      await load();
      return;
    }
    if (act === 'pay_approve') {
      if (!window.confirm('Approuver ce dépôt ? Le solde du client sera crédité.')) return;
      return send(`/api/admin/payment-requests/${id}/approve`, {}, 'Dépôt approuvé.');
    }
    if (act === 'pay_reject') {
      const v = await reasonForm('Rejeter ce dépôt'); if (!v) return;
      return send(`/api/admin/payment-requests/${id}/reject`, { reason: v.reason }, 'Dépôt rejeté.');
    }
    if (act === 'wd_lock') {
      if (!window.confirm('Verrouiller ce retrait avant paiement ?')) return;
      return send(`/api/admin/withdrawals/${id}/lock`, {}, 'Retrait verrouillé.');
    }
    if (act === 'wd_complete') {
      const v = await askForm({ title: 'Retrait payé', text: 'Indique la référence du paiement effectué.', submit: 'Confirmer', fields: [{ name: 'ref', label: 'Référence du paiement', maxLength: 200 }] });
      if (!v) return;
      const queue = await api(auth, '/api/admin/queue');
      const withdrawal = (queue.data?.withdrawals || []).find(w => w.id === id);
      if (!withdrawal?.payout_nonce) { note = 'Jeton de paiement introuvable. Actualise la liste avant de confirmer.'; noteGood = false; await load(); return; }
      return send(`/api/admin/withdrawals/${id}/complete`, { provider_reference: v.ref, payout_nonce: withdrawal.payout_nonce }, 'Retrait marqué comme payé.');
    }
    if (act === 'wd_fail') {
      const v = await reasonForm('Retrait en échec'); if (!v) return;
      return send(`/api/admin/withdrawals/${id}/fail`, { reason: v.reason }, 'Retrait marqué en échec.');
    }
    if (act === 'ord_finish') {
      if (!window.confirm('As-tu bien envoyé cette commande au client ?\nElle passera directement à « Terminée ».')) return;
      busy = true;
      root.querySelectorAll('[data-act]').forEach(x => { if (x.dataset.act !== 'copy') x.disabled = true; });
      try {
        const step1 = await api(auth, `/api/admin/orders/${id}/status`, { method: 'POST', body: { status: 'processing' } });
        if (!step1.data?.ok) { note = msgFor(step1.data?.status); noteGood = false; }
        else {
          const step2 = await api(auth, `/api/admin/orders/${id}/status`, { method: 'POST', body: { status: 'completed' } });
          if (step2.data?.ok) { note = 'Commande terminée.'; noteGood = true; }
          else { note = `Commande mise « En cours », mais pas terminée : ${msgFor(step2.data?.status)}`; noteGood = false; }
        }
      } catch (error) { console.error('Action admin :', error); note = messageFor('server_error'); noteGood = false; }
      busy = false;
      await load();
      return;
    }
    if (act === 'ord_status') {
      const next = b.dataset.status;
      if (!next) return;
      const text = next === 'failed' || next === 'cancelled'
        ? `« ${b.textContent.trim()} » cette commande ? Le client sera remboursé sur son solde.`
        : `Changer le statut de cette commande : « ${b.textContent.trim()} » ?`;
      if (!window.confirm(text)) return;
      return send(`/api/admin/orders/${id}/status`, { status: next }, 'Statut mis à jour.');
    }
    if (act === 'ord_codes') {
      const v = await askForm({ title: 'Livrer les codes', text: 'Sépare les codes par des virgules.', submit: 'Livrer', fields: [{ name: 'codes', label: 'Codes', maxLength: 1000 }] });
      if (!v) return;
      const codes = v.codes.split(/[,\n;]+/).map(c => c.trim()).filter(Boolean);
      if (!codes.length) { note = msgFor('invalid_codes'); noteGood = false; const m = root.querySelector('#nbaMsg'); if (m) { m.textContent = note; m.classList.remove('good'); } return; }
      return send(`/api/admin/orders/${id}/gift-codes`, { codes }, 'Codes livrés.');
    }
    if (act === 'ord_refund') {
      const v = await reasonForm('Rembourser cette commande'); if (!v) return;
      return send(`/api/admin/orders/${id}/refund`, { reason: v.reason }, 'Commande remboursée.');
    }
    if (act === 'svc_toggle') {
      const active = b.dataset.active === '1';
      if (!window.confirm(active ? 'Activer ce service ?' : 'Désactiver ce service ? Il ne sera plus commandable.')) return;
      return send(`/api/admin/services/${encodeURIComponent(id)}/active`, { active }, active ? 'Service activé.' : 'Service désactivé.');
    }
  });

  await load();
  checkWallet();
  loadPricing();
  loadPacks();
}

// ---- Entrée : un bouton « Espace admin » dans l'onglet Compte, pour les comptes autorisés seulement ----
let adminCache = { ok: false, at: 0 }, probing = false;

async function isAdmin() {
  if (Date.now() - adminCache.at < 60000) return adminCache.ok;
  try {
    const r = await api(auth, '/api/admin/overview');
    adminCache = { ok: r.data?.ok === true, at: Date.now() };
  } catch { adminCache = { ok: false, at: Date.now() }; }
  return adminCache.ok;
}

async function ensureButton() {
  const anchor = document.getElementById('changePinBtn');
  if (!anchor || document.getElementById('nbAdminBtn') || probing) return;
  probing = true;
  try {
    if (!(await isAdmin())) return;
    const again = document.getElementById('changePinBtn');
    if (!again || document.getElementById('nbAdminBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'nbAdminBtn';
    btn.className = 'account-row nb-setting';
    btn.innerHTML = '<span class="account-row-icon blue"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.8h4l.55 2.15a7.5 7.5 0 0 1 1.55.9l2.1-.75 2 3.45-1.55 1.55a7.5 7.5 0 0 1 0 1.8l1.55 1.55-2 3.45-2.1-.75a7.5 7.5 0 0 1-1.55.9L14 19.2h-4l-.55-2.15a7.5 7.5 0 0 1-1.55-.9l-2.1.75-2-3.45 1.55-1.55a7.5 7.5 0 0 1 0-1.8L3.8 8.55l2-3.45 2.1.75a7.5 7.5 0 0 1 1.55-.9L10 2.8Z"/><circle cx="12" cy="11.5" r="2.5"/></svg></span><span class="account-row-copy"><strong>Espace admin</strong><small>Dépôts, retraits, commandes et services</small></span><span class="account-row-arrow" aria-hidden="true">›</span>';
    btn.addEventListener('click', () => openAdmin());
    again.before(btn);
  } finally { probing = false; }
}

const host = document.getElementById('app');
if (host) new MutationObserver(() => { ensureButton(); }).observe(host, { childList: true, subtree: true });
