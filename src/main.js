/* Nova Boost - front-end connecté aux API Worker */
import { createAuthClient } from '@neon/neon-js/auth';
import { configureAuth, getWallet, getTransactions, getServices, getPacks, getOrders, getGiftCodes, getNotifications, markNotificationRead, createRequestId } from './api.js';

const auth = createAuthClient('https://ep-broad-smoke-bb3mb9zz.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth');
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
  const label = service.is_auto || service.auto ? '<span class="tag">Auto</span>' : '';
  return `<article class="service-card"><div class="service-art ${esc(service.style || 'games')}"><span class="art-symbol">${esc(service.symbol || 'N')}</span></div><div class="service-info"><h3 class="service-name">${esc(service.name || service.service_name || 'Service')} ${label}</h3><button class="order-btn" data-service="${esc(service.service_code || service.code || service.name || '')}">COMMANDER</button></div></article>`;
}

function servicesPage() {
  const filtered = services.filter(s => {
    const name = String(s.name || s.service_name || '');
    const category = String(s.category || s.category_name || 'finance').toLowerCase();
    return (activeCategory === 'all' || category === activeCategory) && name.toLowerCase().includes(searchText.toLowerCase());
  });
  return `<div class="eyebrow">Services</div><h1 class="page-title">Quel service souhaites-tu utiliser ?</h1><p class="sub">Choisis ton service et retrouve les informations de commande dans ton espace Nova Boost.</p><label class="search-label" for="serviceSearch">Trouver un service</label><input class="search" id="serviceSearch" placeholder="⌕  Rechercher un service..." value="${esc(searchText)}"><p class="hint">Recherche parmi les services disponibles.</p><div class="chips"><button class="chip ${activeCategory === 'all' ? 'active' : ''}" data-category="all">Tout</button><button class="chip ${activeCategory === 'finance' ? 'active' : ''}" data-category="finance">💱 Échange</button><button class="chip ${activeCategory === 'games' ? 'active' : ''}" data-category="games">🎮 Jeux</button><button class="chip ${activeCategory === 'gift' ? 'active' : ''}" data-category="gift">🎁 Gift Card</button></div><div class="service-grid">${filtered.map(serviceCard).join('') || '<div class="empty">Aucun service trouvé.</div>'}</div>`;
}

function homePage() {
  return `<div class="eyebrow">Bienvenue sur Nova Boost</div><h1 class="page-title">Tout ton univers numérique, au même endroit.</h1><p class="sub">Accède à tes services, consulte ton portefeuille et retrouve tes commandes depuis une seule interface.</p><div class="balance-card"><div class="muted">Solde disponible</div><div class="balance-value">${wallet ? esc(money(wallet.balance)) : '— — — HTG'}</div><div class="muted">${currentUser ? 'Portefeuille connecté.' : 'Connecte-toi pour accéder à ton portefeuille.'}</div><button class="wide-btn primary" data-go="wallet">Voir mon portefeuille</button></div><h2 class="section-title">Accès rapide</h2><div class="stats"><button class="stat" data-go="services"><strong>▦</strong><span>Services</span></button><button class="stat" data-go="orders"><strong>▤</strong><span>Mes commandes</span></button><button class="stat" data-go="gifts"><strong>♙</strong><span>Gift Codes</span></button><button class="stat" data-go="account"><strong>♙</strong><span>Mon compte</span></button></div><h2 class="section-title">Services populaires</h2><div class="service-grid">${services.slice(0, 4).map(serviceCard).join('') || '<div class="empty">Aucun service disponible.</div>'}</div>`;
}

function walletPage() {
  const txs = transactions.slice(0, 30).map(t => `<div class="transaction"><div><strong>${esc(t.description || t.type || 'Mouvement')}</strong><small>${esc(new Date(t.created_at || Date.now()).toLocaleString('fr-HT'))}</small></div><div class="amount">${t.type === 'credit' || t.type === 'refund' || t.type === 'transfer_in' ? '+' : '-'}${esc(money(t.amount_usd ?? t.amount))}</div></div>`).join('');
  return `<div class="eyebrow">Portefeuille</div><h1 class="page-title">Mon portefeuille</h1><p class="sub">Consulte ton solde et retrouve les mouvements de ton compte.</p><div class="balance-card"><div class="muted">Solde disponible</div><div class="balance-value">${wallet ? esc(money(wallet.balance)) : '— — — HTG'}</div><div class="muted">${wallet?.isFrozen ? 'Portefeuille temporairement gelé.' : 'Portefeuille connecté.'}</div></div><div class="panel"><h2>Transactions</h2><div class="filters"><button class="filter active">Tout</button><button class="filter">Dépôts</button><button class="filter">Achats</button><button class="filter">Transferts</button></div>${txs || '<div class="empty">Aucune transaction à afficher.</div>'}</div>`;
}

