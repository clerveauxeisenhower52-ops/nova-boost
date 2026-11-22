// Assistant d'aide Nova Boost (français / créole haïtien) — v2.
// Il répond avec des réponses écrites à l'avance (mots-clés) : aucune IA, aucun appel serveur, aucune action sur le portefeuille.
// Le boutons d'action ne font que changer d'onglet.
import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { api } from './live.js';

const auth = createAuthClient(AUTH_BASE_URL);

const NAME = 'Nova';

const UI = {
  fr: {
    sub: 'Aide pour les services, dépôts et commandes',
    welcome: `Salut ! Je suis ${NAME}, l’assistant Nova Boost. Je peux t’expliquer les services, les dépôts, le PIN, les transferts et le suivi des commandes. Je ne peux effectuer aucun paiement ni modifier ton portefeuille.`,
    quick: { deposit: 'Ajouter des fonds', track: 'Suivre ma commande', services: 'Services disponibles', pin: 'Code PIN' },
    go: { services: 'Voir les services', wallet: 'Mon portefeuille', orders: 'Mes commandes', account: 'Mon compte', gifts: 'Mes Gift Codes' },
    placeholder: 'Écris ta question…', send: 'Envoyer', close: 'Fermer', open: 'Ouvrir l’aide Nova Boost',
    note: 'Ne partage jamais ton mot de passe ni ton code PIN.', lang: 'Kreyòl', langLabel: 'Passer en créole haïtien',
    fallback: 'Je n’ai pas bien compris. Essaie avec d’autres mots, ou choisis un sujet ci-dessous : dépôt, commande, services, PIN, transfert, retrait, Gift Code.',
    fallbackSug: ['Ajouter des fonds', 'Suivre ma commande', 'Code PIN']
  },
  ht: {
    sub: 'Èd pou sèvis, depo ak kòmand',
    welcome: `Bonjou ! Mwen se ${NAME}, asistan Nova Boost la. Mwen ka eksplike w sèvis yo, depo yo, kòd PIN nan, transfè yo ak swivi kòmand yo. Mwen pa ka fè okenn peman ni chanje pòtfèy ou.`,
    quick: { deposit: 'Ajoute lajan', track: 'Swiv kòmand mwen', services: 'Sèvis ki disponib', pin: 'Kòd PIN' },
    go: { services: 'Wè sèvis yo', wallet: 'Pòtfèy mwen', orders: 'Kòmand mwen', account: 'Kont mwen', gifts: 'Gift Code mwen' },
    placeholder: 'Ekri kesyon ou…', send: 'Voye', close: 'Fèmen', open: 'Louvri èd Nova Boost',
    note: 'Pa janm pataje modpas ou ni kòd PIN ou.', lang: 'Français', langLabel: 'Passer en français',
    fallback: 'Mwen pa byen konprann. Eseye ak lòt mo, oswa chwazi yon sijè anba a : depo, kòmand, sèvis, PIN, transfè, retrè, Gift Code.',
    fallbackSug: ['Ajoute lajan', 'Swiv kòmand mwen', 'Kòd PIN']
  }
};

