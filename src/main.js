import { createAuthClient } from '@neon/neon-js/auth';

const auth = createAuthClient('https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth');
const app = document.getElementById('app');
const modal = document.getElementById('modal');
const authForm = document.getElementById('authForm');
const authNotice = document.getElementById('authNotice');
const authSubmit = document.getElementById('authSubmit');
const nameField = document.getElementById('nameField');
const headerBalance = document.getElementById('headerBalance');

const services = [
  { name: 'Plasma One', category: 'finance', symbol: '◌', style: 'plasma', auto: true },
  { name: 'Binance', category: 'finance', symbol: '◆', style: 'binance' },
  { name: 'Karta', category: 'finance', symbol: 'K', style: 'karta' },
  { name: 'Pocket Option', category: 'finance', symbol: 'P', style: 'pocket', auto: true },
  { name: 'Free Fire', category: 'games', symbol: 'FF', style: 'games', subtitle: 'Nord-Amérique', auto: true },
  { name: 'PUBG Mobile', category: 'games', symbol: 'PUBG', style: 'games', auto: true },
  { name: 'Blood Strike', category: 'games', symbol: 'BS', style: 'games', auto: true },
  { name: 'Poppo Live (User)', category: 'games', symbol: 'POP', style: 'games' },
  { name: 'Netflix Card USD', category: 'gift', symbol: 'N', style: 'gift' },
  { name: 'Apple Gift Card', category: 'gift', symbol: 'A', style: 'gift' },
  { name: 'Nintendo eShop USA', category: 'gift', symbol: 'N', style: 'gift' }
];

let activeTab = 'home';
let activeCategory = 'all';
let searchText = '';
let currentUser = null;
let modalMode = 'login';

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function showNotice(message, isError = false) {
  authNotice.textContent = message;
  authNotice.classList.toggle('error', isError);
  authNotice.hidden = false;
}

function openAuth(mode = 'login') {
  modalMode = mode;
  document.getElementById('modalTitle').textContent = mode === 'signup' ? 'Créer un compte' : 'Connexion';
  document.getElementById('modalText').textContent = mode === 'signup'
    ? 'Créez votre espace personnel Nova Boost.'
    : 'Connectez-vous à votre espace Nova Boost.';
  document.getElementById('modalIntro').hidden = false;
  authForm.hidden = false;
  nameField.hidden = mode !== 'signup';
  document.getElementById('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  authSubmit.textContent = mode === 'signup' ? 'Créer mon compte' : 'Se connecter';
  authNotice.hidden = true;
  modal.classList.add('open');
}

function closeAuth() {
  modal.classList.remove('open');
}

function setTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.navitem').forEach(button => {
    button.classList.toggle('active', button.dataset.tab === tab);
  });
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function serviceCard(service) {
  const label = service.auto ? '<span class="tag">Auto</span>' : '';
  return `<article class="service-card">
    <div class="service-art ${service.style}"><span class="art-symbol">${escapeHtml(service.symbol)}</span></div>
    <div class="service-info">
      <h3 class="service-name">${escapeHtml(service.name)} ${label}</h3>
      <button class="order-btn" data-service="${escapeHtml(service.name)}">COMMANDER</button>
    </div>
  </article>`;
}

function servicesPage() {
  const filtered = services.filter(service => {
    const categoryMatch = activeCategory === 'all' || service.category === activeCategory;
    const searchMatch = service.name.toLowerCase().includes(searchText.toLowerCase());
    return categoryMatch && searchMatch;
  });
  return `<div class="eyebrow">Services</div>
    <h1 class="page-title">Quel service souhaites-tu utiliser ?</h1>
    <p class="sub">Choisis ton service et retrouve les informations de commande dans ton espace Nova Boost.</p>
    <label class="search-label" for="serviceSearch">Trouver un service</label>
    <input class="search" id="serviceSearch" placeholder="⌕  Rechercher un service..." value="${escapeHtml(searchText)}">
    <p class="hint">Recherche parmi les services disponibles.</p>
    <div class="chips">
      <button class="chip ${activeCategory === 'all' ? 'active' : ''}" data-category="all">Tout</button>
      <button class="chip ${activeCategory === 'finance' ? 'active' : ''}" data-category="finance">💱 Échange</button>
      <button class="chip ${activeCategory === 'games' ? 'active' : ''}" data-category="games">🎮 Jeux</button>
      <button class="chip ${activeCategory === 'gift' ? 'active' : ''}" data-category="gift">🎁 Gift Card</button>
    </div>
    ${activeCategory === 'all' || activeCategory === 'finance' ? `<h2 class="section-title">FINANCE ET CRYPTO</h2><div class="service-grid">${filtered.filter(x => x.category === 'finance').map(serviceCard).join('') || '<div class="empty">Aucun service trouvé.</div>'}</div>` : ''}
    ${activeCategory === 'all' || activeCategory === 'games' ? `<h2 class="section-title">JEUX</h2><div class="service-grid">${filtered.filter(x => x.category === 'games').map(serviceCard).join('') || '<div class="empty">Aucun jeu trouvé.</div>'}</div>` : ''}
    ${activeCategory === 'all' || activeCategory === 'gift' ? `<h2 class="section-title">GIFT CARD</h2><div class="service-grid">${filtered.filter(x => x.category === 'gift').map(serviceCard).join('') || '<div class="empty">Aucune carte cadeau trouvée.</div>'}</div>` : ''}`;
}

