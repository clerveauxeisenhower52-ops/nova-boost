import './app.css';
import { createAuthClient } from '@neon/neon-js/auth';
import * as live from './live.js';
import { homePage as homeView, serviceRow } from './home.js';
import { openOrder } from './order.js';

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
let account=null,accountState='idle',accountError='';
let depositProvider='MonCash',depositCode='',depositBusy=false,depositMessage='',depositMessageType='';

const escapeHtml=live.esc;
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
  const protectedTabs=['orders','gifts','wallet','account','deposit'];
  if(!currentUser&&protectedTabs.includes(tab)){pendingTab=tab;openAuth('login');return;}
  activeTab=tab;document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab===(tab==='deposit'?'wallet':tab)));
  render();window.scrollTo({left:0,top:0,behavior:'instant'});
  try{sessionStorage.setItem('nova_last_tab',tab);}catch(_){}
}

// ---- Live account data (balance, orders, transactions, gift codes) ----
async function refreshAccount(){
  if(!currentUser){account=null;accountState='idle';accountError='';render();return;}
  accountState='loading';render();
  try{account=await live.loadAccount(auth);accountState='ready';accountError='';}
  catch(error){console.error('Compte Nova Boost non chargé :',error);account=null;accountState='error';accountError=String(error?.message||'inconnu');}
  render();
}
const ORDER_STATUS={pending:['En attente','pending'],processing:['En cours','pending'],completed:['Terminée','done'],delivered:['Livrée','done'],cancelled:['Annulée','cancelled'],failed:['Échouée','cancelled'],refunded:['Remboursée','cancelled']};
const TX_KIND={credit:['＋','deposit'],debit:['−','purchase'],refund:['↺','purchase'],transfer_in:['＋','transfer'],transfer_out:['➤','transfer'],withdrawal_hold:['⇥','withdrawal'],withdrawal_release:['↺','withdrawal']};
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
  return rows.map(o=>{const label=ORDER_STATUS[o.status]?.[0]||o.status;const name=o.service_name?`${escapeHtml(o.service_name)} · `:'';return `<div class="nb-setting"><span class="nb-list-icon">▤</span><span class="detail"><strong>${name}${escapeHtml(live.htg(o.amount_usd))}</strong><small>${escapeHtml(live.date(o.created_at))}</small></span><span class="arrow">${escapeHtml(label)}</span></div>`;}).join('');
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
  if(!service)return;
  if(!currentUser){openAuth('login');return;}
  openOrder({
    auth,service,
    getBalance:()=>accountState==='ready'&&account?.wallet?Number(account.wallet.balance_usd):null,
    onPaid:refreshAccount,
    onAddFunds:()=>setTab('wallet')
  });
};