// Chaque sujet : mots-clés (sur texte sans accents, en minuscules), réponse FR/HT, boutons d'action.
const TOPICS = [
  { re: /\b(depot|depo|ajout\w*|fonds|recharg\w* (mon )?(solde|portefeuille)|lajan|alimenter|credit\w*)\b/, go: ['wallet'],
    fr: '**Ajouter des fonds :**\n1. Ouvre l’onglet Portefeuille.\n2. Touche « Ajouter des fonds ».\n3. Indique le montant, la méthode et la référence de ton paiement.\n\nTa demande est vérifiée avant que ton solde soit crédité.',
    ht: '**Ajoute lajan :**\n1. Louvri onglè Pòtfèy la.\n2. Peze « Ajouter des fonds ».\n3. Mete montan an, metòd la ak referans peman w lan.\n\nYo verifye demann ou an anvan yo kredite balans ou.' },
  { re: /\b(suivre|suivi|swiv\w*|statut|commande|kommand|kòmand|komand|livraison|livre|livr\w*|ou est)\b/, go: ['orders'],
    fr: '**Suivre une commande :** ouvre l’onglet « Commandes ». Chaque commande affiche son statut (en attente, en cours, terminée, annulée). Tu peux filtrer par statut.',
    ht: '**Swiv yon kòmand :** louvri onglè « Commandes ». Chak kòmand montre estati li (an atant, ap trete, fini, anile). Ou ka filtre pa estati.' },
  { re: /\b(service|sevis|sèvis|disponible|disponib|prix|cout\w*|koute|tarif|combien|konbyen|free fire|pubg|binance|plasma|pocket|netflix|apple|nintendo|karta|blood|poppo)\b/, go: ['services'],
    fr: '**Services :** ouvre l’onglet Services. Ceux dont le bouton affiche « Commander » sont disponibles ; « Bientôt » veut dire qu’ils ne sont pas encore ouverts. Tu choisis le montant sur la page du service avant de payer.',
    ht: '**Sèvis :** louvri onglè Sèvis la. Sa ki gen bouton « Commander » disponib ; « Bientôt » vle di yo poko louvri. Ou chwazi montan an sou paj sèvis la anvan w peye.' },
  { re: /\b(pin|code secret|kod pin|kòd pin|kod sekre|kòd sekrè|bloque|bloke|oublie pin)\b/, go: ['account'],
    fr: '**Code PIN :** c’est un code à 4 chiffres qui confirme chaque achat, transfert et retrait. Il est créé la première fois que tu en as besoin. Tu peux le changer dans Compte → « Code PIN du portefeuille ». Après trop d’erreurs, il est bloqué temporairement : réessaie plus tard. Ne le partage jamais.',
    ht: '**Kòd PIN :** se yon kòd 4 chif ki konfime chak acha, transfè ak retrè. Yo kreye l premye fwa w bezwen l. Ou ka chanje l nan Kont → « Code PIN du portefeuille ». Apre twòp erè, li bloke pou yon tan : eseye ankò pita. Pa janm pataje l.' },
  { re: /\b(transfert|transfer\w*|transfè|voyer|envoyer|envoi|nb-|code portefeuille|kod pòtfèy|kòd pòtfèy)\b/, go: ['wallet'],
    fr: '**Transfert interne :** dans Portefeuille, touche « Transfert interne » et saisis le code portefeuille du destinataire (format NB-XXXX). Vérifie le nom affiché avant de confirmer, puis valide avec ton PIN. Ton propre code est affiché sous ton solde.',
    ht: '**Transfè entèn :** nan Pòtfèy, peze « Transfert interne » epi mete kòd pòtfèy moun nan (fòma NB-XXXX). Verifye non ki parèt la anvan w konfime, epi valide ak PIN ou. Kòd pa w la parèt anba balans ou.' },
  { re: /\b(retrait|retire\w*|retrè|retre|retirer|cash ?out|withdraw\w*)\b/, go: ['wallet'],
    fr: '**Retrait :** dans Portefeuille, touche « Demander un retrait », indique le montant, le réseau et la destination, puis confirme avec ton PIN. Le montant est bloqué tout de suite et la demande est payée après vérification.',
    ht: '**Retrè :** nan Pòtfèy, peze « Demander un retrait », mete montan an, rezo a ak destinasyon an, epi konfime ak PIN ou. Montan an bloke touswit epi yo peye demann lan apre verifikasyon.' },
  { re: /\b(gift|cadeau|kado|carte|code cadeau)\b/, go: ['gifts'],
    fr: '**Gift Codes :** quand une commande de carte cadeau est livrée, ton code apparaît dans l’onglet « Gift Codes ».',
    ht: '**Gift Code yo :** lè yo livre yon kòmand kat kado, kòd ou parèt nan onglè « Gift Codes ».' },
  { re: /\b(session|expire\w*|deconnect\w*|connexion|connecter|login|mot de passe|modpas|password|konekte)\b/, go: ['account'],
    fr: '**Connexion :** si tu vois « Session expirée », recharge la page ou reconnecte-toi. Le changement de mot de passe n’est pas encore disponible dans l’application.',
    ht: '**Koneksyon :** si w wè « Session expirée », rechaje paj la oswa konekte ankò. Chanje modpas la poko disponib nan aplikasyon an.' },
  { re: /\b(support|sipo|sipò|aide humaine|probleme|pwoblem|pwoblèm|erreur|erè|rembours\w*|bug)\b/,
    fr: 'Pour un problème sur une commande, un dépôt ou ton compte, prépare le montant, l’heure et la référence concernée, et ne partage jamais ton mot de passe ni ton PIN. Le contact du support n’est pas encore ajouté à l’application.',
    ht: 'Si w gen yon pwoblèm ak yon kòmand, yon depo oswa kont ou, prepare montan an, lè a ak referans lan, epi pa janm pataje modpas ou ni PIN ou. Kontak sipò a poko ajoute nan aplikasyon an.' },
  { re: /\b(merci|mesi|thanks|thank)\b/,
    fr: 'Avec plaisir ! Pose-moi une autre question si besoin.', ht: 'Pa dekwa ! Poze m yon lòt kesyon si w bezwen.' },
  { re: /\b(salut|bonjour|bonsoir|hello|hi|bonjou|bonswa|alo|sak pase)\b/,
    fr: 'Salut ! Dis-moi ce que tu veux savoir : dépôt, commande, services, PIN, transfert, retrait…', ht: 'Bonjou ! Di m sa w vle konnen : depo, kòmand, sèvis, PIN, transfè, retrè…' }
];

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function answer(text) {
  const q = norm(text);
  return TOPICS.find(t => t.re.test(q)) || null;
}

