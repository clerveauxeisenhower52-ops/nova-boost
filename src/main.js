/* Nova Boost - front-end connecté aux API Worker */
import { createAuthClient } from '@neon/neon-js/auth';
import { configureAuth, getWallet, getTransactions, getServices, getPacks, getOrders, getGiftCodes, getNotifications, markNotificationRead, getPinStatus } from './api.js';

const auth = createAuthClient(import.meta.env.VITE_NEON_AUTH_URL || 'https://ep-broad-smoke-bb3mb9zz.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth');
configureAuth(auth);
const app = document.getElementById('app');
const modal = document.getElementById('modal');
const authForm = document.getElementById('authForm');
const authNotice = document.getElementById('authNotice');
const authSubmit = document.getElementById('authSubmit');
const nameField = document.getElementById('nameField');
const headerBalance = document.getElementById('headerBalance');

let activeTab = 'home';
let activeCategory = 'all';
let searchText = '';
let currentUser = null;
let modalMode = 'login';
let wallet = null;
let transactions = [];
let services = [];
let orders = [];
let giftCodes = [];
let notifications = [];
let loading = false;
let selectedServiceCode = null;
let selectedPacks = [];
let activeTxFilter = 'all';

function esc(v = '') { return String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function money(v) { return `${Number(v || 0).toLocaleString('fr-HT', { maximumFractionDigits: 2 })} HTG`; }
function showNotice(message, isError = false) { authNotice.textContent = message; authNotice.classList.toggle('error', isError); authNotice.hidden = false; }

function openAuth(mode = 'login') {
  modalMode = mode;
  document.getElementById('modalTitle').textContent = mode === 'signup' ? 'Créer un compte' : 'Connexion';
  document.getElementById('modalText').textContent = mode === 'signup' ? 'Créez votre espace personnel Nova Boost.' : 'Connectez-vous à votre espace Nova Boost.';
  document.getElementById('modalIntro').hidden = false;
  authForm.hidden = false;
  nameField.hidden = mode !== 'signup';
  document.getElementById('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  authSubmit.textContent = mode === 'signup' ? 'Créer mon compte' : 'Se connecter';
  authNotice.hidden = true;
  modal.classList.add('open');
}

function closeAuth() { modal.classList.remove('open'); }

function setTab(tab) { activeTab = tab; document.querySelectorAll('.navitem').forEach(b => b.classList.toggle('active', b.dataset.tab === tab)); render(); window.scrollTo({ top: 0, behavior: 'instant' }); }

function serviceCard(service) {
  const code = service.code || service.service_code || '';
  const label = service.is_auto || service.auto ? '<span class="tag">Auto</span>' : '';
  const active = service.is_active === true || service.active === true;
  const action = !currentUser ? 'data-auth="login"' : `data-service="${esc(code)}"`;
  return `<article class="service-card"><div class="service-art ${esc(service.style || 'games')}"><span class="art-symbol">${esc(service.symbol || 'N')}</span></div><div class="service-info"><h3 class="service-name">${esc(service.name || service.service_name || 'Service')} ${label}</h3><button class="order-btn" ${action} ${active ? '' : 'disabled'}>${!active ? 'INDISPONIBLE' : currentUser ? 'VOIR LES PACKS' : 'SE CONNECTER'}</button></div></article>`;
}

function servicesPage() {
  const filtered = services.filter(s => {
    const name = String(s.name || s.service_name || '');
    const category = String(s.category || s.category_name || 'finance').toLowerCase();
    return (activeCategory === 'all' || category === activeCategory) && name.toLowerCase().includes(searchText.toLowerCase());
  });
  return `<div class="eyebrow">Services</div><h1 class="page-title">Quel service souhaites-tu utiliser ?</h1><p class="sub">Choisis un service actif pour consulter ses packs.</p><label class="search-label" for="serviceSearch">Trouver un service</label><input class="search" id="serviceSearch" placeholder="⌕  Rechercher un service..." value="${esc(searchText)}"><p class="hint">Les services inactifs restent indisponibles.</p><div class="chips"><button class="chip ${activeCategory === 'all' ? 'active' : ''}" data-category="all">Tout</button><button class="chip ${activeCategory === 'finance' ? 'active' : ''}" data-category="finance">💱 Échange</button><button class="chip ${activeCategory === 'games' ? 'active' : ''}" data-category="games">🎮 Jeux</button><button class="chip ${activeCategory === 'gift' ? 'active' : ''}" data-category="gift">🎁 Gift Card</button></div><div class="service-grid">${filtered.map(serviceCard).join('') || '<div class="empty">Aucun service trouvé.</div>'}</div>${selectedServiceCode ? `<section class="panel"><h2>Offres disponibles</h2><div class="pack-grid">${selectedPacks.map(p => `<div class="transaction"><div><strong>${esc(p.label || p.code)}</strong><small>${esc(p.quantity ? `Quantité : ${p.quantity}` : p.kind || 'Pack')}</small></div><div class="amount">${esc(money(p.price_htg))}</div></div>`).join('') || '<div class="empty">Aucun pack actif pour ce service.</div>'}</div><p class="hint">Les commandes restent suspendues tant que la livraison fournisseur et les opérations financières ne sont pas validées.</p></section>` : ''}`;
}

function homePage() {
  return `<div class="eyebrow">Bienvenue sur Nova Boost</div><h1 class="page-title">Tout ton univers numérique, au même endroit.</h1><p class="sub">Accède à tes services, consulte ton portefeuille et retrouve tes commandes depuis une seule interface.</p><div class="balance-card"><div class="muted">Solde disponible</div><div class="balance-value">${wallet ? esc(money(wallet.balance)) : '— — — HTG'}</div><div class="muted">${currentUser ? 'Portefeuille connecté.' : 'Connecte-toi pour accéder à ton portefeuille.'}</div><button class="wide-btn primary" data-go="wallet">Voir mon portefeuille</button></div><h2 class="section-title">Accès rapide</h2><div class="stats"><button class="stat" data-go="services"><strong>▦</strong><span>Services</span></button><button class="stat" data-go="orders"><strong>▤</strong><span>Mes commandes</span></button><button class="stat" data-go="gifts"><strong>♙</strong><span>Gift Codes</span></button><button class="stat" data-go="account"><strong>♙</strong><span>Mon compte</span></button></div><h2 class="section-title">Services populaires</h2><div class="service-grid">${services.slice(0, 4).map(serviceCard).join('') || '<div class="empty">Aucun service disponible.</div>'}</div>`;
}

function walletPage() {
  const filtered = transactions.filter(t => activeTxFilter === 'all' ||
    (activeTxFilter === 'deposits' && ['credit','deposit','refund','transfer_in'].includes(String(t.type).toLowerCase())) ||
    (activeTxFilter === 'purchases' && ['debit','purchase'].includes(String(t.type).toLowerCase())) ||
    (activeTxFilter === 'transfers' && String(t.type).toLowerCase().startsWith('transfer')));
  const txs = filtered.slice(0, 30).map(t => `<div class="transaction"><div><strong>${esc(t.description || t.type || 'Mouvement')}</strong><small>${esc(new Date(t.created_at || Date.now()).toLocaleString('fr-HT'))}</small></div><div class="amount">${['credit','refund','transfer_in','deposit'].includes(String(t.type).toLowerCase()) ? '+' : '-'}${esc(money(t.amount_usd ?? t.amount))}</div></div>`).join('');
  return `<div class="eyebrow">Portefeuille</div><h1 class="page-title">Mon portefeuille</h1><p class="sub">Consulte ton solde et retrouve les mouvements de ton compte.</p><div class="balance-card"><div class="muted">Solde disponible</div><div class="balance-value">${wallet ? esc(money(wallet.balance)) : '— — — HTG'}</div><div class="muted">${wallet?.isFrozen ? 'Portefeuille temporairement gelé.' : 'Portefeuille connecté.'}</div></div><div class="panel"><h2>Transactions</h2><div class="filters"><button class="filter ${activeTxFilter === 'all' ? 'active' : ''}" data-tx-filter="all">Tout</button><button class="filter ${activeTxFilter === 'deposits' ? 'active' : ''}" data-tx-filter="deposits">Dépôts</button><button class="filter ${activeTxFilter === 'purchases' ? 'active' : ''}" data-tx-filter="purchases">Achats</button><button class="filter ${activeTxFilter === 'transfers' ? 'active' : ''}" data-tx-filter="transfers">Transferts</button></div>${txs || '<div class="empty">Aucune transaction dans cette catégorie.</div>'}</div>`;
}

function ordersPage() {
  const rows = orders.map(o => `<div class="transaction"><div><strong>${esc(o.service_name || o.service_code || 'Commande')}</strong><small>${esc(new Date(o.created_at || Date.now()).toLocaleString('fr-HT'))} · ${esc(o.status || 'pending')}</small></div><div class="amount">${esc(money(o.amount_usd ?? o.amount))}</div></div>`).join('');
  return `<div class="eyebrow">Commandes</div><h1 class="page-title">Mes commandes</h1><p class="sub">Retrouve ici le suivi de tes commandes.</p><div class="panel">${rows || '<div class="empty">Aucune commande pour le moment.</div>'}</div>`;
}

function giftsPage() {
  const rows = giftCodes.map(g => `<div class="transaction"><div><strong>${esc(g.service_name || g.name || 'Gift code')}</strong><small>${esc(g.code || '')}</small></div><div class="amount">${esc(money(g.amount_usd ?? g.amount ?? 0))}</div></div>`).join('');
  return `<div class="eyebrow">Gift Codes</div><h1 class="page-title">Mes Gift Codes</h1><p class="sub">Retrouve et consulte tes cartes cadeaux.</p><div class="panel">${rows || '<div class="empty">Aucun Gift Code pour le moment.</div>'}</div>`;
}

function notificationsPage() {
  const rows = notifications.map(n => `<button class="setting" data-notification="${esc(n.id || '')}"><span class="setting-icon">♢</span><span>${esc(n.title || n.message || 'Notification')}<small>${esc(n.body || n.created_at || '')}</small></span><span class="arrow">${n.is_read || n.isRead ? '✓' : '•'}</span></button>`).join('');
  return `<div class="eyebrow">Notifications</div><h1 class="page-title">Mes notifications</h1><p class="sub">Tes informations et mises à jour Nova Boost.</p><div class="panel">${rows || '<div class="empty">Aucune notification.</div>'}</div>`;
}

function accountPage() {
  const email = currentUser?.email || '';
  const displayName = currentUser?.name || (email ? email.split('@')[0] : 'Visiteur');
  const initials = displayName.split(/[ ._-]/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('') || 'N';
  return `<div class="profile-hero"><div class="avatar">${esc(initials)}</div><h2>${esc(displayName)}</h2><div class="muted">${esc(email || 'Connecte-toi pour accéder à ton compte')}</div></div><div class="stats"><div class="stat"><strong>${orders.length}</strong><span>Commandes</span></div><div class="stat"><strong>${notifications.filter(n => !n.is_read && !n.isRead).length}</strong><span>Notifications</span></div></div>${!currentUser ? `<div class="panel dark"><h2>Accéder à ton espace</h2><p class="muted">Connecte-toi ou crée un compte.</p><button class="wide-btn primary" data-auth="login">Connexion</button><button class="wide-btn" data-auth="signup">Créer un compte</button></div>` : ''}<h2 class="section-title">Mon espace</h2><div class="setting-list"><button class="setting" data-go="orders"><span class="setting-icon">☷</span><span>Mes commandes<small>Historique de tes commandes</small></span><span class="arrow">›</span></button><button class="setting" data-go="wallet"><span class="setting-icon">▣</span><span>Portefeuille<small>Solde et transactions</small></span><span class="arrow">›</span></button>${currentUser ? '<button class="setting danger" id="signOutBtn"><span class="setting-icon">⇥</span><span>Déconnexion<small>Quitter ton compte</small></span><span class="arrow">›</span></button>' : ''}</div>`;
}

function render() {
  const pages = { home: homePage, services: servicesPage, orders: ordersPage, gifts: giftsPage, wallet: walletPage, account: accountPage, notifications: notificationsPage };
  app.innerHTML = (pages[activeTab] || homePage)();
  headerBalance.textContent = wallet ? money(wallet.balance) : 'Portefeuille';
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.go)));
  document.querySelectorAll('[data-auth]').forEach(b => b.addEventListener('click', () => openAuth(b.dataset.auth)));
  document.querySelectorAll('[data-category]').forEach(b => b.addEventListener('click', () => { activeCategory = b.dataset.category; render(); }));
  document.querySelectorAll('[data-service]').forEach(b => b.addEventListener('click', async () => {
    const code = b.dataset.service;
    if (!code || b.disabled) return;
    selectedServiceCode = code;
    b.disabled = true;
    try {
      const result = await getPacks(code);
      selectedPacks = Array.isArray(result) ? result : (result.packs || []);
    } catch (error) {
      selectedPacks = [];
      console.error('Chargement des packs :', error);
    } finally {
      render();
    }
  }));
  document.querySelectorAll('[data-tx-filter]').forEach(b => b.addEventListener('click', () => { activeTxFilter = b.dataset.txFilter; render(); }));
  document.querySelectorAll('[data-notification]').forEach(b => b.addEventListener('click', async () => {
    const id = b.dataset.notification;
    if (!id) return;
    try {
      await markNotificationRead(id);
      notifications = notifications.map(n => String(n.id) === id ? { ...n, is_read: true, isRead: true } : n);
      render();
    } catch (error) { console.error('Lecture notification :', error); }
  }));
  const search = document.getElementById('serviceSearch');
  if (search) search.addEventListener('input', e => { const c = e.target.selectionStart; searchText = e.target.value; render(); const n = document.getElementById('serviceSearch'); n.focus(); n.setSelectionRange(c, c); });
  document.getElementById('signOutBtn')?.addEventListener('click', signOut);
}

