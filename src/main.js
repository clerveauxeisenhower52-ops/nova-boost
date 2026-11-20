import './app.css';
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
  {code:'plasma_one',isActive:false,name:'Plasma One',category:'finance',symbol:'◌',style:'plasma',auto:true},
  {code:'binance_usdt',isActive:false,name:'Binance USDT',category:'finance',symbol:'◆',style:'binance'},
  {code:'karta',isActive:false,name:'Karta',category:'finance',symbol:'K',style:'karta'},
  {code:'pocket_option',isActive:false,name:'Pocket Option',category:'finance',symbol:'P',style:'pocket',auto:true},
  {code:'free_fire',isActive:false,name:'Free Fire',category:'games',symbol:'FF',style:'games',auto:true,subtitle:'Nord-Amérique'},
  {code:'pubg_mobile',isActive:false,name:'PUBG Mobile',category:'games',symbol:'PUBG',style:'games',auto:true},
  {code:'blood_strike',isActive:false,name:'Blood Strike',category:'games',symbol:'BS',style:'games',auto:true},
  {code:'poppo_live',isActive:false,name:'Poppo Live (User)',category:'games',symbol:'POP',style:'games'},
  {code:'netflix_card_usd',isActive:false,name:'Netflix Card USD',category:'gift',symbol:'N',style:'gift'},
  {code:'apple_gift_card',isActive:false,name:'Apple Gift Card',category:'gift',symbol:'A',style:'gift'},
  {code:'nintendo_eshop_usa',isActive:false,name:'Nintendo eShop USA',category:'gift',symbol:'N',style:'gift'}
];
let activeTab='home',activeCategory='all',searchText='',currentUser=null,modalMode='login',balanceVisible=true,orderFilter='all',txFilter='all',pendingTab=null;