const CSS = `
#nba{position:fixed;right:12px;bottom:calc(92px + env(safe-area-inset-bottom,0px));z-index:900;color:#f8f8fb;font-family:inherit}
#nba *{box-sizing:border-box}
#nba-launch{display:grid;place-items:center;width:50px;height:50px;padding:0;border:2px solid #19c6e6;border-radius:50%;background:#0b1220;color:#19c6e6;box-shadow:0 8px 28px #0891b266;cursor:pointer;transition:transform .25s ease,opacity .25s ease}
#nba-launch svg{width:26px;height:26px}
#nba-launch.away{transform:translateX(90px);opacity:0;pointer-events:none}
#nba-panel{display:none;position:fixed;right:12px;bottom:calc(152px + env(safe-area-inset-bottom,0px));width:min(390px,calc(100vw - 24px));height:min(560px,calc(100dvh - 200px));background:#11131b;border:1px solid #2b3a55;border-radius:22px;overflow:hidden;box-shadow:0 20px 70px #0009;flex-direction:column}
#nba-panel.open{display:flex}
#nba-panel.kb{top:var(--nba-top,8px);bottom:auto;height:var(--nba-h,calc(100dvh - 16px));max-height:560px}
.nba-head{display:flex;align-items:center;gap:10px;padding:13px 14px;background:#151a27;border-bottom:1px solid #292d3b;flex:none}
.nba-head>div{flex:1;min-width:0}
.nba-title{font-weight:800}.nba-sub{font-size:12px;color:#aeb4c2;margin-top:2px}
.nba-lang,.nba-close{flex:none;height:36px;border:1px solid #304363;border-radius:999px;background:transparent;color:#bcd7ff;font:inherit;font-size:12px;font-weight:700;cursor:pointer}
.nba-lang{padding:0 12px}.nba-close{width:36px;font-size:22px;border-radius:10px}
#nba-msgs{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:14px;display:flex;flex-direction:column;gap:10px}
.nba-msg{max-width:90%;padding:11px 13px;border-radius:15px;line-height:1.45;font-size:14px;overflow-wrap:anywhere}
.nba-msg.bot{align-self:flex-start;background:#1b2030;border-bottom-left-radius:5px}
.nba-msg.user{align-self:flex-end;background:#2563eb;color:#fff;border-bottom-right-radius:5px}
.nba-msg p{margin:0 0 7px}.nba-msg p:last-child,.nba-msg ol:last-child{margin-bottom:0}
.nba-msg ol{margin:0 0 7px;padding-left:20px}.nba-msg li{margin:0 0 4px}.nba-msg strong{color:#fff}
.nba-actions{align-self:flex-start;display:flex;flex-wrap:wrap;gap:7px;max-width:95%}
.nba-act{border:0;border-radius:999px;background:linear-gradient(135deg,#3986f6,#19c6e6);color:#07101d;padding:9px 14px;font:inherit;font-size:13px;font-weight:800;cursor:pointer}
.nba-sug,.nba-quick button{border:1px solid #304363;border-radius:999px;background:#151a27;color:#dbeafe;padding:8px 11px;font:inherit;font-size:12px;cursor:pointer}
.nba-quick{display:flex;flex-wrap:wrap;gap:7px;padding:0 12px 10px;flex:none}
.nba-form{display:flex;gap:8px;padding:12px;border-top:1px solid #292d3b;background:#151a27;flex:none}
#nba-input{min-width:0;flex:1;border:1px solid #304363;border-radius:13px;background:#0d1320;color:#f8f8fb;padding:12px;font:inherit;font-size:16px}
#nba-send{border:0;border-radius:13px;background:#19c6e6;color:#06202a;font:inherit;font-weight:800;padding:0 15px;cursor:pointer}
.nba-note{font-size:11px;color:#8d96a8;text-align:center;padding:0 12px 9px;background:#151a27;flex:none}
`;

