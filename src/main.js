import './app.css';
import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import * as live from './live.js';
import { homePage as homeView, serviceRow } from './home.js';
import { openOrder, openServiceAfterReload, BAL_EVENT, CLOSE_EVENT } from './order.js';
import { openPlasma } from './plasma.js';
import { openMeru } from './meru.js';
import { openStars } from './telegram-stars-page.js';
import * as growth from './growth.js';
import { openSettings } from './settings.js';
import { forgotPin } from './pin-reset-ui.js';
import { registerServiceWorker, togglePush, disablePush, pushState, PUSH_LABEL } from './push.js';

const auth = createAuthClient(AUTH_BASE_URL);
const app = document.getElementById('app');
const modal = document.getElementById('modal');
const authForm = document.getElementById('authForm');
const authNotice = document.getElementById('authNotice');
const authSubmit = document.getElementById('authSubmit');
const nameField = document.getElementById('nameField');
const headerBalance = document.getElementById('headerBalance');

const services = [
  {code:'plasma_one',isActive:false,name:'Plasma One',category:'finance',symbol:'◌',style:'plasma',auto:true},
  {code:'binance_usdt',isActive:false,name:'Binance USDT',category:'finance',symbol:'◆',style:'binance',auto:true},
  {code:'karta',isActive:false,name:'Karta',category:'finance',symbol:'K',style:'karta'},
  {code:'meru',isActive:false,name:'Meru',category:'finance',symbol:'M',style:'pocket'},
  {code:'pocket_option',isActive:false,name:'Pocket Option',category:'finance',symbol:'P',style:'pocket',auto:true},
  {code:'free_fire',isActive:false,name:'Free Fire',category:'games',symbol:'FF',style:'games',auto:true,subtitle:'Nord-Amérique'},
  {code:'free_fire_mena',isActive:false,name:'Free Fire MENA',category:'games',symbol:'FF',style:'games',auto:true,subtitle:'Moyen-Orient & Afrique du Nord'},
  {code:'free_fire_eu',isActive:false,name:'Free Fire Europe',category:'games',symbol:'FF',style:'games',auto:true,subtitle:'Serveur Europe'},
  {code:'pubg_mobile',isActive:false,name:'PUBG Mobile',category:'games',symbol:'PUBG',style:'games',auto:true},
  {code:'blood_strike',isActive:false,name:'Blood Strike',category:'games',symbol:'BS',style:'games',auto:true},
  {code:'poppo_live',isActive:false,name:'Poppo Live (User)',category:'games',symbol:'POP',style:'games'},
  {code:'telegram_stars',isActive:false,name:'Telegram Stars',category:'games',symbol:'★',style:'games',auto:true},
  {code:'netflix_card_usd',isActive:false,name:'Netflix Card USD',category:'gift',symbol:'N',style:'gift'},
  {code:'apple_gift_card',isActive:false,name:'Apple Gift Card',category:'gift',symbol:'A',style:'gift'},
  {code:'nintendo_eshop_usa',isActive:false,name:'Nintendo eShop USA',category:'gift',symbol:'N',style:'gift'},
  {code:'playstation_usa',isActive:false,name:'PlayStation USA',category:'gift',symbol:'PS',style:'gift'},
  {code:'xbox_usa',isActive:false,name:'Xbox USA',category:'gift',symbol:'X',style:'gift'},
  {code:'roblox_global',isActive:false,name:'Roblox Robux',category:'gift',symbol:'R',style:'gift'}
];
let activeTab='home',activeCategory='all',searchText='',currentUser=null,modalMode='login',balanceVisible=true,orderFilter='all',txFilter='all',pendingTab=null;
let account=null,accountState='idle',accountError='',financialOpsEnabled=false,depositsEnabled=false,withdrawalsEnabled=false;
let depositProvider='MonCash',depositCode='',depositBusy=false,depositMessage='',depositMessageType='';

const escapeHtml=live.esc;
const initials=name=>String(name||'N').split(/[ ._-]/).filter(Boolean).slice(0,2).map(x=>x[0].toUpperCase()).join('')||'N';
function info(message){const box=document.getElementById('appNotice');if(box){box.textContent=message;box.hidden=false;}else window.alert(message);}
function showNotice(message,isError=false){authNotice.textContent=message;authNotice.classList.toggle('error',isError);authNotice.hidden=false;}
function openAuth(mode='login'){
  resetGoogleButton();
  modalMode=mode;document.getElementById('modalTitle').textContent=mode==='signup'?'Créer un compte':'Connexion';
  document.getElementById('modalText').textContent=mode==='signup'?'Créez votre espace personnel Nova Boost.':'Connectez-vous à votre espace Nova Boost.';
  document.getElementById('modalIntro').hidden=false;authForm.hidden=false;nameField.hidden=mode!=='signup';
  document.getElementById('password').autocomplete=mode==='signup'?'new-password':'current-password';
  authSubmit.textContent=mode==='signup'?'Créer mon compte':'Se connecter';authNotice.hidden=true;modal.classList.add('open');
  document.getElementById('fullName').required=mode==='signup';
  document.getElementById('authSwitchText').textContent=mode==='signup'?'Déjà un compte ?':'Pas encore de compte ?';
  document.getElementById('authSwitch').textContent=mode==='signup'?'Se connecter':'Créer un compte';
}
// Messages Neon Auth (anglais) traduits pour l'utilisateur.
function authErrorFr(message){
  const m=String(message||'');
  if(/invalid email or password/i.test(m))return 'E-mail ou mot de passe incorrect. Pas encore de compte ? Utilise « Créer un compte ».';
  if(/already exists|already registered/i.test(m))return 'Un compte existe déjà avec cette adresse. Connecte-toi.';
  if(/password.*(short|least|minimum)/i.test(m))return 'Le mot de passe doit contenir au moins 8 caractères.';
  if(/invalid email/i.test(m))return 'Adresse e-mail invalide.';
  if(/too many|rate limit/i.test(m))return 'Trop de tentatives. Réessaie dans quelques minutes.';
  return m||'Authentification impossible.';
}
function closeAuth(){modal.classList.remove('open');}
function setTab(tab){
  const protectedTabs=['orders','gifts','wallet','account','deposit','referral'];
  if(!currentUser&&protectedTabs.includes(tab)){pendingTab=tab;openAuth('login');return;}
  window.dispatchEvent(new Event(CLOSE_EVENT)); // menu du bas touché pendant une commande : la page de commande se referme
  activeTab=tab;document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab===(tab==='deposit'?'wallet':tab==='referral'?'account':tab)));
  render();window.scrollTo({left:0,top:0,behavior:'instant'});
  if(tab==='referral')growth.loadReferral(auth).then(()=>{if(activeTab==='referral')render();});
  try{sessionStorage.setItem('nova_last_tab',tab);}catch(_){}
}