function homePage() {
  return `<div class="eyebrow">Bienvenue sur Nova Boost</div>
    <h1 class="page-title">Tout ton univers numérique, au même endroit.</h1>
    <p class="sub">Accède à tes services, consulte ton portefeuille et retrouve tes commandes depuis une seule interface.</p>
    <div class="balance-card">
      <div class="muted">Solde disponible</div>
      <div class="balance-value">— — — HTG</div>
      <div class="muted">Le portefeuille sera connecté à la base de données avant toute opération réelle.</div>
      <button class="wide-btn primary" data-go="wallet">Voir mon portefeuille</button>
    </div>
    <h2 class="section-title">Accès rapide</h2>
    <div class="stats">
      <button class="stat" data-go="services"><strong>▦</strong><span>Services</span></button>
      <button class="stat" data-go="orders"><strong>▤</strong><span>Mes commandes</span></button>
      <button class="stat" data-go="gifts"><strong>♙</strong><span>Gift Codes</span></button>
      <button class="stat" data-go="account"><strong>♙</strong><span>Mon compte</span></button>
    </div>
    <h2 class="section-title">Services populaires</h2>
    <div class="service-grid">${services.slice(0,4).map(serviceCard).join('')}</div>`;
}

function walletPage() {
  return `<div class="eyebrow">Portefeuille</div>
    <h1 class="page-title">Mon portefeuille</h1>
    <p class="sub">Consulte ton solde et retrouve les mouvements de ton compte.</p>
    <div class="balance-card">
      <div class="muted">Solde disponible</div>
      <div class="balance-value">— — — HTG</div>
      <div class="muted">Solde non connecté · aucune opération financière disponible pour le moment.</div>
      <button class="wide-btn primary" data-info="Le dépôt sera activé après l'intégration sécurisée du système de paiement.">＋ Ajouter des fonds</button>
      <button class="wide-btn" data-info="Les transferts internes ne sont pas encore activés.">➤ Transfert interne</button>
      <button class="wide-btn" data-info="Les achats seront activés après les tests du portefeuille et des contrôles de sécurité.">▣ Acheter avec mon solde</button>
    </div>
    <div class="stats">
      <div class="stat"><strong>—</strong><span>Mes commandes</span></div>
      <div class="stat"><strong>—</strong><span>Dépôts</span></div>
      <div class="stat"><strong>—</strong><span>Mouvements</span></div>
      <div class="stat"><strong>—</strong><span>En attente</span></div>
    </div>
    <div class="panel">
      <h2>Transactions</h2>
      <div class="filters"><button class="filter active">Tout</button><button class="filter">Dépôts</button><button class="filter">Achats</button><button class="filter">Transferts</button></div>
      <div class="empty">Aucune transaction à afficher. Les données apparaîtront après la connexion sécurisée du portefeuille.</div>
    </div>`;
}

function accountPage() {
  const email = currentUser?.email || '';
  const displayName = currentUser?.name || (email ? email.split('@')[0] : 'Visiteur');
  const initials = displayName.split(/[ ._-]/).filter(Boolean).slice(0,2).map(part => part[0].toUpperCase()).join('') || 'N';
  return `<div class="profile-hero">
      <div class="avatar">${escapeHtml(initials)}</div>
      <h2>${escapeHtml(displayName)}</h2>
      <div class="muted">${escapeHtml(email || 'Connecte-toi pour accéder à ton compte')}</div>
    </div>
    <div class="stats">
      <div class="stat"><strong>—</strong><span>Achats au total</span></div>
      <div class="stat"><strong>2026</strong><span>Membre depuis</span></div>
    </div>
    ${!currentUser ? '<div class="panel dark"><h2>Accéder à ton espace</h2><p class="muted">Connecte-toi ou crée un compte pour retrouver tes informations personnelles.</p><button class="wide-btn primary" data-auth="login">Connexion</button><button class="wide-btn" data-auth="signup">Créer un compte</button></div>' : ''}
    <h2 class="section-title">Mon espace</h2>
    <div class="setting-list">
      <button class="setting" data-go="orders"><span class="setting-icon">☷</span><span>Mes commandes<small>Voir l'historique de tes commandes</small></span><span class="arrow">›</span></button>
      <div class="setting"><span class="setting-icon">♙</span><span>Informations du compte<small>Profil et adresse e-mail</small></span></div>
      <button class="setting" data-info="La modification de l'adresse e-mail sera ajoutée avec le parcours de vérification."><span class="setting-icon">✉</span><span>Modifier l’e-mail<small>Changer l’adresse de ton compte</small></span><span class="arrow">›</span></button>
      <button class="setting" data-info="Le changement de mot de passe nécessite un parcours sécurisé de réinitialisation."><span class="setting-icon">♙</span><span>Changer le mot de passe<small>Modifier le mot de passe du compte</small></span><span class="arrow">›</span></button>
      <button class="setting" data-info="Les options de connexion rapide seront configurées ultérieurement."><span class="setting-icon">⌁</span><span>Connexion rapide<small>Biométrie ou code du téléphone</small></span><span class="arrow">›</span></button>
      <button class="setting" data-info="Les préférences de notification seront disponibles prochainement."><span class="setting-icon">♧</span><span>Notifications<small>Alertes concernant tes commandes</small></span><span class="arrow">›</span></button>
      ${currentUser ? '<button class="setting danger" id="signOutBtn"><span class="setting-icon">⇥</span><span>Déconnexion<small>Quitter ton compte</small></span><span class="arrow">›</span></button>' : ''}
    </div>
    <div class="panel dark"><h2>Sécurité</h2><p class="muted">La sécurité du compte et des futures opérations financières sera renforcée avant l'activation des paiements.</p></div>`;
}