const BOT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.6-5.4A8.5 8.5 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" stroke-width="2.6"/></svg>';

function init() {
  if (document.getElementById('nba')) return;
  let lang = 'fr';
  try {
    const saved = localStorage.getItem('nb_as_lang');
    if (saved === 'fr' || saved === 'ht') lang = saved;
    else if (/^(ht|hat)/i.test(navigator.language || '')) lang = 'ht';
  } catch { /* sans effet */ }
  const T = () => UI[lang];

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = 'nba';
  root.innerHTML = `<section id="nba-panel" role="dialog" aria-labelledby="nba-title">
    <header class="nba-head"><div><div class="nba-title" id="nba-title">${NAME}</div><div class="nba-sub" id="nba-sub"></div></div><button type="button" class="nba-lang" id="nba-lang"></button><button type="button" class="nba-close" id="nba-close">×</button></header>
    <div id="nba-msgs" aria-live="polite"></div>
    <div class="nba-quick" id="nba-quick"><button type="button" data-k="deposit"></button><button type="button" data-k="track"></button><button type="button" data-k="services"></button><button type="button" data-k="pin"></button></div>
    <form class="nba-form" id="nba-form"><input id="nba-input" maxlength="300" autocomplete="off"><button id="nba-send" type="submit"></button></form>
    <div class="nba-note" id="nba-note"></div></section>
    <button type="button" id="nba-launch" aria-expanded="false" aria-controls="nba-panel">${BOT_ICON}</button>`;
  document.body.append(root);

  const $ = id => root.querySelector('#' + id);
  const panel = $('nba-panel'), launch = $('nba-launch'), msgs = $('nba-msgs'), input = $('nba-input'), form = $('nba-form'), quick = $('nba-quick');
  const QUICK_Q = { deposit: { fr: 'Comment ajouter des fonds ?', ht: 'Kijan pou m ajoute lajan ?' }, track: { fr: 'Comment suivre ma commande ?', ht: 'Kijan pou m swiv kòmand mwen ?' }, services: { fr: 'Quels services sont disponibles ?', ht: 'Ki sèvis ki disponib ?' }, pin: { fr: 'À quoi sert le code PIN ?', ht: 'Kisa kòd PIN nan sèvi ?' } };
  let started = false;

  const scrollDown = () => { msgs.scrollTop = msgs.scrollHeight; };

  // Mise en forme sûre (aucun HTML injecté) : **gras**, listes numérotées, paragraphes.
  function inline(parent, text) {
    String(text).split('**').forEach((part, i) => {
      if (!part) return;
      if (i % 2) { const b = document.createElement('strong'); b.textContent = part; parent.append(b); }
      else parent.append(document.createTextNode(part));
    });
  }
  function rich(node, text) {
    let list = null;
    String(text).split('\n').forEach(raw => {
      const line = raw.trim();
      if (!line) { list = null; return; }
      const ol = line.match(/^\d+[.)]\s+(.*)$/);
      if (ol) {
        if (!list) { list = document.createElement('ol'); node.append(list); }
        const li = document.createElement('li'); inline(li, ol[1]); list.append(li);
      } else {
        list = null;
        const p = document.createElement('p'); inline(p, line); node.append(p);
      }
    });
  }
  function addMsg(text, role) {
    const n = document.createElement('div');
    n.className = 'nba-msg ' + role;
    if (role === 'user') n.textContent = text; else rich(n, text);
    msgs.append(n);
    scrollDown();
  }
  function addActions(gos, sugs) {
    const wrap = document.createElement('div');
    wrap.className = 'nba-actions';
    (gos || []).forEach(page => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'nba-act'; b.textContent = T().go[page];
      b.addEventListener('click', () => { toggle(false); document.querySelector(`.navitem[data-tab="${page}"]`)?.click(); });
      wrap.append(b);
    });
    (sugs || []).forEach(q => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'nba-sug'; b.textContent = q;
      b.addEventListener('click', () => ask(q));
      wrap.append(b);
    });
    if (wrap.children.length) { msgs.append(wrap); scrollDown(); }
  }

  function applyLang() {
    const t = T();
    $('nba-sub').textContent = t.sub;
    quick.querySelectorAll('button').forEach(b => { b.textContent = t.quick[b.dataset.k]; });
    input.placeholder = t.placeholder;
    input.setAttribute('aria-label', t.placeholder);
    $('nba-send').textContent = t.send;
    $('nba-note').textContent = t.note;
    $('nba-close').setAttribute('aria-label', t.close);
    launch.setAttribute('aria-label', t.open);
    $('nba-lang').textContent = t.lang;
    $('nba-lang').setAttribute('aria-label', t.langLabel);
    const w = msgs.querySelector('[data-welcome]');
    if (w) { w.textContent = ''; rich(w, t.welcome); }
  }
  const welcome = document.createElement('div');
  welcome.className = 'nba-msg bot';
  welcome.dataset.welcome = '1';
  msgs.append(welcome);
  applyLang();

  async function ask(text) {
    const q = String(text).trim();
    if (!q) return;
    try {
      const response = await api(auth, '/api/assistant/request', { method: 'POST' });
      if (!response?.data?.ok) {
        const status = response?.data?.status;
        if (status === 'too_many_requests') {
          addMsg('Tu as atteint la limite de demandes pour aujourd’hui. Réessaie demain.', 'bot');
          return;
        }
        if (status === 'unauthenticated' || status === 'no_jwt') {
          addMsg('Session expirée. Reconnecte-toi puis réessaie.', 'bot');
          return;
        }
        addMsg('L’assistant est indisponible pour le moment. Réessaie plus tard.', 'bot');
        return;
      }
    } catch (error) {
      console.error('Assistant Nova Boost :', error);
      addMsg('Connexion à l’assistant impossible. Réessaie plus tard.', 'bot');
      return;
    }
    started = true;
    quick.style.display = 'none';
    msgs.querySelectorAll('.nba-actions').forEach(n => n.remove());
    addMsg(q, 'user');
    const topic = answer(q);
    if (topic) { addMsg(topic[lang], 'bot'); addActions(topic.go, []); }
    else { addMsg(T().fallback, 'bot'); addActions([], T().fallbackSug); }
  }

  // Clavier mobile : le panneau suit la zone réellement visible.
  let focused = false;
  const baseH = () => baseH.v || (baseH.v = window.visualViewport ? window.visualViewport.height : window.innerHeight);
  function syncViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    if (vv.height > baseH()) baseH.v = vv.height;
    const shown = focused && panel.classList.contains('open') && baseH() - vv.height > 120 && vv.scale <= 1.05;
    panel.classList.toggle('kb', shown);
    if (shown) {
      panel.style.setProperty('--nba-top', Math.round(vv.offsetTop + 4) + 'px');
      panel.style.setProperty('--nba-h', Math.max(180, Math.min(560, Math.round(vv.height - 8))) + 'px');
    }
    launch.style.visibility = shown ? 'hidden' : '';
  }
  input.addEventListener('focus', () => { focused = true; syncViewport(); });
  input.addEventListener('blur', () => { focused = false; syncViewport(); });
  window.visualViewport?.addEventListener('resize', syncViewport, { passive: true });

  function toggle(open) {
    panel.classList.toggle('open', open);
    launch.setAttribute('aria-expanded', String(open));
    if (open) { launch.classList.remove('away'); input.focus({ preventScroll: true }); syncViewport(); }
    else { focused = false; panel.classList.remove('kb'); launch.style.visibility = ''; if (document.activeElement === input) input.blur(); }
  }

  let idle;
  const slideAway = () => {
    if (panel.classList.contains('open')) return;
    launch.classList.add('away');
    clearTimeout(idle);
    idle = setTimeout(() => launch.classList.remove('away'), 700);
  };
  window.addEventListener('scroll', slideAway, { passive: true, capture: true });

  launch.addEventListener('click', () => toggle(!panel.classList.contains('open')));
  $('nba-close').addEventListener('click', () => toggle(false));
  $('nba-lang').addEventListener('click', () => {
    lang = lang === 'fr' ? 'ht' : 'fr';
    try { localStorage.setItem('nb_as_lang', lang); } catch { /* sans effet */ }
    applyLang();
  });
  // Garder le clavier ouvert quand on touche Kreyòl, Envoyer ou une suggestion.
  [$('nba-lang'), $('nba-send'), quick].forEach(el => ['pointerdown', 'mousedown'].forEach(ev => el.addEventListener(ev, e => { if (e.target.closest('button')) e.preventDefault(); })));
  quick.addEventListener('click', e => { const b = e.target.closest('button'); if (b) ask(QUICK_Q[b.dataset.k][lang]); });
  form.addEventListener('submit', e => { e.preventDefault(); const v = input.value; input.value = ''; ask(v); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel.classList.contains('open')) toggle(false); });
  void started;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