function serviceSections(){
  const filtered=services.filter(s=>(activeCategory==='all'||s.category===activeCategory)&&s.name.toLowerCase().includes(searchText.toLowerCase()));
  const section=(cat,title)=>`<h2 class="section-title">${title}</h2><div class="nbh-list">${filtered.filter(s=>s.category===cat).map(s=>serviceRow(s,escapeHtml)).join('')||'<div class="empty">Aucun service trouvé.</div>'}</div>`;
  return `<label class="search-label" for="serviceSearch">Trouver un service</label><input class="search" id="serviceSearch" placeholder="⌕  Rechercher un service..." value="${escapeHtml(searchText)}"><p class="hint">Recherche parmi les services disponibles.</p><div class="chips"><button class="chip ${activeCategory==='all'?'active':''}" data-category="all">Tout</button><button class="chip ${activeCategory==='finance'?'active':''}" data-category="finance">💱 Échange</button><button class="chip ${activeCategory==='games'?'active':''}" data-category="games">🎮 Jeux</button><button class="chip ${activeCategory==='gift'?'active':''}" data-category="gift">🎁 Gift Card</button></div>${activeCategory==='all'||activeCategory==='finance'?section('finance','FINANCE ET CRYPTO'):''}${activeCategory==='all'||activeCategory==='games'?section('games','JEUX'):''}${activeCategory==='all'||activeCategory==='gift'?section('gift','GIFT CARD'):''}`;
}
function homePage(){return homeView({services,esc:escapeHtml});}
function servicesPage(){return `<div class="page-shell"><div class="eyebrow">Catalogue</div><h1 class="page-title">Nos services</h1><p class="sub">Choisis un service et retrouve son parcours de commande.</p>${serviceSections()}</div>`;}
function walletPage(){
  const ready=accountState==='ready'&&account?.wallet;
  const balance=ready?live.htg(account.wallet.balance_usd):'— — — HTG';
  const note=ready?(account.wallet.is_frozen?'Ton portefeuille est bloqué. Contacte l\u2019assistance.':`Solde disponible · Ton code portefeuille : ${account.wallet.wallet_id||'—'}`):(stateNote()||'Le solde sera affiché après connexion sécurisée à ton portefeuille.');
  const orders=account?.orders||[],txs=account?.transactions||[];
  return `<div class="page-shell wallet-modern"><div class="eyebrow">Portefeuille</div><h1 class="page-title">Mon portefeuille</h1><p class="sub">Retrouve ton solde, tes dépôts et tes mouvements.</p><section class="wallet-balance-panel"><div class="wallet-balance-top"><span>Solde total</span><button class="wallet-eye" id="balanceToggle" aria-label="${balanceVisible?'Masquer':'Afficher'} le solde">${balanceVisible?'◉':'◎'}</button></div><div class="wallet-balance-value">${balanceVisible?escapeHtml(balance):'•••••• HTG'}</div><div class="wallet-code">${escapeHtml(note)}</div></section><div class="wallet-shortcuts"><button class="wallet-shortcut wallet-shortcut-deposit" id="depositBtn"><span class="wallet-shortcut-icon">＋</span><strong>Dépôt</strong></button><button class="wallet-shortcut wallet-shortcut-transfer" id="transferBtn"><span class="wallet-shortcut-icon">⇄</span><strong>Transfert</strong></button><button class="wallet-shortcut wallet-shortcut-withdraw" id="withdrawBtn"><span class="wallet-shortcut-icon">↗</span><strong>Retrait</strong></button><button class="wallet-shortcut wallet-shortcut-buy" data-go="services"><span class="wallet-shortcut-icon wallet-buy-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12l1.2 13H4.8L6 8Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 8V6a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span><strong>Achat</strong></button></div><div class="nb-stats"><div class="nb-stat"><strong>${count(orders,()=>true)}</strong><span>Mes commandes</span></div><div class="nb-stat"><strong>${count(txs,t=>t.type==='credit')}</strong><span>Dépôts</span></div><div class="nb-stat"><strong>${count(txs,()=>true)}</strong><span>Mouvements</span></div><div class="nb-stat"><strong>${pendingCount()}</strong><span>En attente</span></div></div><h2 class="section-title">Historique des transactions</h2><div class="nb-filter"><button class="${txFilter==='all'?'active':''}" data-tx="all">Tout</button><button class="${txFilter==='deposit'?'active':''}" data-tx="deposit">Dépôts</button><button class="${txFilter==='purchase'?'active':''}" data-tx="purchase">Achats</button><button class="${txFilter==='transfer'?'active':''}" data-tx="transfer">Transferts</button><button class="${txFilter==='withdrawal'?'active':''}" data-tx="withdrawal">Retraits</button></div><div class="nb-list">${txList()}</div></div>`;
}
function depositPage(){
  const nat=depositProvider==='NatCash',need=nat?14:12;
  const ready=accountState==='ready'&&account?.wallet;
  const balance=ready?live.htg(account.wallet.balance_usd):'— HTG';
  return `<div class="page-shell deposit-page">
    <button class="deposit-back" data-back-wallet>‹ Retour au portefeuille</button>
    <div class="eyebrow">Portefeuille · Dépôt</div>
    <h1 class="page-title">Ajouter des fonds</h1>
    <p class="sub">Recharge ton portefeuille avec MonCash ou NatCash. Le montant sera lu directement dans le SMS de paiement vérifié.</p>
    <section class="nb-card deposit-balance"><span class="nb-muted">Solde actuel</span><strong>${escapeHtml(balance)}</strong></section>
    <div class="deposit-providers" role="group" aria-label="Choisir le moyen de paiement">
      <button type="button" class="deposit-provider ${nat?'':'active'}" data-deposit-provider="MonCash" aria-pressed="${!nat}"><span class="deposit-provider-mark moncash-mark">M</span><span><strong>MonCash</strong><small>Txn ID · 12 chiffres</small></span></button>
      <button type="button" class="deposit-provider ${nat?'active':''}" data-deposit-provider="NatCash" aria-pressed="${nat}"><span class="deposit-provider-mark natcash-mark">N</span><span><strong>NatCash</strong><small>TransCode · 14 chiffres</small></span></button>
    </div>
    <section class="nb-card deposit-recipient">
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
    <section class="nb-card deposit-instructions">
      <div class="deposit-step"><span>1</span><div><strong>Effectue ton paiement</strong><p>Envoie ton paiement au numéro officiel affiché ci-dessus et vérifie le nom du bénéficiaire.</p></div></div>
      <div class="deposit-step"><span>2</span><div><strong>Récupère le code dans le SMS</strong><p>${nat?'Ouvre le SMS NatCash et copie le TransCode de 14 chiffres.':'Ouvre le SMS MonCash et copie le Txn ID de 12 chiffres.'}</p></div></div>
      <div class="deposit-step"><span>3</span><div><strong>Vérifie ton dépôt</strong><p>Le montant est extrait du SMS enregistré côté serveur. Ne saisis aucun montant manuellement.</p></div></div>
    </section>
    <section class="nb-card deposit-form">
      <label class="deposit-label" for="depositCode">${nat?'TransCode NatCash':'Txn ID MonCash'}</label>
      <input id="depositCode" class="deposit-code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="${need}" placeholder="${nat?'Ex. 26072853633942':'Ex. 003560896244'}" value="${escapeHtml(depositCode)}">
      <div class="deposit-code-meta"><span>Code à ${need} chiffres</span><strong id="depositCodeCount">${depositCode.length}/${need}</strong></div>
      <div class="deposit-message ${depositMessageType}" id="depositMessage" role="status" aria-live="polite" ${depositMessage?'':'hidden'}>${escapeHtml(depositMessage)}</div>
      <button class="nb-action primary deposit-submit" id="depositVerify" ${depositBusy||depositCode.length!==need?'disabled':''}>${depositBusy?'Vérification en cours…':'Vérifier mon dépôt'}</button>
      <p class="deposit-safety">Le même code ne peut créditer qu'un seul portefeuille. Aucun montant n'est accepté depuis le navigateur.</p>
    </section>
    <p class="deposit-warning">Important : les coordonnées de réception doivent être configurées et confirmées avant tout paiement. N'envoie pas d'argent à un numéro non vérifié.</p>
  </div>`;
}
function accountPage(){const email=currentUser?.email||'',name=currentUser?.name||email.split('@')[0]||'Mon compte';const ready=accountState==='ready'&&account;const purchases=ready?String(account.orders.length):'—';const since=ready&&account.profile?.created_at?new Date(account.profile.created_at).toLocaleDateString('fr-FR',{month:'long',year:'numeric'}):'—';return `<div class="page-shell"><div class="eyebrow">Compte</div><h1 class="page-title">Mon compte</h1><p class="sub">Gère tes informations personnelles et la sécurité de ton espace.</p><div class="nb-profile"><div class="nb-avatar">${escapeHtml(initials(name))}</div><div><h2>${escapeHtml(name)}</h2><div class="nb-muted">${escapeHtml(email)}</div><small class="nb-muted">Espace Nova Boost</small></div></div><div class="nb-stats"><div class="nb-stat"><strong>${escapeHtml(purchases)}</strong><span>Achats au total</span></div><div class="nb-stat"><strong>${escapeHtml(since)}</strong><span>Membre depuis</span></div></div><h2 class="section-title">Mon espace</h2><div class="nb-list"><button class="nb-setting" data-go="orders"><span class="nb-list-icon">▤</span><span class="detail"><strong>Mes commandes</strong><small>Voir l'historique et le suivi</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="La modification de l'adresse e-mail sera ajoutée avec son parcours de vérification."><span class="nb-list-icon">✉</span><span class="detail"><strong>Modifier l'e-mail</strong><small>Changer l'adresse du compte</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="Le changement de mot de passe nécessite un parcours sécurisé de réinitialisation."><span class="nb-list-icon">⌑</span><span class="detail"><strong>Changer le mot de passe</strong><small>Modifier le mot de passe du compte</small></span><span class="arrow">›</span></button><button class="nb-setting" id="changePinBtn"><span class="nb-list-icon">⌘</span><span class="detail"><strong>Code PIN du portefeuille</strong><small>Changer le PIN à 4 chiffres</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="La connexion biométrique sera configurée dans une étape dédiée."><span class="nb-list-icon">⌁</span><span class="detail"><strong>Connexion rapide</strong><small>Biométrie ou code du téléphone</small></span><span class="arrow">›</span></button><button class="nb-setting" id="notifBtn"><span class="nb-list-icon">♧</span><span class="detail"><strong>Notifications</strong><small>Alertes concernant tes commandes et ton portefeuille</small></span><span class="arrow">›</span></button><button class="nb-setting" data-info="Le programme de parrainage sera ajouté après la création de ses règles et contrôles serveur."><span class="nb-list-icon">♧</span><span class="detail"><strong>Parrainage</strong><small>Inviter des amis et suivre les bonus</small></span><span class="arrow">›</span></button>${currentUser?'<button class="nb-setting danger" id="signOutBtn"><span class="nb-list-icon">⇥</span><span class="detail"><strong>Déconnexion</strong><small>Quitter ton compte Nova Boost</small></span><span class="arrow">›</span></button>':'<button class="nb-setting" data-auth="login"><span class="nb-list-icon">↗</span><span class="detail"><strong>Connexion</strong><small>Accéder à ton espace personnel</small></span><span class="arrow">›</span></button>'}</div><div class="nb-card"><strong>Sécurité du compte</strong><p class="nb-muted">Les fonctions sensibles et les opérations financières sont vérifiées côté serveur et restent désactivées tant que le backend n'est pas validé.</p></div></div>`;}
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
  const pages={home:homePage,services:servicesPage,orders:ordersPage,gifts:giftsPage,wallet:walletPage,deposit:depositPage,account:accountPage};
  app.innerHTML=(pages[activeTab]||homePage)();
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
  app.querySelectorAll('[data-tx]').forEach(b=>b.addEventListener('click',()=>{txFilter=b.dataset.tx;render();}));
  const search=document.getElementById('serviceSearch');
  if(search)search.addEventListener('input',e=>{const pos=e.target.selectionStart;searchText=e.target.value;render();const next=document.getElementById('serviceSearch');next.focus();next.setSelectionRange(pos,pos);});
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
  document.getElementById('signOutBtn')?.addEventListener('click',signOut);
  document.getElementById('changePinBtn')?.addEventListener('click',()=>{if(!currentUser){openAuth('login');return;}changePin();});
}
async function signOut(){const {error}=await auth.signOut();if(error){info(error.message||'Déconnexion impossible.');return;}currentUser=null;account=null;accountState='idle';accountError='';live.clearSession();activeTab='home';document.querySelectorAll('.navitem').forEach(b=>b.classList.toggle('active',b.dataset.tab==='home'));render();}
document.querySelectorAll('.navitem').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
document.getElementById('closeModal').addEventListener('click',closeAuth);
modal.addEventListener('click',e=>{if(e.target===modal)closeAuth();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeAuth();});
document.getElementById('notificationBtn').addEventListener('click',()=>runFlow('Notifications',()=>live.showNotifications(auth)));
authForm.addEventListener('submit',async e=>{
  e.preventDefault();authSubmit.disabled=true;authSubmit.textContent='Veuillez patienter…';authNotice.hidden=true;
  const email=document.getElementById('email').value.trim(),password=document.getElementById('password').value;
  try{
    const result=modalMode==='signup'?await auth.signUp.email({email,password,name:document.getElementById('fullName').value.trim()}):await auth.signIn.email({email,password});
    if(result.error)throw new Error(result.error.message||'Authentification impossible.');
    let user=result.data?.user||null;if(!user){const session=await auth.getSession();if(!session.error)user=session.data?.user||null;}
    live.clearSession();currentUser=user;authNotice.textContent=modalMode==='signup'?'Compte créé.':'Connexion réussie.';authNotice.hidden=false;
    if(modalMode==='signup'&&!user){showNotice('Compte créé. Vérifie le retour de Neon Auth avant de poursuivre.');}
    render();if(user)refreshAccount();
    window.setTimeout(()=>{closeAuth();if(pendingTab&&currentUser){const t=pendingTab;pendingTab=null;setTab(t);}},900);
  }catch(error){showNotice(error.message||'Une erreur est survenue.',true);}
  finally{authSubmit.disabled=false;authSubmit.textContent=modalMode==='signup'?'Créer mon compte':'Se connecter';}
});
(async()=>{accountState='loading';render();try{const response=await fetch('https://nova-boost-auth-hook.cashboost0.workers.dev/api/services',{headers:{Accept:'application/json'}});if(response.ok){const payload=await response.json();const byCode=new Map((payload.services||[]).map(item=>[item.code,item]));services.forEach(service=>{const row=byCode.get(service.code);if(row)service.isActive=row.is_active===true;});render();}}catch(error){console.warn('Catalogue Nova Boost indisponible :',error);}try{const {data,error}=await auth.getSession();if(error)throw error;currentUser=data?.user||null;if(currentUser)refreshAccount();else{accountState='idle';render();}}catch(error){console.error('Session Nova Boost non restaurée :',error);}})();
