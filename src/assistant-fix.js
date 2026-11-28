import './password-change.js';
import './forgot-password.js';

// Bouton d'assistant Nova : plus petit, toujours visible (il ne glisse plus hors de l'écran pendant le défilement)
// et sans halo bleu autour. Ces règles passent après celles de assistant.js (sélecteurs plus précis).
// Hauteur fixe, la même dans Chrome et dans le navigateur de Facebook ; la fenêtre d'aide s'ouvre au-dessus
// (sauf clavier ouvert, où assistant.js la place lui-même).
if (typeof document !== 'undefined' && !document.getElementById('nba-fix-style')) {
  const st = document.createElement('style');
  st.id = 'nba-fix-style';
  st.textContent = `
#nba{bottom:140px!important}
#nba #nba-panel:not(.kb){bottom:192px!important;height:min(560px,calc(100dvh - 240px))!important}
#nba #nba-launch{width:42px;height:42px;border:1px solid #2b3a55;box-shadow:none;-webkit-tap-highlight-color:transparent}
#nba #nba-launch svg{width:22px;height:22px}
#nba #nba-launch.away{transform:none!important;opacity:1!important;pointer-events:auto!important}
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