function ordersPage() {
  return `<div class="eyebrow">Commandes</div><h1 class="page-title">Mes commandes</h1><p class="sub">Retrouve ici le suivi de tes commandes.</p><div class="panel"><div class="empty">Aucune commande connectée pour le moment. L'historique sera affiché lorsque le module de commandes sera intégré.</div></div>`;
}

function giftsPage() {
  return `<div class="eyebrow">Gift Codes</div><h1 class="page-title">Mes Gift Codes</h1><p class="sub">Retrouve et consulte tes cartes cadeaux.</p><div class="panel"><div class="empty">Tes Gift Codes apparaîtront ici après l'intégration du catalogue et des commandes.</div></div>`;
}

function render() {
  const pages = {
    home: homePage,
    services: servicesPage,
    orders: ordersPage,
    gifts: giftsPage,
    wallet: walletPage,
    account: accountPage
  };
  app.innerHTML = (pages[activeTab] || homePage)();
  const nav = document.querySelector('.navitem.active');
  headerBalance.textContent = activeTab === 'wallet' ? 'Portefeuille' : 'Portefeuille';
  document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => setTab(button.dataset.go)));
  document.querySelectorAll('[data-auth]').forEach(button => button.addEventListener('click', () => openAuth(button.dataset.auth)));
  document.querySelectorAll('[data-info]').forEach(button => button.addEventListener('click', () => window.alert(button.dataset.info)));
  document.querySelectorAll('[data-service]').forEach(button => button.addEventListener('click', () => window.alert(`${button.dataset.service} : le parcours de commande sera activé après l'intégration du fournisseur.`)));
  document.querySelectorAll('[data-category]').forEach(button => button.addEventListener('click', () => {
    activeCategory = button.dataset.category;
    render();
  }));
  const search = document.getElementById('serviceSearch');
  if (search) search.addEventListener('input', event => {
    const cursor = event.target.selectionStart;
    searchText = event.target.value;
    render();
    const next = document.getElementById('serviceSearch');
    next.focus();
    next.setSelectionRange(cursor, cursor);
  });
  document.getElementById('signOutBtn')?.addEventListener('click', signOut);
}

async function signOut() {
  const { error } = await auth.signOut();
  if (error) {
    window.alert(error.message || 'Déconnexion impossible.');
    return;
  }
  currentUser = null;
  render();
}

document.querySelectorAll('.navitem').forEach(button => button.addEventListener('click', () => setTab(button.dataset.tab)));
document.getElementById('closeModal').addEventListener('click', closeAuth);
modal.addEventListener('click', event => { if (event.target === modal) closeAuth(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeAuth(); });
document.getElementById('notificationBtn').addEventListener('click', () => window.alert('Les notifications seront disponibles lorsque le module sera connecté.'));

authForm.addEventListener('submit', async event => {
  event.preventDefault();
  authSubmit.disabled = true;
  authSubmit.textContent = 'Veuillez patienter…';
  authNotice.hidden = true;
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  try {
    const result = modalMode === 'signup'
      ? await auth.signUp.email({ email, password, name: document.getElementById('fullName').value.trim() })
      : await auth.signIn.email({ email, password });
    if (result.error) throw new Error(result.error.message || 'Authentification impossible.');
    let user = result.data?.user || null;
    if (!user) {
      const session = await auth.getSession();
      if (!session.error) user = session.data?.user || null;
    }
    currentUser = user;
    authNotice.textContent = modalMode === 'signup' ? 'Compte créé avec succès.' : 'Connexion réussie.';
    authNotice.hidden = false;
    render();
    window.setTimeout(closeAuth, 900);
  } catch (error) {
    showNotice(error.message || 'Une erreur est survenue.', true);
  } finally {
    authSubmit.disabled = false;
    authSubmit.textContent = modalMode === 'signup' ? 'Créer mon compte' : 'Se connecter';
  }
});

(async () => {
  render();
  try {
    const { data, error } = await auth.getSession();
    if (error) throw error;
    currentUser = data?.user || null;
    if (activeTab === 'account') render();
  } catch (error) {
    console.error('Session Nova Boost non restaurée :', error);
  }
})();
