// Bouton d'assistant Nova : plus petit, toujours visible (il ne glisse plus hors de l'écran pendant le défilement)
// et sans halo bleu autour. Ces règles passent après celles de assistant.js (sélecteurs plus précis).
if (typeof document !== 'undefined' && !document.getElementById('nba-fix-style')) {
  const st = document.createElement('style');
  st.id = 'nba-fix-style';
  st.textContent = `
#nba #nba-launch{width:42px;height:42px;border:1px solid #2b3a55;box-shadow:none;-webkit-tap-highlight-color:transparent}
#nba #nba-launch svg{width:22px;height:22px}
#nba #nba-launch.away{transform:none!important;opacity:1!important;pointer-events:auto!important}
`;
  document.head.append(st);
}
