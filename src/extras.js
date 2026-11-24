// Finitions reprises de Cash Boost : FAQ, barre du bas qui se cache au défilement, installation en appli (PWA), assistant d'aide.
// Rien ici n'appelle le backend : le contenu de la FAQ décrit uniquement ce que Nova Boost fait déjà.
import './assistant.js';

const GROUPS = [
  { t: 'Commander et payer', items: [
    { q: 'Comment passer une commande ?', a: '<p>Ouvre l’onglet Services, choisis un service disponible, indique le montant et l’identifiant du compte à recharger, coche la confirmation puis touche « Acheter maintenant ». Ton PIN est demandé pour valider. Le suivi apparaît dans l’onglet « Commandes ».</p>' },
    { q: 'Pourquoi un service affiche « Bientôt » ?', a: '<p>Ce service n’est pas encore activé. Son bouton devient « Commander » dès qu’il est ouvert.</p>' },
    { q: 'Comment ajouter des fonds ?', a: '<p>Dans l’onglet Portefeuille, touche « Dépôt » et choisis MonCash ou NatCash. Envoie ton paiement au numéro officiel affiché, puis colle le code reçu par SMS (Txn ID MonCash à 12 chiffres ou TransCode NatCash à 14 chiffres). Le montant est lu dans le SMS vérifié par le serveur et ton solde est crédité aussitôt. Un même code ne peut servir qu’une fois.</p>' },
    { q: 'Que se passe-t-il si ma commande échoue ?', a: '<p>Si une commande payée passe en « Échouée » ou « Annulée », le montant est remboursé automatiquement sur ton portefeuille. Le remboursement apparaît dans ton historique.</p>' },
    { q: 'Comment laisser un avis ?', a: '<p>Dans l’onglet « Commandes », touche « Laisser un avis » sous une commande terminée. Un seul avis par commande ; seuls ton prénom et l’initiale de ton nom peuvent être affichés.</p>' },
    { q: 'Où trouver mon Gift Code ?', a: '<p>Dans l’onglet « Gift Codes », dès que la commande est livrée.</p>' }
  ] },
  { t: 'Portefeuille et sécurité', items: [
    { q: 'À quoi sert le code PIN ?', a: '<p>Ce code à 4 chiffres confirme chaque achat, transfert et retrait. Il est créé la première fois que tu en as besoin et peut être changé dans l’onglet Compte. Après trop d’erreurs, il est bloqué temporairement.</p>' },
    { q: 'Comment envoyer de l’argent à un autre client ?', a: '<p>Avec « Transfert interne » dans le portefeuille, en saisissant le code portefeuille du destinataire (format NB-…). Vérifie le nom affiché avant de confirmer.</p>' },
    { q: 'Comment demander un retrait ?', a: '<p>Touche « Demander un retrait » dans le portefeuille. Le montant est bloqué tout de suite et la demande est payée après vérification.</p>' },
    { q: 'Comment fonctionne le parrainage ?', a: '<p>Dans Compte › Parrainage, copie ton code (format NOVA…) et partage-le. Ton ami le saisit avant son premier dépôt ; tu reçois ensuite 0,5 % de chacun de ses dépôts, crédité automatiquement. Ton propre code et le parrainage croisé ne sont pas acceptés.</p>' },
    { q: 'On me dit « Session expirée »', a: '<p>Recharge la page ou reconnecte-toi : ta session se renouvelle régulièrement.</p>' }
  ] },
  { t: 'Erreurs à éviter', items: [
    { q: 'Je recharge un jeu : à quoi faire attention ?', a: '<p>Vérifie bien ton ID joueur avant de confirmer, et le serveur indiqué sur la page du service (par exemple Nord-Amérique pour Free Fire).</p>' }
  ] }
];