function orderProgress(order) {
  const status = String(order.status || 'pending').toLowerCase();
  const failed = ['failed', 'cancelled', 'refunded'].includes(status);
  const complete = status === 'completed';
  const steps = [
    { label: 'Commande enregistrée', done: true },
    { label: 'Préparation', done: ['processing', 'completed'].includes(status) },
    { label: 'Code disponible', done: complete }
  ];
  const stepMarkup = steps.map((step, index) => `<div class="order-step ${step.done ? 'done' : ''}"><span class="step-dot">${step.done ? '✓' : index + 1}</span><span>${step.label}</span></div>`).join('');
  const stateLabel = failed
    ? (status === 'refunded' ? 'Remboursée' : status === 'cancelled' ? 'Annulée' : 'Échec')
    : complete ? 'Livrée' : status === 'processing' ? 'En préparation' : 'En attente';
  return `<article class="order-card"><div class="order-head"><div><strong>${esc(order.service_name || order.service_code || 'Commande')}</strong><small>${esc(new Date(order.created_at || Date.now()).toLocaleString('fr-HT'))}</small></div><span class="order-status ${failed ? 'failed' : complete ? 'complete' : ''}">${stateLabel}</span></div><div class="order-steps ${failed ? 'stopped' : ''}">${stepMarkup}</div><div class="order-foot"><span>Commande #${esc(String(order.id || '').slice(0, 8) || '—')}</span><strong>${esc(money(order.amount_usd ?? order.amount))}</strong></div></article>`;
}

function ordersPage() {
  const rows = orders.map(orderProgress).join('');
  return `<div class="eyebrow">Commandes</div><h1 class="page-title">Mes commandes</h1><p class="sub">Suis chaque étape jusqu'à la livraison de ta commande.</p><div class="orders-list">${rows || '<div class="empty">Aucune commande pour le moment.</div>'}</div>`;
}

function giftsPage() {
  const rows = giftCodes.map(g => `<div class="gift-code-card"><div><strong>${esc(g.service_name || 'Gift Code')}</strong><small>${esc(new Date(g.created_at || Date.now()).toLocaleString('fr-HT'))}</small><code>${esc(g.code || '')}</code></div><button class="copy-code" type="button" data-copy-code="${esc(g.code || '')}">Copier</button></div>`).join('');
  return `<div class="eyebrow">Gift Codes</div><h1 class="page-title">Mes Gift Codes</h1><p class="sub">Tes cartes cadeaux livrées sont disponibles ici.</p><div class="panel">${rows || '<div class="empty">Aucun Gift Code pour le moment.</div>'}</div>`;
}

function accountPage() {
  const email = currentUser?.email || '';
  const displayName = currentUser?.name || (email ? email.split('@')[0] : 'Visiteur');
  const initials = displayName.split(/[ ._-]/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('') || 'N';
  return `<div class="profile-hero"><div class="avatar">${esc(initials)}</div><h2>${esc(displayName)}</h2><div class="muted">${esc(email || 'Connecte-toi pour accéder à ton compte')}</div></div><div class="stats"><div class="stat"><strong>${orders.length}</strong><span>Commandes</span></div><div class="stat"><strong>${notifications.filter(n => !n.is_read && !n.isRead).length}</strong><span>Notifications</span></div></div>${!currentUser ? `<div class="panel dark"><h2>Accéder à ton espace</h2><p class="muted">Connecte-toi ou crée un compte.</p><button class="wide-btn primary" data-auth="login">Connexion</button><button class="wide-btn" data-auth="signup">Créer un compte</button></div>` : ''}<h2 class="section-title">Mon espace</h2><div class="setting-list"><button class="setting" data-go="orders"><span class="setting-icon">☷</span><span>Mes commandes<small>Historique de tes commandes</small></span><span class="arrow">›</span></button><button class="setting" data-go="wallet"><span class="setting-icon">▣</span><span>Portefeuille<small>Solde et transactions</small></span><span class="arrow">›</span></button>${currentUser ? '<button class="setting danger" id="signOutBtn"><span class="setting-icon">⇥</span><span>Déconnexion<small>Quitter ton compte</small></span><span class="arrow">›</span></button>' : ''}</div>`;
}

function render() {
  const pages = { home: homePage, services: servicesPage, orders: ordersPage, gifts: giftsPage, wallet: walletPage, account: accountPage };
  app.innerHTML = (pages[activeTab] || homePage)();
  headerBalance.textContent = wallet ? money(wallet.balance) : 'Portefeuille';
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.go)));
  document.querySelectorAll('[data-auth]').forEach(b => b.addEventListener('click', () => openAuth(b.dataset.auth)));
  document.querySelectorAll('[data-category]').forEach(b => b.addEventListener('click', () => { activeCategory = b.dataset.category; render(); }));
  document.querySelectorAll('[data-service]').forEach(b => b.addEventListener('click', () => window.alert(`Commande ${b.dataset.service} : choisis un pack puis confirme.`)));
  document.querySelectorAll('[data-copy-code]').forEach(b => b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(b.dataset.copyCode || '');
      const previous = b.textContent;
      b.textContent = 'Copié';
      setTimeout(() => { b.textContent = previous; }, 1400);
    } catch {
      window.alert('Copie impossible sur cet appareil.');
    }
  }));
  const search = document.getElementById('serviceSearch');
  if (search) search.addEventListener('input', e => { const c = e.target.selectionStart; searchText = e.target.value; render(); const n = document.getElementById('serviceSearch'); n.focus(); n.setSelectionRange(c, c); });
  document.getElementById('signOutBtn')?.addEventListener('click', signOut);
}

async function loadUserData() {
  if (!currentUser || loading) return;
  loading = true;
  try {
    const [w, tx, sv, or, gc, nt] = await Promise.all([getWallet(), getTransactions(), getServices(), getOrders(), getGiftCodes(), getNotifications()]);
    wallet = w; transactions = tx; services = sv; orders = or; giftCodes = gc; notifications = nt;
  } catch (e) { console.error('Chargement Nova Boost :', e); }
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
document.getElementById('notificationBtn').addEventListener('click', () => setTab('account'));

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
  try { const { data } = await auth.getSession(); currentUser = data?.user || null; await loadUserData(); } catch (e) { console.error('Session non restaurée :', e); }
})();