// ---- Live account data (balance, orders, transactions, gift codes) ----
async function refreshAccount(){
  if(!currentUser){account=null;accountState='idle';accountError='';render();return;}
  accountState='loading';render();
  try{account=await live.loadAccount(auth);accountState='ready';accountError='';}
  catch(error){console.error('Compte Nova Boost non chargé :',error);account=null;accountState='error';accountError=String(error?.message||'inconnu');}
  render();
  window.dispatchEvent(new Event(BAL_EVENT)); // page de commande ouverte : met à jour le solde affiché
  schedulePoll();
}
// Mise à jour automatique : tant qu'une commande, un dépôt ou un retrait est « En attente », le compte est relu
// discrètement (sans écran de chargement) toutes les 5 s pendant 2 min, puis toutes les 15 s, 30 min au plus.
// L'écran n'est redessiné que si quelque chose a changé ; rien n'est relu quand l'onglet est en arrière-plan.
let pollTimer=0,pollStart=0,polling=false;
function hasPending(){return accountState==='ready'&&!!account&&pendingCount()!=='0';}
function accountKey(a){return JSON.stringify([(a?.orders||[]).map(o=>[o.id,o.status]),(a?.payments||[]).map(p=>[p.id,p.status]),(a?.withdrawals||[]).map(w=>[w.id,w.status]),a?.wallet?.balance_usd,a?.wallet?.unread_notifications,(a?.transactions||[]).length,(a?.gifts||[]).length]);}
function stopPoll(){clearTimeout(pollTimer);pollTimer=0;pollStart=0;}
function schedulePoll(){
  clearTimeout(pollTimer);pollTimer=0;
  if(!currentUser||!hasPending()){pollStart=0;return;}
  if(!pollStart)pollStart=Date.now();
  const elapsed=Date.now()-pollStart;
  if(elapsed>30*60*1000)return;
  pollTimer=setTimeout(pollAccount,elapsed<2*60*1000?5000:15000);
}
async function pollAccount(){
  pollTimer=0;
  if(polling||!currentUser||document.visibilityState!=='visible')return; // reprend quand l'onglet redevient visible
  const user=currentUser;polling=true;
  try{
    const next=await live.loadAccount(auth);
    if(currentUser!==user||accountState!=='ready')return; // déconnexion ou rechargement complet entre-temps
    const changed=accountKey(next)!==accountKey(account);
    account=next;
    if(changed){
      // Champ en cours de saisie (recherche, code de dépôt…) : on ne redessine pas la page, seulement le solde en haut.
      const typing=app.contains(document.activeElement)&&/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if(typing){if(account?.wallet)headerBalance.textContent=live.htg(account.wallet.balance_usd);}else render();
      window.dispatchEvent(new Event(BAL_EVENT));
    }
  }catch(error){console.warn('Mise à jour automatique du compte impossible :',error);}
  finally{polling=false;}
  schedulePoll();
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&currentUser&&!pollTimer&&hasPending()){pollStart=0;pollAccount();}});
const ORDER_STATUS={pending:['En attente','pending'],processing:['En cours','pending'],completed:['Terminée','done'],delivered:['Livrée','done'],cancelled:['Annulée','cancelled'],failed:['Échouée','cancelled'],refunded:['Remboursée','cancelled']};
const TX_KIND={credit:['＋','deposit'],debit:['−','purchase'],refund:['↺','purchase'],transfer_in:['＋','transfer'],transfer_out:['➤','transfer'],withdrawal_hold:['⇥','withdrawal'],withdrawal_release:['↺','withdrawal'],adjustment:['★','bonus']};
const TX_NEGATIVE=new Set(['debit','transfer_out','withdrawal_hold']);
function stateNote(){return accountState==='loading'?'Chargement…':accountState==='error'?`Impossible de charger tes données pour le moment${accountError?` (${accountError})`:''}.`:'';}
function displayTxDescription(value){
  const text=String(value||'');
  return text.replace(/^(Dépôt\s+(?:MonCash|NatCash)\s+)(\d{6,14})$/i,(_,label,code)=>`${label}••••${code.slice(-4)}`);
}
function txList(){
  if(accountState!=='ready')return `<div class="nb-empty">${escapeHtml(stateNote()||'Aucune transaction à afficher.')}</div>`;
  const rows=account.transactions.filter(t=>txFilter==='all'||(TX_KIND[t.type]?.[1]===txFilter));
  if(!rows.length)return '<div class="nb-empty">Aucune transaction à afficher.</div>';
  return rows.map(t=>{
    const k=TX_KIND[t.type]||['•',''];
    const sign=TX_NEGATIVE.has(t.type)?'-':'+';
    const description=String(t.description||t.type);
    const deposit=description.match(/^Dépôt[ ]+(MonCash|NatCash)[ ]+([0-9]{6,14})$/i);
    if(t.type==='debit'){
      const service=description.replace(/^(Achat(?:\\s+de)?(?:\\s+service)?[:：-]?\\s*)/i,'').trim();
      return `<div class="nb-tx-card nb-tx-purchase"><span class="nb-tx-icon">🛍</span><span class="nb-tx-main"><strong>Achat de service</strong><small>${escapeHtml(live.date(t.created_at))}</small><small class="nb-tx-reference">Service : ${escapeHtml(service||'Achat Nova Boost')}</small></span><span class="nb-tx-amount"><strong>−${escapeHtml(live.htg(t.amount_usd))}</strong><em>✓ Réussi</em></span></div>`;
    }
    if(t.type==='credit'&&deposit){
      const provider=deposit[1].toLowerCase()==='moncash'?'MonCash':'NatCash';
      const reference=deposit[2];
      return `<div class="nb-tx-card"><span class="nb-tx-icon">↙</span><span class="nb-tx-main"><strong>Dépôt ${escapeHtml(provider)}</strong><small>${escapeHtml(live.date(t.created_at))}</small><small class="nb-tx-reference">Référence : •••• ${escapeHtml(reference.slice(-4))}</small></span><span class="nb-tx-amount"><strong>+${escapeHtml(live.htg(t.amount_usd))}</strong><em>✓ Réussi</em></span></div>`;
    }
    return `<div class="nb-setting"><span class="nb-list-icon">${k[0]}</span><span class="detail"><strong>${escapeHtml(displayTxDescription(description))}</strong><small>${escapeHtml(live.date(t.created_at))}</small></span><span class="arrow">${sign}${escapeHtml(live.htg(t.amount_usd))}</span></div>`;
  }).join('');
}
function orderList(){
  if(accountState!=='ready')return `<div class="nb-empty">${escapeHtml(stateNote()||'Aucune commande à afficher.')}</div>`;
  const rows=account.orders.filter(o=>orderFilter==='all'||(ORDER_STATUS[o.status]?.[1]===orderFilter));
  if(!rows.length)return '<div class="nb-empty">Aucune commande à afficher.</div>';
  return rows.map(o=>{const label=ORDER_STATUS[o.status]?.[0]||o.status;const name=o.service_name?`${escapeHtml(o.service_name)} · `:'';const pack=o.pack_label?`<small>${escapeHtml(o.pack_label)}</small>`:'';const waiting=ORDER_STATUS[o.status]?.[1]==='pending';const status=waiting?`<span class="nb-st-wait"><i class="nb-st-dot" aria-hidden="true"></i>${escapeHtml(label)}</span>`:escapeHtml(label);return `<div class="nb-setting"><span class="nb-list-icon">▤</span><span class="detail"><strong>${name}${escapeHtml(live.htg(o.amount_usd))}</strong>${pack}<small>${escapeHtml(live.date(o.created_at))}</small>${growth.reviewControl(o,escapeHtml)}</span><span class="arrow">${status}</span></div>`;}).join('');
}
function giftList(){
  if(accountState!=='ready')return `<div class="nb-empty">${escapeHtml(stateNote()||'Aucun Gift Code à afficher.')}</div>`;
  const rows=account.gifts||[];
  if(!rows.length)return '<div class="nb-empty">Aucun Gift Code pour le moment. Tes codes apparaîtront ici dès qu’une commande sera livrée.</div>';
  return rows.map(g=>{const codes=(Array.isArray(g.codes)?g.codes:[]).map(c=>`<code style="display:block;word-break:break-all;margin-top:4px">${escapeHtml(c)}</code>`).join('');return `<div class="nb-setting"><span class="nb-list-icon">♙</span><span class="detail"><strong>${escapeHtml(g.service_name||'Gift Code')}</strong><small>${escapeHtml(live.date(g.created_at))}</small>${codes}</span></div>`;}).join('');
}
const count=(list,fn)=>accountState==='ready'?String(list.filter(fn).length):'—';
const pendingCount=()=>accountState==='ready'?String(account.orders.filter(o=>ORDER_STATUS[o.status]?.[1]==='pending').length+(account.payments||[]).filter(p=>['pending','under_review'].includes(p.status)).length+(account.withdrawals||[]).filter(w=>['pending','processing'].includes(w.status)).length):'—';