const CSS = `
.bottomnav{transition:transform .26s ease}
.bottomnav.nb-nav-hidden{transform:translate(-50%,150%)}
/* Pages de commande (plein écran) : la barre du bas reste visible par-dessus, et la page garde de la place en bas
   pour que le bouton « Acheter maintenant » ne passe jamais dessous. Les fenêtres PIN et FAQ restent au-dessus. */
body:has(> .nbo) .bottomnav{z-index:905}
body:has(> .nbo) .bottomnav.nb-nav-hidden{transform:translateX(-50%)}
body > .nbo.nbo{padding-bottom:calc(112px + env(safe-area-inset-bottom));overflow-y:auto}
.nbf-open{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin-top:22px;padding:15px 16px;border-radius:16px;border:1px solid #2b3a55;background:#11131b;color:#f8f8fb;font:inherit;font-size:15px;font-weight:700;text-align:left;cursor:pointer}
.nbf-modal{position:fixed;inset:0;z-index:950;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.66)}
.nbf-modal[hidden]{display:none}
.nbf-sheet{width:100%;max-width:560px;max-height:90vh;max-height:90dvh;overflow-y:auto;overscroll-behavior:contain;box-sizing:border-box;padding:18px 18px calc(24px + env(safe-area-inset-bottom,0px));border-radius:22px 22px 0 0;background:#10141e;border:1px solid #2b3a55;color:#f8f8fb}
.nbf-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.nbf-head h2{margin:2px 0 0;font-size:22px;line-height:1.2}
.nbf-eye{font-size:11px;font-weight:800;letter-spacing:.13em;color:#65a2ff}
.nbf-close{flex:none;width:38px;height:38px;border-radius:50%;border:1px solid #304363;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer}
.nbf-gt{margin:20px 0 6px;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#aeb4c2}
.nbf-item{border-bottom:1px solid #ffffff14}
.nbf-item summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0;font-size:15px;font-weight:650;cursor:pointer;list-style:none}
.nbf-item summary::-webkit-details-marker{display:none}
.nbf-item summary::after{content:"+";flex:none;font-size:22px;font-weight:400;color:#19c6e6}
.nbf-item[open] summary::after{content:"−"}
.nbf-a{padding:0 0 14px;font-size:14px;line-height:1.55;color:#d3d8e3}
.nbf-a p{margin:0 0 8px}
`;

let modal = null, lastFocus = null;

function buildFaq() {
  if (modal) return;
  modal = document.createElement('div');
  modal.className = 'nbf-modal';
  modal.hidden = true;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'nbfTitle');
  const list = GROUPS.map(g => `<h3 class="nbf-gt">${g.t}</h3>${g.items.map(i => `<details class="nbf-item"><summary>${i.q}</summary><div class="nbf-a">${i.a}</div></details>`).join('')}`).join('');
  modal.innerHTML = `<div class="nbf-sheet"><div class="nbf-head"><div><span class="nbf-eye">NOVA BOOST</span><h2 id="nbfTitle">Questions fréquentes</h2></div><button type="button" class="nbf-close" aria-label="Fermer">×</button></div>${list}</div>`;
  document.body.append(modal);
  modal.addEventListener('click', e => { if (e.target === modal) closeFaq(); });
  modal.querySelector('.nbf-close').addEventListener('click', closeFaq);
}

export function openFaq() {
  buildFaq();
  lastFocus = document.activeElement;
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
  modal.querySelector('.nbf-sheet').scrollTop = 0;
  modal.querySelector('.nbf-close').focus();
}

export function closeFaq() {
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  document.body.style.overflow = '';
  try { lastFocus?.focus(); } catch { /* sans effet */ }
}

// Boutons « Questions fréquentes » : n'importe quel élément avec data-faq ouvre la FAQ (accueil, compte…).
document.addEventListener('click', e => { if (e.target.closest?.('[data-faq]')) openFaq(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeFaq(); });
// Toucher la barre du bas pendant une commande ferme d'abord la page de commande (comme « Retour aux services »).
document.addEventListener('click', e => {
  if (!e.target.closest?.('.bottomnav .navitem')) return;
  document.querySelectorAll('body > .nbo #nboBack').forEach(b => b.click());
}, true);

// Barre du bas : se cache quand on descend, revient quand on remonte,
// et revient aussi toute seule dès que le défilement s'arrête (NAV_BACK_MS après le dernier mouvement).
const NAV_BACK_MS = 700;
function watchNav() {
  const nav = document.querySelector('.bottomnav');
  if (!nav) return;
  let lastY = window.scrollY, ticking = false, idle = null;
  window.addEventListener('scroll', () => {
    clearTimeout(idle);
    idle = setTimeout(() => nav.classList.remove('nb-nav-hidden'), NAV_BACK_MS);
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = window.scrollY, dy = y - lastY;
      const nearBottom = window.innerHeight + y >= document.documentElement.scrollHeight - 24;
      if (y < 80 || dy < -6 || nearBottom) nav.classList.remove('nb-nav-hidden');
      else if (dy > 8) nav.classList.add('nb-nav-hidden');
      if (Math.abs(dy) > 6) lastY = y;
      ticking = false;
    });
  }, { passive: true });
}

// Installation en appli : manifeste + service worker minimal (aucun cache, donc jamais de version périmée).
function setupPwa() {
  if (!document.querySelector('link[rel="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/manifest.webmanifest';
    document.head.append(link);
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Service worker non enregistré :', error)));
  }
}

const style = document.createElement('style');
style.textContent = CSS;
document.head.append(style);
watchNav();
setupPwa();
