// Images sur les boutons « Booyah Pass », « Abonnement Mois » et « Abonnement Semaine » (Free Fire).
// Les fichiers sont dans public/. Tant qu'un fichier manque, le bouton reste en texte seul.
const ICONS = {
  'Booyah Pass': '/1000352135.png',
  'Abonnement Mois': '/1000352136.png',
  'Abonnement Semaine': '/1000352137.png'
};
const missing = new Set();

function paint() {
  document.querySelectorAll('button').forEach(button => {
    if (button.querySelector('.nb-pass-icon')) return;
    const src = ICONS[button.textContent.trim()];
    if (!src || missing.has(src)) return;
    const img = document.createElement('img');
    img.className = 'nb-pass-icon';
    img.alt = '';
    img.style.cssText = 'width:26px;height:26px;object-fit:contain;vertical-align:middle;margin-right:6px';
    img.onerror = () => { missing.add(src); img.remove(); };
    img.src = src;
    button.prepend(img);
  });
}

if (typeof document !== 'undefined') {
  paint();
  new MutationObserver(paint).observe(document.body, { childList: true, subtree: true });
}