async function runFlow(label,fn){
  if(!currentUser){openAuth('login');return;}
  try{const r=await fn();if(r.message)info(r.message);if(r.refresh)await refreshAccount();}
  catch(error){console.error(`${label} Nova Boost :`,error);info(live.messageFor('server_error'));}
}
// Achat : page de commande plein écran (montant, identifiant du compte, paiement avec le solde + PIN).
const startPurchase=code=>{
  const service=services.find(s=>s.code===code);
  if(!service || !service.isActive || !service.canOrder){info('Les commandes sont temporairement suspendues sur cet environnement de test.');return;}
  if(!currentUser){openAuth('login');return;}
  launchOrder(service);
};
// Solde pour la page de commande : undefined = encore en chargement (« … »), null = indisponible.
// Binance USDT et Karta : même page que Plasma One (adresse BNB Smart Chain du client). Binance : envoi automatique ;
// Karta : livraison manuelle par l'équipe, comme sur Cash Boost (voir plasma.js, MANUAL).
function launchOrder(service){
  const options={
    auth,service,
    getBalance:()=>accountState==='ready'&&account?.wallet?Number(account.wallet.balance_usd):accountState==='loading'?undefined:null,
    onPaid:refreshAccount,
    onAddFunds:()=>setTab('wallet')
  };
  if(service.code==='binance_usdt'||service.code==='karta'){openPlasma(options);return;}
  if(service.code==='meru'){openMeru(options);return;}
  if(service.code==='telegram_stars'){openStars(options);return;}
  openOrder(options);
}