const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initials=name=>String(name||'N').split(/[ ._-]/).filter(Boolean).slice(0,2).map(x=>x[0].toUpperCase()).join('')||'N';
function info(message){const box=document.getElementById('appNotice');if(box){box.textContent=message;box.hidden=false;}else window.alert(message);}
function showNotice(message,isError=false){authNotice.textContent=message;authNotice.classList.toggle('error',isError);authNotice.hidden=false;}
function openAuth(mode='login'){
  modalMode=mode;document.getElementById('modalTitle').textContent=mode==='signup'?'Créer un compte':'Connexion';
  document.getElementById('modalText').textContent=mode==='signup'?'Créez votre espace personnel Nova Boost.':'Connectez-vous à votre espace Nova Boost.';
  document.getElementById('modalIntro').hidden=false;authForm.hidden=false;nameField.hidden=mode!=='signup';
  document.getElementById('password').autocomplete=mode==='signup'?'new-password':'current-password';
  authSubmit.textContent=mode==='signup'?'Créer mon compte':'Se connecter';authNotice.hidden=true;modal.classList.add('open');
}
function closeAuth(){modal.classList.remove('open');}
function setTab(tab){
  const protectedTabs=['orders','gifts','wallet','account'];
  if(!currentUser&&protectedTabs.includes(tab)){pendingTab=tab;openAuth('login');return;}
  activeTab=tab;document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  render();window.scrollTo({top:0,behavior:'instant'});
  try{sessionStorage.setItem('nova_last_tab',tab);}catch(_){}
}
function serviceCard(s){return `<article class="service-card ${s.isActive?'':'service-inactive'}"><div class="service-art ${s.style}"><span class="art-symbol">${escapeHtml(s.symbol)}</span></div><div class="service-info"><h3 class="service-name">${escapeHtml(s.name)} ${s.auto?'<span class="tag">Auto</span>':''}</h3><button class="order-btn" data-service="${escapeHtml(s.name)}" ${s.isActive?'':'disabled'}>${s.isActive?'COMMANDER':'BIENTÔT DISPONIBLE'}</button></div></article>`;}
function serviceSections(){
  const filtered=services.filter(s=>(activeCategory==='all'||s.category===activeCategory)&&s.name.toLowerCase().includes(searchText.toLowerCase()));
  const section=(cat,title)=>`<h2 class="section-title">${title}</h2><div class="service-grid">${filtered.filter(s=>s.category===cat).map(serviceCard).join('')||'<div class="empty">Aucun service trouvé.</div>'}</div>`;
  return `<label class="search-label" for="serviceSearch">Trouver un service</label><input class="search" id="serviceSearch" placeholder="⌕  Rechercher un service..." value="${escapeHtml(searchText)}"><p class="hint">Recherche parmi les services disponibles.</p><div class="chips"><button class="chip ${activeCategory==='all'?'active':''}" data-category="all">Tout</button><button class="chip ${activeCategory==='finance'?'active':''}" data-category="finance">💱 Échange</button><button class="chip ${activeCategory==='games'?'active':''}" data-category="games">🎮 Jeux</button><button class="chip ${activeCategory==='gift'?'active':''}" data-category="gift">🎁 Gift Card</button></div>${activeCategory==='all'||activeCategory==='finance'?section('finance','FINANCE ET CRYPTO'):''}${activeCategory==='all'||activeCategory==='games'?section('games','JEUX'):''}${activeCategory==='all'||activeCategory==='gift'?section('gift','GIFT CARD'):''}`;
}
function homePage(){return `<div class="page-shell"><div class="eyebrow">Bienvenue sur Nova Boost</div><h1 class="page-title">Tout ton univers numérique, au même endroit.</h1><p class="sub">Accède à tes services, consulte ton portefeuille et retrouve tes commandes depuis une seule interface.</p><div class="nb-carousel"><article class="nb-banner"><small>Nova Boost · Services numériques</small><h2>Recharge tes services en toute simplicité.</h2><p>Retrouve tes services favoris dans un espace unique.</p><button data-go="services">Découvrir les services ↗</button></article><article class="nb-banner alt"><small>Ton espace personnel</small><h2>Commandes et portefeuille réunis.</h2><p>Connecte-toi pour accéder à tes informations.</p><button data-auth="login">Se connecter</button></article></div><div class="nb-quick"><button data-go="services"><span>▦</span>Services</button><button data-go="orders"><span>▤</span>Commandes</button><button data-go="gifts"><span>♙</span>Gift Codes</button><button data-go="wallet"><span>▣</span>Portefeuille</button></div><h2 class="section-title">Services populaires</h2><div class="service-grid">${services.slice(0,4).map(serviceCard).join('')}</div></div>`;}
function servicesPage(){return `<div class="page-shell"><div class="eyebrow">Catalogue</div><h1 class="page-title">Nos services</h1><p class="sub">Choisis un service et retrouve son parcours de commande.</p>${serviceSections()}</div>`;}
function walletPage(){return `<div class="page-shell"><div class="eyebrow">Portefeuille</div><h1 class="page-title">Mon portefeuille</h1><p class="sub">Retrouve ton solde, tes dépôts et tes mouvements.</p><section class="nb-card"><div class="nb-row"><span class="nb-muted">Solde disponible</span><button class="filter" id="balanceToggle">${balanceVisible?'Masquer':'Afficher'}</button></div><div class="nb-balance">${balanceVisible?'— — — HTG':'•••••• HTG'}</div><div class="nb-muted">Le solde sera affiché après connexion sécurisée à ton portefeuille.</div><div class="nb-actions"><button class="nb-action primary" data-info="Les dépôts MonCash, NatCash et USDT seront activés après intégration et tests sécurisés.">＋ Ajouter des fonds</button><button class="nb-action" data-info="Les transferts internes ne sont pas encore activés.">➤ Transfert interne</button><button class="nb-action" data-info="Les achats sur solde seront activés après les tests du portefeuille.">▣ Acheter avec mon solde</button></div></section><div class="nb-stats"><div class="nb-stat"><strong>—</strong><span>Mes commandes</span></div><div class="nb-stat"><strong>—</strong><span>Dépôts</span></div><div class="nb-stat"><strong>—</strong><span>Mouvements</span></div><div class="nb-stat"><strong>—</strong><span>En attente</span></div></div><h2 class="section-title">Historique des transactions</h2><div class="nb-filter"><button class="${txFilter==='all'?'active':''}" data-tx="all">Tout</button><button class="${txFilter==='deposit'?'active':''}" data-tx="deposit">Dépôts</button><button class="${txFilter==='purchase'?'active':''}" data-tx="purchase">Achats</button><button class="${txFilter==='transfer'?'active':''}" data-tx="transfer">Transferts</button></div><div class="nb-list"><div class="nb-empty">Aucune transaction à afficher. Les données apparaîtront après la connexion sécurisée du portefeuille.</div></div></div>`;}
function accountPage(){const email=currentUser?.email||'',name=currentUser?.name||email.split('@')[0]||'Mon compte';return `<div class="page-shell"><div class="eyebrow">Compte</div><h1 class="page-title">Mon compte</h1><p class="sub">Gère tes informations personnelles et la sécurité de ton espace.</p><div class="nb-profile"><div class="nb-avatar">${escapeHtml(initials(name))}</div><div><h2>${escapeHtml(name)}</h2><div class="nb-muted">${escapeHtml(email)}</div><small class="nb-muted">Espace Nova Boost</small></div></div><div class="nb-stats"><div class="nb-stat"><strong>—</strong><span>Achats au total</span></div><div class="nb-stat"><strong>—</strong><span>Membre depuis</span></div></div><h2 class="section-title">Mon espace</h2><div class="nb-list"><button class="nb-setting" data-go="orders"><span class="nb-list-icon">▤</span><span class="detail"><strong>Mes commandes</strong><small>Voir l'historique et le suivi</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="La modification de l'adresse e-mail sera ajoutée avec son parcours de vérification."><span class="nb-list-icon">✉</span><span class="detail"><strong>Modifier l'e-mail</strong><small>Changer l'adresse du compte</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="Le changement de mot de passe nécessite un parcours sécurisé de réinitialisation."><span class="nb-list-icon">⌑</span><span class="detail"><strong>Changer le mot de passe</strong><small>Modifier le mot de passe du compte</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="La connexion biométrique sera configurée dans une étape dédiée."><span class="nb-list-icon">⌁</span><span class="detail"><strong>Connexion rapide</strong><small>Biométrie ou code du téléphone</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="Les préférences de notifications seront disponibles après intégration."><span class="nb-list-icon">♧</span><span class="detail"><strong>Notifications</strong><small>Alertes concernant tes commandes</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="Le programme de parrainage sera ajouté après la création de ses règles et contrôles serveur."><span class="nb-list-icon">♧</span><span class="detail"><strong>Parrainage</strong><small>Inviter des amis et suivre les bonus</small></span><span class="arrow">›</span></button>${currentUser?'<button class="nb-setting danger" id="signOutBtn"><span class="nb-list-icon">⇥</span><span class="detail"><strong>Déconnexion</strong><small>Quitter ton compte Nova Boost</small></span><span class="arrow">›</span></button>':'<button class="nb-setting" data-auth="login"><span class="nb-list-icon">↗</span><span class="detail"><strong>Connexion</strong><small>Accéder à ton espace personnel</small></span><span class="arrow">›</span></button>'}</div><div class="nb-card"><strong>Sécurité du compte</strong><p class="nb-muted">Les fonctions sensibles et les opérations financières seront activées uniquement après validation du backend sécurisé.</p></div></div>`;}
function ordersPage(){return `<div class="page-shell"><div class="eyebrow">Historique</div><h1 class="page-title">Mes commandes</h1><p class="sub">Consulte le statut et le suivi de tes commandes.</p><div class="nb-filter"><button class="${orderFilter==='all'?'active':''}" data-order="all">Toutes</button><button class="${orderFilter==='pending'?'active':''}" data-order="pending">En attente</button><button class="${orderFilter==='done'?'active':''}" data-order="done">Terminées</button><button class="${orderFilter==='cancelled'?'active':''}" data-order="cancelled">Annulées</button></div><div class="nb-list"><div class="nb-empty">Aucune commande à afficher. Ton historique apparaîtra ici après intégration du module de commandes.</div></div></div>`;}
function giftsPage(){return `<div class="page-shell"><div class="eyebrow">Cartes cadeaux</div><h1 class="page-title">Mes Gift Codes</h1><p class="sub">Retrouve tes codes cadeaux et les informations associées à tes commandes.</p><div class="nb-list"><div class="nb-empty">Aucun Gift Code à afficher pour le moment. Les codes seront disponibles ici après intégration du catalogue et du suivi de livraison.</div></div></div>`;}
function render(){
  const pages={home:homePage,services:servicesPage,orders:ordersPage,gifts:giftsPage,wallet:walletPage,account:accountPage};
  app.innerHTML=(pages[activeTab]||homePage)();
  headerBalance.textContent='Portefeuille';
  app.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.go)));
  app.querySelectorAll('[data-auth]').forEach(b=>b.addEventListener('click',()=>openAuth(b.dataset.auth)));
  app.querySelectorAll('[data-info]').forEach(b=>b.addEventListener('click',()=>info(b.dataset.info)));
  app.querySelectorAll('[data-service]:not(:disabled)').forEach(b=>b.addEventListener('click',()=>info(`${b.dataset.service} : le parcours de commande sera activé après intégration et vérification du fournisseur.`)));
  app.querySelectorAll('[data-category]').forEach(b=>b.addEventListener('click',()=>{activeCategory=b.dataset.category;render();}));
  app.querySelectorAll('[data-order]').forEach(b=>b.addEventListener('click',()=>{orderFilter=b.dataset.order;render();}));
  app.querySelectorAll('[data-tx]').forEach(b=>b.addEventListener('click',()=>{txFilter=b.dataset.tx;render();}));
  const search=document.getElementById('serviceSearch');
  if(search)search.addEventListener('input',e=>{const pos=e.target.selectionStart;searchText=e.target.value;render();const next=document.getElementById('serviceSearch');next.focus();next.setSelectionRange(pos,pos);});
  document.getElementById('balanceToggle')?.addEventListener('click',()=>{balanceVisible=!balanceVisible;render();});
  document.getElementById('signOutBtn')?.addEventListener('click',signOut);
}
async function signOut(){const {error}=await auth.signOut();if(error){info(error.message||'Déconnexion impossible.');return;}currentUser=null;activeTab='home';document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab==='home'));render();}
document.querySelectorAll('.navitem').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
document.getElementById('closeModal').addEventListener('click',closeAuth);
modal.addEventListener('click',e=>{if(e.target===modal)closeAuth();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeAuth();});
document.getElementById('notificationBtn').addEventListener('click',()=>info('Les notifications seront activées après intégration du module et de ses autorisations.'));
authForm.addEventListener('submit',async e=>{
  e.preventDefault();authSubmit.disabled=true;authSubmit.textContent='Veuillez patienter…';authNotice.hidden=true;
  const email=document.getElementById('email').value.trim(),password=document.getElementById('password').value;
  try{
    const result=modalMode==='signup'?await auth.signUp.email({email,password,name:document.getElementById('fullName').value.trim()}):await auth.signIn.email({email,password});
    if(result.error)throw new Error(result.error.message||'Authentification impossible.');
    let user=result.data?.user||null;if(!user){const session=await auth.getSession();if(!session.error)user=session.data?.user||null;}
    currentUser=user;authNotice.textContent=modalMode==='signup'?'Compte créé.':'Connexion réussie.';authNotice.hidden=false;
    if(modalMode==='signup'&&!user){showNotice('Compte créé. Vérifie le retour de Neon Auth avant de poursuivre.');}
    render();window.setTimeout(closeAuth,900);
  }catch(error){showNotice(error.message||'Une erreur est survenue.',true);}
  finally{authSubmit.disabled=false;authSubmit.textContent=modalMode==='signup'?'Créer mon compte':'Se connecter';}
});
(async()=>{render();try{const response=await fetch('https://nova-boost-auth-hook.cashboost0.workers.dev/api/services',{headers:{Accept:'application/json'}});if(response.ok){const payload=await response.json();const byCode=new Map((payload.services||[]).map(item=>[item.code,item]));services.forEach(service=>{const row=byCode.get(service.code);if(row)service.isActive=row.is_active===true;});render();}}catch(error){console.warn('Catalogue Nova Boost indisponible :',error);}try{const {data,error}=await auth.getSession();if(error)throw error;currentUser=data?.user||null;render();}catch(error){console.error('Session Nova Boost non restaurée :',error);}})();