async function loadUserData() {
  if (!currentUser || loading) return;
  loading = true;
  const tasks = await Promise.allSettled([getWallet(), getTransactions(), getServices(), getOrders(), getGiftCodes(), getNotifications()]);
  const [w, tx, sv, or, gc, nt] = tasks;
  if (w.status === 'fulfilled') wallet = w.value; else console.error('Portefeuille :', w.reason);
  if (tx.status === 'fulfilled') transactions = tx.value; else console.error('Transactions :', tx.reason);
  if (sv.status === 'fulfilled') services = sv.value; else console.error('Services :', sv.reason);
  if (or.status === 'fulfilled') orders = or.value; else console.error('Commandes :', or.reason);
  if (gc.status === 'fulfilled') giftCodes = gc.value; else console.error('Gift Codes :', gc.reason);
  if (nt.status === 'fulfilled') notifications = nt.value; else console.error('Notifications :', nt.reason);
  loading = false;
  render();
}

async function signOut() {
  const { error } = await auth.signOut();
  if (error) { window.alert(error.message || 'Déconnexion impossible.'); return; }
  currentUser = null; wallet = null; transactions = []; orders = []; giftCodes = []; notifications = [];
  render();
}

document.querySelectorAll('.navitem').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
document.getElementById('closeModal').addEventListener('click', closeAuth);
modal.addEventListener('click', e => { if (e.target === modal) closeAuth(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAuth(); });
document.getElementById('notificationBtn').addEventListener('click', () => setTab('notifications'));

authForm.addEventListener('submit', async e => {
  e.preventDefault();
  authSubmit.disabled = true;
  authSubmit.textContent = 'Veuillez patienter…';
  authNotice.hidden = true;
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  try {
    const result = modalMode === 'signup' ? await auth.signUp.email({ email, password, name: document.getElementById('fullName').value.trim() }) : await auth.signIn.email({ email, password });
    if (result.error) throw new Error(result.error.message || 'Authentification impossible.');
    let user = result.data?.user || null;
    if (!user) { const s = await auth.getSession(); if (!s.error) user = s.data?.user || null; }
    currentUser = user;
    showNotice(modalMode === 'signup' ? 'Compte créé avec succès.' : 'Connexion réussie.');
    await loadUserData();
    setTimeout(closeAuth, 900);
  } catch (error) { showNotice(error.message || 'Une erreur est survenue.', true); }
  finally { authSubmit.disabled = false; authSubmit.textContent = modalMode === 'signup' ? 'Créer mon compte' : 'Se connecter'; }
});

(async () => {
  render();
  try {
    services = await getServices();
    render();
  } catch (e) { console.error('Catalogue public indisponible :', e); }
  try {
    const { data } = await auth.getSession();
    currentUser = data?.user || null;
    await loadUserData();
  } catch (e) { console.error('Session non restaurée :', e); }
})();
