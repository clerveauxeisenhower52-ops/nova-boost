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
.nba-top{display:flex;align-items:center;justify-content:space-between;gap:10px}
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
.nba-btn:disabled{opacity:.5;cursor:not-allowed}
.nba-empty{padding:14px;border-radius:14px;border:1px dashed #2b3a55;color:#aeb4c2;font-size:13px}
.nba-msg{min-height:18px;font-size:13px;font-weight:600;color:#ff9db3}
.nba-msg.good{color:#63dfbd}
.nba-tag{font-size:11px;font-weight:800;padding:3px 8px;border-radius:20px;background:#172a4b;color:#8fc0ff;white-space:nowrap}
.nba-sw{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:14px;border:1px solid #2b3a55;background:#10141e}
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

// Transitions de statut autorisées par la fonction SQL nova_admin_order_status.
const ORDER_NEXT = {
  pending: [['processing', 'Mettre en cours', 'ok'], ['failed', 'Échec', 'bad'], ['cancelled', 'Annuler', 'bad']],
  processing: [['completed', 'Terminer', 'ok'], ['failed', 'Échec', 'bad'], ['cancelled', 'Annuler', 'bad']]
};
const statusButtons = o => (ORDER_NEXT[o.status] || []).map(([s, label, cls]) => button('ord_status', o.id, label, cls, `data-status="${s}"`)).join('');

function payments(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucune demande de dépôt en attente.</div>';
  return list.map(p => `<div class="nba-card"><div class="nba-line"><b>${esc(htg(p.amount_usd))}</b><span class="nba-tag">${esc(p.method || '')}</span></div><div class="nba-meta">${who(p)} · ${esc(date(p.created_at))}${p.reference ? `<br>Référence : ${esc(p.reference)}` : ''}</div><div class="nba-acts">${permissions.can_finance_actions ? button('pay_approve', p.id, 'Approuver', 'ok') + button('pay_reject', p.id, 'Rejeter', 'bad') : '<span class="nba-meta">Consultation uniquement</span>'}</div></div>`).join('');
}

function withdrawals(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucun retrait en attente.</div>';
  return list.map(w => `<div class="nba-card"><div class="nba-line"><b>${esc(htg(w.amount_usd))}</b><span class="nba-tag">${esc(w.network || '')} · ${w.status === 'processing' ? 'En cours' : 'En attente'}</span></div><div class="nba-meta">${who(w)} · ${esc(date(w.created_at))}<br>Destination : ${esc(w.destination || '')}</div><div class="nba-acts">${permissions.can_finance_actions ? (w.status === 'pending' ? button('wd_lock', w.id, 'Verrouiller', 'ok') : button('wd_complete', w.id, 'Marquer payé', 'ok', w.payout_nonce ? '' : 'disabled')) + button('wd_fail', w.id, 'Échec + remboursement', 'bad') : '<span class="nba-meta">Consultation uniquement</span>'}</div></div>`).join('');
}

function orders(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucune commande à traiter.</div>';
  return list.map(o => {
    const target = o.target && typeof o.target === 'object' ? (o.target.account ?? JSON.stringify(o.target)) : (o.target ?? '');
    return `<div class="nba-card"><div class="nba-line"><b>${esc(o.service_name || o.service_code || 'Commande')} · ${esc(htg(o.amount_usd))}</b><span class="nba-tag">${esc(o.status)}</span></div><div class="nba-meta">${who(o)} · ${esc(date(o.created_at))}${target ? `<br>Compte visé : ${esc(target)}` : ''}</div><div class="nba-acts">${permissions.can_manage_orders ? statusButtons(o) + (o.service_category === 'gift' ? button('ord_codes', o.id, 'Livrer les codes', 'ok') : '') : ''}${permissions.can_finance_actions ? button('ord_refund', o.id, 'Rembourser', 'bad') : ''}${!permissions.can_manage_orders && !permissions.can_finance_actions ? '<span class="nba-meta">Consultation uniquement</span>' : ''}</div></div>`;
  }).join('');
}

function services(list, permissions = {}) {
  if (!list.length) return '<div class="nba-empty">Aucun service.</div>';
  return list.map(s => `<div class="nba-sw"><div><b>${esc(s.name)}</b><div class="nba-meta">${esc(s.code)} · ${s.is_active ? 'Actif' : 'Inactif'}</div></div>${permissions.can_manage_services ? button('svc_toggle', s.code, s.is_active ? 'Désactiver' : 'Activer', s.is_active ? 'bad' : 'ok', `data-active="${s.is_active ? '0' : '1'}"`) : '<span class="nba-meta">Consultation uniquement</span>'}</div>`).join('');
}

function stats(o) {
  const by = o.orders_by_status && typeof o.orders_by_status === 'object' ? Object.entries(o.orders_by_status).map(([k, v]) => `${esc(k)} : ${esc(v)}`).join(' · ') : '';
  return `<div class="nba-stats"><div class="nba-stat"><strong>${esc(o.users ?? '—')}</strong><span>Utilisateurs</span></div><div class="nba-stat"><strong>${esc(htg(o.wallet_total_usd))}</strong><span>Total des portefeuilles</span></div><div class="nba-stat"><strong>${esc(o.pending_payment_requests ?? '—')}</strong><span>Dépôts en attente</span></div><div class="nba-stat"><strong>${esc(o.pending_withdrawals ?? '—')}</strong><span>Retraits en attente</span></div><div class="nba-stat"><strong>${esc(o.active_services ?? '—')}</strong><span>Services actifs</span></div></div>${by ? `<p class="nba-meta">Commandes par statut — ${by}</p>` : ''}`;
}

// Synchronisation du stock fournisseur (lecture seule chez FazerCards) : une ligne par service.
const STOCK_SERVICES = [
  { id: 'apple', title: 'Stock Apple Gift Card' },
  { id: 'netflix_card_usd', title: 'Stock Netflix' },
  { id: 'nintendo_eshop_usa', title: 'Stock Nintendo eShop' }
];
const stockCards = () => STOCK_SERVICES.map(s => `<div class="nba-card"><div class="nba-line"><div><b>${esc(s.title)}</b><div class="nba-meta">Actualiser les offres et les stocks depuis FazerCards</div></div>${button('stock_sync', s.id, 'Synchroniser', 'ok')}</div></div>`).join('');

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
    root.innerHTML = `<div class="nba-in"><div class="nba-top"><button class="nba-back" type="button" id="nbaBack">← Retour</button><button class="nba-refresh" type="button" id="nbaRefresh">Actualiser</button></div><h1>Espace admin</h1>${stockCards()}<div class="nba-msg ${noteGood ? 'good' : ''}" id="nbaMsg" role="status">${esc(note)}</div>${stats(o.data)}<h2>Dépôts à vérifier</h2>${payments(d.payment_requests || [], d.permissions || {})}<h2>Retraits</h2>${withdrawals(d.withdrawals || [], d.permissions || {})}<h2>Commandes à traiter</h2>${orders(d.orders || [], d.permissions || {})}<h2>Services</h2>${services(d.services || [], d.permissions || {})}</div>`;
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
    if (!b || busy) return;
    const act = b.dataset.act, id = b.dataset.id;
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
    if (act === 'ord_status') {
      const next = b.dataset.status;
      if (!next) return;
      if (!window.confirm(`Changer le statut de cette commande : « ${b.textContent.trim()} » ?`)) return;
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