// Résultats de la recherche (cartes par catégorie). Mis à jour seuls pendant la saisie, sans redessiner la barre
// de recherche : le clavier reste ouvert et le curseur ne saute pas.
function serviceResults(){
  const filtered=services.filter(s=>(activeCategory==='all'||s.category===activeCategory)&&s.name.toLowerCase().includes(searchText.trim().toLowerCase()));
  const section=(cat,title)=>`<h2 class="section-title">${title}</h2><div class="nbh-list">${filtered.filter(s=>s.category===cat).map(s=>serviceRow(s,escapeHtml)).join('')||'<div class="empty">Aucun service trouvé.</div>'}</div>`;
  return `${activeCategory==='all'||activeCategory==='finance'?section('finance','FINANCE ET CRYPTO'):''}${activeCategory==='all'||activeCategory==='games'?section('games','JEUX'):''}${activeCategory==='all'||activeCategory==='gift'?section('gift','GIFT CARD'):''}`;
}
// Statut « En attente » / « En cours » dans Mes commandes : point orange qui pulse (voir SEARCH_CSS, nb-st-*).
// « ← Retour au portefeuille » : même flèche et même style que « ← Retour aux services » (deposit-back).
// Barre de recherche comme sur Cash Boost : loupe à part (le curseur ne passe plus dessus), champ de type « search »
// sans saisie automatique du navigateur (pas de noms ni de cartes proposés), touche Rechercher sur le clavier.
const SEARCH_ICON='<svg class="nb-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
function serviceSections(){
  return `<label class="search-label" for="serviceSearch">Trouver un service</label><form class="nb-search" role="search" autocomplete="off">${SEARCH_ICON}<input class="search" id="serviceSearch" name="nb-service-query" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Rechercher un service" placeholder="Rechercher un service…" value="${escapeHtml(searchText)}"></form><p class="hint">Recherche parmi les services disponibles.</p><div class="chips"><button class="chip ${activeCategory==='all'?'active':''}" data-category="all">Tout</button><button class="chip ${activeCategory==='finance'?'active':''}" data-category="finance">💱 Échange</button><button class="chip ${activeCategory==='games'?'active':''}" data-category="games">🎮 Jeux</button><button class="chip ${activeCategory==='gift'?'active':''}" data-category="gift">🎁 Gift Card</button></div><div id="serviceResults">${serviceResults()}</div>`;
}
const SEARCH_CSS=`
.nb-search{position:relative;display:block;margin:0}
.nb-search>.search{display:block;width:100%;box-sizing:border-box;margin:0;padding-left:48px;-webkit-appearance:none;appearance:none;outline:none}
.nb-search>.search:focus,.nb-search>.search:focus-visible{outline:none;border-color:#3986f6;box-shadow:0 0 0 1px #3986f6}
.nb-search>.search::-webkit-search-cancel-button,.nb-search>.search::-webkit-search-decoration{-webkit-appearance:none;display:none}
.nb-search-icon{position:absolute;left:17px;top:50%;width:20px;height:20px;transform:translateY(-50%);color:#aeb4c2;pointer-events:none}
.nb-st-wait{display:inline-flex;align-items:center;gap:8px;white-space:nowrap}
.nb-st-dot{flex:none;width:9px;height:9px;border-radius:50%;background:#f5a524;animation:nb-st-pulse 1.4s ease-in-out infinite}
@keyframes nb-st-pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.6);opacity:.35}}
@media (prefers-reduced-motion:reduce){.nb-st-dot{animation:none}}
.deposit-page .deposit-back{color:#9db5d6;font-weight:400;font-size:14px}
`;
if(!document.getElementById('nb-search-style')){const st=document.createElement('style');st.id='nb-search-style';st.textContent=SEARCH_CSS;document.head.append(st);}
function homePage(){return homeView({services,esc:escapeHtml}).replace('<section class="nbh-journey">',growth.trustSection(escapeHtml)+'<section class="nbh-journey">');}
function servicesPage(){return `<div class="page-shell"><div class="eyebrow">Catalogue</div><h1 class="page-title">Nos services</h1><p class="sub">Choisis un service et retrouve son parcours de commande.</p>${serviceSections()}</div>`;}
function walletPage(){
  const ready=accountState==='ready'&&account?.wallet;
  const balance=ready?live.htg(account.wallet.balance_usd):'— — — HTG';
  const note=ready?(account.wallet.is_frozen?'Ton portefeuille est bloqué. Contacte l’assistance.':`Solde disponible · Ton code portefeuille : ${account.wallet.wallet_id||'—'}`):(stateNote()||'Le solde sera affiché après connexion sécurisée à ton portefeuille.');
  const orders=account?.orders||[],txs=account?.transactions||[];
  return `<div class="page-shell wallet-modern"><div class="eyebrow">Portefeuille</div><h1 class="page-title">Mon portefeuille</h1><p class="sub">Retrouve ton solde, tes dépôts et tes mouvements.</p><section class="wallet-balance-panel"><div class="wallet-balance-top"><span>Solde total</span><button class="wallet-eye" id="balanceToggle" aria-label="${balanceVisible?'Masquer':'Afficher'} le solde">${balanceVisible?'◉':'◎'}</button></div><div class="wallet-balance-value">${balanceVisible?escapeHtml(balance):'•••••• HTG'}</div><div class="wallet-code">${escapeHtml(note)}</div></section>${!financialOpsEnabled&&!depositsEnabled?'<p class="nb-empty wallet-ops-notice" role="status">Dépôts, achats, transferts et retraits sont suspendus pendant la validation du backend. Aucun mouvement d’argent ne peut être effectué.</p>':!depositsEnabled?'<p class="nb-empty wallet-ops-notice" role="status">Les dépôts sont suspendus sur cet environnement. N’envoie aucun paiement.</p>':!financialOpsEnabled?'<p class="nb-empty wallet-ops-notice" role="status">Les achats, transferts et retraits sont suspendus pendant la validation du backend.</p>':''}<div class="wallet-shortcuts"><button class="wallet-shortcut wallet-shortcut-deposit" id="depositBtn" ${depositsEnabled?'':'disabled'}><span class="wallet-shortcut-icon">＋</span><strong>Dépôt</strong></button><button class="wallet-shortcut wallet-shortcut-transfer" id="transferBtn" ${financialOpsEnabled?'':'disabled'}><span class="wallet-shortcut-icon">⇄</span><strong>Transfert</strong></button><button class="wallet-shortcut wallet-shortcut-withdraw" id="withdrawBtn" ${withdrawalsEnabled?'':'disabled aria-disabled="true"'}><span class="wallet-shortcut-icon">↗</span><strong>Retrait</strong></button><button class="wallet-shortcut wallet-shortcut-buy" data-go="services"><span class="wallet-shortcut-icon wallet-buy-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12l1.2 13H4.8L6 8Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 8V6a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span><strong>Achat</strong></button></div>${withdrawalsEnabled?'':'<p class="nb-empty wallet-ops-notice" role="status">Les retraits sont temporairement suspendus pour tous les clients.</p>'}<div class="nb-stats"><div class="nb-stat"><strong>${count(orders,()=>true)}</strong><span>Mes commandes</span></div><div class="nb-stat"><strong>${count(txs,t=>t.type==='credit')}</strong><span>Dépôts</span></div><div class="nb-stat"><strong>${count(txs,()=>true)}</strong><span>Mouvements</span></div><div class="nb-stat"><strong>${pendingCount()}</strong><span>En attente</span></div></div><h2 class="section-title">Historique des transactions</h2><div class="nb-filter"><button class="${txFilter==='all'?'active':''}" data-tx="all">Tout</button><button class="${txFilter==='deposit'?'active':''}" data-tx="deposit">Dépôts</button><button class="${txFilter==='purchase'?'active':''}" data-tx="purchase">Achats</button><button class="${txFilter==='transfer'?'active':''}" data-tx="transfer">Transferts</button><button class="${txFilter==='withdrawal'?'active':''}" data-tx="withdrawal">Retraits</button></div><div class="nb-list">${txList()}</div></div>`;
}
function depositPage(){
  const nat=depositProvider==='NatCash',need=nat?14:12;
  const ready=accountState==='ready'&&account?.wallet;
  const balance=ready?live.htg(account.wallet.balance_usd):'— HTG';
  return `<div class="page-shell deposit-page">
    <button class="deposit-back" data-back-wallet>← Retour au portefeuille</button>
    <div class="eyebrow">Portefeuille · Dépôt</div>
    <h1 class="page-title">Ajouter des fonds</h1>
    <p class="sub">${depositsEnabled?'Recharge ton portefeuille avec MonCash ou NatCash. Le montant sera lu directement dans le SMS de paiement vérifié.':'Les dépôts sont temporairement suspendus sur cet environnement de test. Aucun paiement ne doit être envoyé pour tester cette page.'}</p>
    <section class="nb-card deposit-balance"><span class="nb-muted">Solde actuel</span><strong>${escapeHtml(balance)}</strong></section>
    <div class="deposit-providers" role="group" aria-label="Choisir le moyen de paiement">
      <button type="button" class="deposit-provider ${nat?'':'active'}" data-deposit-provider="MonCash" aria-pressed="${!nat}"><span class="deposit-provider-mark moncash-mark">M</span><span><strong>MonCash</strong><small>Txn ID · 12 chiffres</small></span></button>
      <button type="button" class="deposit-provider ${nat?'active':''}" data-deposit-provider="NatCash" aria-pressed="${nat}"><span class="deposit-provider-mark natcash-mark">N</span><span><strong>NatCash</strong><small>TransCode · 14 chiffres</small></span></button>
    </div>
    <section class="nb-card deposit-recipient" ${depositsEnabled?'':'hidden'}>
      <div class="deposit-recipient-heading">
        <div><small>Nom du compte</small><strong>${nat?'Suzanne Pascal':'Wollens Clerveaux'}</strong></div>
        <span class="deposit-recipient-badge">Compte officiel</span>
      </div>
      <div class="deposit-recipient-account">
        <div><small>Numéro du compte</small><strong class="deposit-recipient-number">${nat?'40034963':'46467495'}</strong></div>
        <button type="button" class="deposit-copy-button" data-copy-deposit-number="${nat?'40034963':'46467495'}" aria-label="Copier le numéro ${nat?'NatCash':'MonCash'}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path></svg>
          <span>Copier</span>
        </button>
      </div>
      <p class="deposit-recipient-note" id="depositCopyStatus" role="status" aria-live="polite">Vérifie le nom du bénéficiaire avant de confirmer ton paiement.</p>
    </section>
    <section class="nb-card deposit-instructions" ${depositsEnabled?'':'hidden'}>
      <div class="deposit-step"><span>1</span><div><strong>Effectue ton paiement</strong><p>Envoie ton paiement au numéro officiel affiché ci-dessus et vérifie le nom du bénéficiaire.</p></div></div>
      <div class="deposit-step"><span>2</span><div><strong>Récupère le code dans le SMS</strong><p>${nat?'Ouvre le SMS NatCash et copie le TransCode de 14 chiffres.':'Ouvre le SMS MonCash et copie le Txn ID de 12 chiffres.'}</p></div></div>
      <div class="deposit-step"><span>3</span><div><strong>Vérifie ton dépôt</strong><p>Le montant est extrait du SMS enregistré côté serveur. Ne saisis aucun montant manuellement.</p></div></div>
    </section>
    <section class="nb-card deposit-form">
      ${depositsEnabled?'':'<p class="deposit-warning" role="status">Les dépôts sont désactivés en environnement de test. Ne transfère aucun argent pour tester cette page.</p>'}
      <label class="deposit-label" for="depositCode">${nat?'TransCode NatCash':'Txn ID MonCash'}</label>
      <input id="depositCode" ${depositsEnabled?'':'disabled'} class="deposit-code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="${need}" placeholder="${nat?'Ex. 26072853633942':'Ex. 003560896244'}" value="${escapeHtml(depositCode)}">
      <div class="deposit-code-meta"><span>Code à ${need} chiffres</span><strong id="depositCodeCount">${depositCode.length}/${need}</strong></div>
      <div class="deposit-message ${depositMessageType}" id="depositMessage" role="status" aria-live="polite" ${depositMessage?'':'hidden'}>${escapeHtml(depositMessage)}</div>
      <button class="nb-action primary deposit-submit" id="depositVerify" ${!depositsEnabled||depositBusy||depositCode.length!==need?'disabled':''}>${depositBusy?'Vérification en cours…':'Vérifier mon dépôt'}</button>
      <p class="deposit-safety">Le même code ne peut créditer qu'un seul portefeuille. Aucun montant n'est accepté depuis le navigateur.</p>
    </section>
    <p class="deposit-warning">Important : les coordonnées de réception doivent être configurées et confirmées avant tout paiement. N'envoie pas d'argent à un numéro non vérifié.</p>
  </div>`;
}
function accountPage(){
  const email=currentUser?.email||'',name=currentUser?.name||email.split('@')[0]||'Mon compte';
  const ready=accountState==='ready'&&account;
  const purchases=ready?String(account.orders.length):'—';
  const since=ready&&account.profile?.created_at?new Date(account.profile.created_at).toLocaleDateString('fr-FR',{month:'short',year:'numeric'}):'—';
  const svg=(body)=>'<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+body+'</svg>';
  const icon={
    orders:svg('<path d="M8 4h11v16H5V7z"/><path d="M8 4v3H5M9 11h7M9 15h7"/>'),
    mail:svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>'),
    password:svg('<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v2"/>'),
    pin:svg('<circle cx="12" cy="12" r="8.5"/><path d="M9 9h.01M15 9h.01M9 15h.01M15 15h.01"/>'),
    quick:svg('<path d="M13 2 4 13h7l-1 9 10-12h-7z"/>'),
    bell:svg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>'),
    phone:svg('<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M11 18.5h2"/>'),
    referral:svg('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20a6 6 0 0 1 12 0M15 15a5 5 0 0 1 6 5"/>'),
    logout:svg('<path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/>'),
    login:svg('<path d="M14 7l5 5-5 5M19 12H8"/><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7"/>'),
    admin:svg('<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.7 1l1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2z"/>')
  };
  const row=(key,title,description,action,tone='blue')=>`<button class="account-row" ${action}><span class="account-row-icon ${tone}">${icon[key]}</span><span class="account-row-copy"><strong>${title}</strong><small>${description}</small></span><span class="account-row-arrow" aria-hidden="true">›</span></button>`;
  return `<div class="page-shell account-page">
    <div class="eyebrow">Compte</div><h1 class="page-title">Mon compte</h1>
    <p class="sub">Gère tes informations personnelles et la sécurité de ton espace.</p>
    <section class="account-profile">
      <div class="account-avatar">${escapeHtml(initials(name))}</div>
      <div class="account-profile-copy"><h2>${escapeHtml(name)}</h2><p>${escapeHtml(email)}</p><span class="account-status"><i></i> Espace Nova Boost</span></div>
    </section>
    <div class="account-overview">
      <div class="account-metric"><span class="account-metric-icon">${icon.orders}</span><strong>${escapeHtml(purchases)}</strong><small>Achats au total</small></div>
      <div class="account-metric"><span class="account-metric-icon">${svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')}</span><strong>${escapeHtml(since)}</strong><small>Membre depuis</small></div>
    </div>
    <h2 class="account-section-title">Paramètres du compte</h2>
    <section class="account-group">
      ${row('orders','Mes commandes','Voir l’historique et le suivi','data-go="orders"')}
      ${row('mail',"Modifier l’e-mail","Changer l’adresse du compte",'data-info="La modification de l’adresse e-mail sera ajoutée avec son parcours de vérification."')}
      ${row('password','Changer le mot de passe','Modifier le mot de passe du compte','data-info="Le changement de mot de passe nécessite un parcours sécurisé de réinitialisation."','purple')}
    </section>
    <h2 class="account-section-title">Sécurité et préférences</h2>
    <section class="account-group">
      ${row('pin','Code PIN du portefeuille','Changer le PIN à 4 chiffres','id="changePinBtn"','purple')}
      ${row('pin','PIN oublié ?','Recevoir un code par e-mail pour le réinitialiser','id="forgotPinBtn"','purple')}
      ${row('bell','Notifications','Alertes concernant tes commandes et ton portefeuille','id="notifBtn"','green')}
      ${row('phone','Notifications sur ce téléphone',PUSH_LABEL.off,'id="pushBtn"','green')}
      ${row('referral','Parrainage','Inviter des amis et suivre les bonus','data-go="referral"','gold')}
      ${currentUser?row('logout','Déconnexion','Quitter ton compte Nova Boost','id="signOutBtn"','red') : row('login','Connexion','Accéder à ton espace personnel','data-auth="login"')+row('login','Créer un compte','Ouvrir ton espace Nova Boost','data-auth="signup"')}
    </section>
  </div>`;
}
// « Connexion rapide », « Réglages » et l'encadré « Sécurité du compte » retirés de Mon compte (demande du propriétaire, novembre 2026).
// Texte de la ligne « Notifications sur ce téléphone » selon l'état réel de ce navigateur.
function refreshPushRow(){pushState().then(state=>{const el=document.querySelector('#pushBtn .account-row-copy small');if(el)el.textContent=PUSH_LABEL[state]||PUSH_LABEL.off;});}
function supportPage(){return `<div class="page-shell"><div class="eyebrow">Assistance</div><h1 class="page-title">Support Nova Boost</h1><p class="sub">Besoin d’aide avec un dépôt, une commande ou un service ? Notre équipe peut t’accompagner.</p><section class="panel"><h2>Contacter notre équipe</h2><p class="muted">Écris-nous sur WhatsApp en indiquant le numéro de commande ou la référence concernée, ainsi que le problème rencontré.</p><a class="wide-btn primary" href="https://wa.me/50942931424?text=Bonjour%20Nova%20Boost%2C%20j%E2%80%99ai%20besoin%20d%E2%80%99aide." target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none">Écrire au support sur WhatsApp</a><p class="account-note">WhatsApp : +509 4293 1424</p></section><section class="panel dark"><h2>Avant de nous écrire</h2><p class="muted">Prépare le numéro de commande, le montant et l’heure de l’opération si nécessaire. Ne communique jamais ton mot de passe ni tes codes de sécurité.</p></section></div>`;}
function ordersPage(){return `<div class="page-shell"><div class="eyebrow">Historique</div><h1 class="page-title">Mes commandes</h1><p class="sub">Consulte le statut et le suivi de tes commandes.</p><div class="nb-filter"><button class="${orderFilter==='all'?'active':''}" data-order="all">Toutes</button><button class="${orderFilter==='pending'?'active':''}" data-order="pending">En attente</button><button class="${orderFilter==='done'?'active':''}" data-order="done">Terminées</button><button class="${orderFilter==='cancelled'?'active':''}" data-order="cancelled">Annulées</button></div><div class="nb-list">${orderList()}</div></div>`;}
function giftsPage(){return `<div class="page-shell"><div class="eyebrow">Cartes cadeaux</div><h1 class="page-title">Mes Gift Codes</h1><p class="sub">Retrouve tes codes cadeaux et les informations associées à tes commandes.</p><div class="nb-list">${giftList()}</div></div>`;}
async function changePin(){
  const pinField=(name,label)=>({name,label,type:'password',inputMode:'numeric',maxLength:4,autocomplete:name==='old'?'current-password':'new-password'});
  const v=await live.askForm({title:'Changer le PIN',submit:'Changer',fields:[pinField('old','PIN actuel'),pinField('next','Nouveau PIN'),pinField('next2','Confirme le nouveau PIN')],validate:x=>!/^\d{4}$/.test(x.old)||!/^\d{4}$/.test(x.next)?'Les PIN doivent contenir 4 chiffres.':x.next!==x.next2?'Les deux nouveaux PIN ne correspondent pas.':''});
  if(!v)return;
  try{const r=await live.api(auth,'/api/pin/change',{method:'POST',body:{old_pin:v.old,new_pin:v.next}});info(r.data?.ok?'PIN modifié.':live.messageFor(r.data?.status));}
  catch(error){console.error(error);info(live.messageFor('server_error'));}
}

