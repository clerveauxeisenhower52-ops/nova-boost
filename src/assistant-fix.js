import './password-change.js';
import './forgot-password.js';
import './install.js';
import './legal-links.js';

// Bouton d'assistant Nova : plus petit, toujours visible (il ne glisse plus hors de l'écran pendant le défilement)
// et sans halo bleu autour. Ces règles passent après celles de assistant.js (sélecteurs plus précis).
// Hauteur fixe, la même dans Chrome et dans le navigateur de Facebook ; la fenêtre d'aide s'ouvre au-dessus
// (sauf clavier ouvert, où assistant.js la place lui-même).
// Bulles de réponse : sur certains téléphones (texte agrandi dans les réglages d'Android), le texte dépassait de
// sa bulle et passait sous les boutons, en couleur rose. Les bulles prennent maintenant toute la hauteur de leur
// texte, le navigateur n'agrandit plus le texte après coup, et le texte des réponses reste blanc.
if (typeof document !== 'undefined' && !document.getElementById('nba-fix-style')) {
  const st = document.createElement('style');
  st.id = 'nba-fix-style';
  st.textContent = `
#nba{bottom:140px!important}
#nba #nba-panel:not(.kb){bottom:192px!important;height:min(560px,calc(100dvh - 240px))!important}
#nba #nba-launch{width:42px;height:42px;border:1px solid #2b3a55;box-shadow:none;-webkit-tap-highlight-color:transparent}
#nba #nba-launch svg{width:22px;height:22px}
#nba #nba-launch.away{transform:none!important;opacity:1!important;pointer-events:auto!important}
#nba,#nba *{-webkit-text-size-adjust:100%;text-size-adjust:100%}
#nba #nba-msgs>*{flex:0 0 auto;min-height:min-content}
#nba #nba-msgs .nba-msg{height:auto!important;max-height:none!important;overflow:visible!important}
#nba #nba-msgs .nba-msg.bot{color:#e8ecf4!important}
#nba #nba-msgs .nba-msg.bot p,#nba #nba-msgs .nba-msg.bot ol,#nba #nba-msgs .nba-msg.bot li{color:inherit!important;position:static!important;float:none!important}
#nba #nba-msgs .nba-msg.bot strong{color:#fff!important}
`;
  document.head.append(st);
}

// Croix de fermeture : quand le clavier est ouvert, toucher la croix retirait d'abord le focus du champ,
// le panneau redescendait et le doigt n'était plus sur la croix, donc le clic n'arrivait jamais.
// On empêche ce changement de focus (comme pour « Envoyer » et « Kreyòl ») pour que la croix ferme bien le panneau.
if (typeof document !== 'undefined' && !window.__nbaCloseFix) {
  window.__nbaCloseFix = true;
  ['pointerdown', 'mousedown'].forEach(ev => document.addEventListener(ev, e => {
    if (e.target && e.target.closest && e.target.closest('#nba-close')) e.preventDefault();
  }, true));
}

// Bouton « Support » de la barre du bas : ouvre directement WhatsApp, sans passer par la page Support.
// Écoute en phase de capture sur window, pour passer avant le changement d'onglet de main.js.
// L'application est appelée par whatsapp:// (aucun nouvel onglet, donc pas d'écran noir). Si elle ne s'ouvre pas
// (WhatsApp absent, ordinateur), on passe par wa.me au bout d'une seconde et demie.
if (typeof window !== 'undefined' && !window.__nbSupportWa) {
  window.__nbSupportWa = true;
  const PHONE = '50942931424';
  const TEXT = encodeURIComponent('Bonjour Cash Boost, j’ai besoin d’aide.');
  window.addEventListener('click', e => {
    if (!e.target?.closest?.('.navitem[data-tab="support"]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const fallback = setTimeout(() => {
      if (!document.hidden) window.location.href = `https://wa.me/${PHONE}?text=${TEXT}`;
    }, 1500);
    const cancel = () => clearTimeout(fallback);
    window.addEventListener('blur', cancel, { once: true });
    window.addEventListener('pagehide', cancel, { once: true });
    document.addEventListener('visibilitychange', cancel, { once: true });
    window.location.href = `whatsapp://send?phone=${PHONE}&text=${TEXT}`;
  }, true);
}
