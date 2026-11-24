// Le code PIN a été retiré du site (demande du propriétaire, novembre 2026) : plus d'écran de déverrouillage
// à l'ouverture, plus de création, de saisie, de changement ni de réinitialisation du PIN.
// Ce module reste importé par main.js. Il n'active plus pin-gate.js et cache les lignes « Code PIN du portefeuille »
// et « PIN oublié ? » de l'onglet Compte. Les deux boutons restent dans la page, invisibles, parce que l'espace
// admin (src/admin.js) place son bouton juste avant « Code PIN du portefeuille ».

if (typeof document !== 'undefined' && !document.getElementById('nb-no-pin-style')) {
  const style = document.createElement('style');
  style.id = 'nb-no-pin-style';
  style.textContent = '#changePinBtn,#forgotPinBtn{display:none!important}';
  document.head.append(style);
}

export async function forgotPin() {}