async function submitSmsDeposit(){
  if(!depositsEnabled){info('Les dépôts sont désactivés sur cet environnement. Aucun paiement ne doit être envoyé.');return;}
  const required=depositProvider==='NatCash'?14:12;
  if(!currentUser){openAuth('login');return;}
  if(depositCode.length!==required){depositMessage='Le code doit contenir exactement '+required+' chiffres.';depositMessageType='error';render();return;}
  depositBusy=true;depositMessage='Vérification sécurisée du code…';depositMessageType='';render();
  try{
    const response=await live.api(auth,'/api/deposit/sms',{method:'POST',body:{provider:depositProvider,code:depositCode}});
    const result=response.data||{};
    if(response.status===200&&result.ok&&result.status==='credited'){
      depositCode='';depositMessage='Dépôt confirmé : '+Number(result.amount).toLocaleString('fr-FR')+' HTG ont été ajoutés à ton portefeuille.';depositMessageType='success';
      await refreshAccount();
    }else{
      const messages={
        operations_disabled:'Les opérations financières sont désactivées sur cet environnement de test. Aucun dépôt n’a été effectué.',
        not_found:'Code introuvable pour le moment. Vérifie le SMS et réessaie après sa réception par le serveur.',
        already_used:'Ce code a déjà été utilisé.',
        invalid_code:'Le code ne correspond pas au format '+required+' chiffres attendu pour '+depositProvider+'.',
        too_many_attempts:'Trop de tentatives. Réessaie dans 15 minutes.',
        wallet_frozen:'Ton portefeuille est bloqué. Contacte l’assistance.',
        wallet_missing:'Portefeuille introuvable pour ce compte.',
        backend_not_configured:'Le backend de test n’est pas encore configuré.'
      };
      depositMessage=messages[result.status]||'Vérification impossible. Réessaie plus tard.';
      depositMessageType='error';
    }
  }catch(error){console.error('Dépôt Nova Boost non vérifié :',error);depositMessage='Connexion au serveur impossible. Aucun crédit n’a été confirmé.';depositMessageType='error';}
  finally{depositBusy=false;render();}
}
function render(){
  const pages={home:homePage,services:servicesPage,orders:ordersPage,gifts:giftsPage,wallet:walletPage,deposit:depositPage,account:accountPage,support:supportPage,referral:()=>growth.referralPage(escapeHtml)};
  app.innerHTML=(pages[activeTab]||homePage)();
  if(activeTab==='account'){
    const seenAccountRows=new Set();
    app.querySelectorAll('.account-group .account-row').forEach(row=>{
      const title=row.querySelector('.account-row-copy strong')?.textContent?.trim().replace(/\s+/g,' ').toLocaleLowerCase();
      if(title&&seenAccountRows.has(title)) row.remove();
      else if(title) seenAccountRows.add(title);
    });
  }
  if(accountState==='loading'){
    headerBalance.innerHTML='<span class="header-balance-loading" role="status" aria-label="Chargement du portefeuille"></span>';
  }else{
    headerBalance.textContent=accountState==='ready'&&account?.wallet?live.htg(account.wallet.balance_usd):'Portefeuille';
  }
  app.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.go)));
  app.querySelectorAll('[data-auth]').forEach(b=>b.addEventListener('click',()=>openAuth(b.dataset.auth)));
  app.querySelectorAll('[data-info]').forEach(b=>b.addEventListener('click',()=>info(b.dataset.info)));
  app.querySelectorAll('[data-service]:not(:disabled)').forEach(b=>b.addEventListener('click',()=>startPurchase(b.dataset.service)));
  app.querySelectorAll('[data-category]').forEach(b=>b.addEventListener('click',()=>{activeCategory=b.dataset.category;render();}));
  app.querySelectorAll('[data-order]').forEach(b=>b.addEventListener('click',()=>{orderFilter=b.dataset.order;render();}));
  if(activeTab==='referral')growth.bindReferral(app,auth,render);
  app.querySelectorAll('[data-review]').forEach(b=>b.addEventListener('click',async()=>{const o=(account?.orders||[]).find(x=>x.id===b.dataset.review);if(await growth.openReviewDialog(auth,b.dataset.review,o?.service_name)){info('Merci pour ton avis.');await refreshAccount();}}));
  app.querySelectorAll('[data-tx]').forEach(b=>b.addEventListener('click',()=>{txFilter=b.dataset.tx;render();}));
  const search=document.getElementById('serviceSearch');
  if(search){
    search.addEventListener('input',e=>{
      searchText=e.target.value;
      const box=document.getElementById('serviceResults');
      if(!box)return;
      box.innerHTML=serviceResults();
      box.querySelectorAll('[data-service]:not(:disabled)').forEach(b=>b.addEventListener('click',()=>startPurchase(b.dataset.service)));
    });
    search.form?.addEventListener('submit',e=>e.preventDefault());
    // Touche « Rechercher » du clavier : ferme le clavier pour laisser voir les résultats.
    search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur();}});
  }
  document.getElementById('balanceToggle')?.addEventListener('click',()=>{balanceVisible=!balanceVisible;render();});
  document.getElementById('depositBtn')?.addEventListener('click',()=>{depositProvider='MonCash';depositCode='';depositMessage='';depositMessageType='';setTab('deposit');});
  app.querySelectorAll('[data-back-wallet]').forEach(b=>b.addEventListener('click',()=>setTab('wallet')));
  app.querySelectorAll('[data-deposit-provider]').forEach(b=>b.addEventListener('click',()=>{depositProvider=b.dataset.depositProvider;depositCode='';depositMessage='';depositMessageType='';render();}));
  let depositCopyTimer;
  app.querySelectorAll('[data-copy-deposit-number]').forEach(b=>b.addEventListener('click',async()=>{
    const number=b.dataset.copyDepositNumber;
    const status=document.getElementById('depositCopyStatus');
    const label=b.querySelector('span');
    try{
      if(navigator.clipboard&&window.isSecureContext) await navigator.clipboard.writeText(number);
      else {const field=document.createElement('textarea');field.value=number;field.setAttribute('readonly','');field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied)throw new Error('copy_failed');}
      if(depositCopyTimer) clearTimeout(depositCopyTimer);
      if(status) status.textContent='Numéro copié avec succès.';
      if(label) label.textContent='Copié';
      depositCopyTimer=setTimeout(()=>{
        if(!b.isConnected) return;
        if(status) status.textContent='Vérifie le nom du bénéficiaire avant de confirmer ton paiement.';
        if(label) label.textContent='Copier';
      },2000);
    }catch(_){
      if(status) status.textContent='Copie impossible. Sélectionne le numéro manuellement.';
    }
  }));
  const depositInput=document.getElementById('depositCode');
  if(depositInput)depositInput.addEventListener('input',e=>{depositCode=e.target.value.replace(/\D/g,'').slice(0,depositProvider==='NatCash'?14:12);e.target.value=depositCode;const count=document.getElementById('depositCodeCount');if(count)count.textContent=depositCode.length+'/'+(depositProvider==='NatCash'?14:12);const submit=document.getElementById('depositVerify');if(submit)submit.disabled=depositBusy||depositCode.length!==(depositProvider==='NatCash'?14:12);});
  document.getElementById('depositVerify')?.addEventListener('click',submitSmsDeposit);
  document.getElementById('transferBtn')?.addEventListener('click',()=>runFlow('Transfert',()=>live.runTransfer({auth})));
  document.getElementById('withdrawBtn')?.addEventListener('click',()=>runFlow('Retrait',()=>live.runWithdraw({auth})));
  document.getElementById('notifBtn')?.addEventListener('click',()=>runFlow('Notifications',()=>live.showNotifications(auth)));
  const pushBtn=document.getElementById('pushBtn');
  if(pushBtn){refreshPushRow();pushBtn.addEventListener('click',async()=>{if(!currentUser){openAuth('login');return;}await togglePush(auth,info);refreshPushRow();});}
  document.getElementById('settingsBtn')?.addEventListener('click',()=>{if(!currentUser){openAuth('login');return;}openSettings(auth,info);});
  document.getElementById('signOutBtn')?.addEventListener('click',signOut);
  document.getElementById('changePinBtn')?.addEventListener('click',()=>{if(!currentUser){openAuth('login');return;}changePin();});
  document.getElementById('forgotPinBtn')?.addEventListener('click',()=>{if(!currentUser){openAuth('login');return;}forgotPin(auth,info);});
}
// Après un rafraîchissement (« tirer vers le bas ») sur une page de commande : la rouvre tout de suite, sans passer
// par l'accueil, comme sur Cash Boost. Le solde affiche « … » le temps du chargement.
// Ce qui avait été tapé (montant, adresse, ID) n'est pas gardé.
let reopenedCode='';
function reopenEarly(){
  const code=openServiceAfterReload();
  const service=services.find(s=>s.code===code);
  if(service&&!document.querySelector('body > .nbo')){
    reopenedCode=code;
    activeTab='services';document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab==='services'));render();
    launchOrder(service);
  }
  // index.html a caché l'accueil avant le premier affichage (classe nbo-open sur <html>) ; la page de commande prend le relais.
  document.documentElement.classList.remove('nbo-open');
}
// Une fois le catalogue et la session connus : si le service n'est pas disponible ou si personne n'est connecté,
// la page rouverte est refermée et la page des services s'affiche.
function checkReopened(){
  if(!reopenedCode)return;
  const service=services.find(s=>s.code===reopenedCode);
  reopenedCode='';
  if(service&&service.isActive&&service.canOrder&&currentUser)return;
  window.dispatchEvent(new Event(CLOSE_EVENT));
  try{sessionStorage.removeItem('nova_open_service');}catch(_){}
}
// Déconnexion : ce téléphone cesse d'abord de recevoir les notifications de ce compte.
async function signOut(){await disablePush(auth).catch(()=>{});const {error}=await auth.signOut();if(error){info(error.message||'Déconnexion impossible.');return;}stopPoll();currentUser=null;account=null;accountState='idle';accountError='';live.clearSession();activeTab='home';document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab==='home'));render();}
document.querySelectorAll('.navitem').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
document.getElementById('closeModal').addEventListener('click',closeAuth);
modal.addEventListener('click',e=>{if(e.target===modal)closeAuth();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeAuth();});
document.getElementById('notificationBtn').addEventListener('click',()=>runFlow('Notifications',()=>live.showNotifications(auth)));
document.getElementById('authSwitch').addEventListener('click',()=>openAuth(modalMode==='signup'?'login':'signup'));
// Retour depuis Google sans choisir de compte (bouton Précédent, page restaurée du cache) : réactiver le bouton.
function resetGoogleButton(){const b=document.getElementById('authGoogle');if(b){b.disabled=false;b.removeAttribute('aria-busy');}}
window.addEventListener('pageshow',resetGoogleButton);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resetGoogleButton();});
document.getElementById('authGoogle').addEventListener('click',async e=>{
  const btn=e.currentTarget;if(btn.disabled)return;btn.disabled=true;btn.setAttribute('aria-busy','true');authNotice.hidden=true;
  window.setTimeout(resetGoogleButton,8000);
  try{const r=await auth.signIn.social({provider:'google',callbackURL:window.location.origin+'/'});if(r?.error)throw new Error(authErrorFr(r.error.message));}
  catch(error){showNotice(error.message||'Connexion Google impossible.',true);resetGoogleButton();}
});
authForm.addEventListener('submit',async e=>{
  e.preventDefault();authSubmit.disabled=true;authSubmit.textContent='Veuillez patienter…';authNotice.hidden=true;
  const email=document.getElementById('email').value.trim(),password=document.getElementById('password').value;
  try{
    const result=modalMode==='signup'?await auth.signUp.email({email,password,name:document.getElementById('fullName').value.trim()}):await auth.signIn.email({email,password});
    if(result.error)throw new Error(authErrorFr(result.error.message));
    let user=result.data?.user||null;if(!user){const session=await auth.getSession();if(!session.error)user=session.data?.user||null;}
    live.clearSession();currentUser=user;authNotice.textContent=modalMode==='signup'?'Compte créé.':'Connexion réussie.';authNotice.hidden=false;
    if(modalMode==='signup'&&!user){showNotice('Compte créé. Vérifie le retour de Neon Auth avant de poursuivre.');}
    render();if(user)refreshAccount();
    window.setTimeout(()=>{closeAuth();if(modalMode==='signup'&&currentUser&&growth.hasPendingReferral()){pendingTab=null;setTab('referral');}else if(pendingTab&&currentUser){const t=pendingTab;pendingTab=null;setTab(t);}},900);
  }catch(error){showNotice(authErrorFr(error.message||'Une erreur est survenue.'),true);}
  finally{authSubmit.disabled=false;authSubmit.textContent=modalMode==='signup'?'Créer mon compte':'Se connecter';}
});
growth.captureReferralFromUrl();
growth.loadPublicStats().then(()=>{if(activeTab==='home')render();});
registerServiceWorker();
(async()=>{accountState='loading';render();reopenEarly();try{const response=await fetch('/api/services',{headers:{Accept:'application/json'}});if(response.ok){const payload=await response.json();financialOpsEnabled=payload.financial_ops_enabled===true;depositsEnabled=payload.deposits_enabled===true;withdrawalsEnabled=payload.withdrawals_enabled===true;const byCode=new Map((payload.services||[]).map(item=>[item.code,item]));services.forEach(service=>{const row=byCode.get(service.code);if(row)service.isActive=row.is_active===true;service.canOrder=financialOpsEnabled&&service.isActive;});render();}}catch(error){console.warn('Catalogue Nova Boost indisponible :',error);}try{const {data,error}=await auth.getSession();if(error)throw error;currentUser=data?.user||null;checkReopened();if(currentUser)refreshAccount();else{accountState='idle';render();window.dispatchEvent(new Event(BAL_EVENT));}}catch(error){console.error('Session Nova Boost non restaurée :',error);checkReopened();}})();
