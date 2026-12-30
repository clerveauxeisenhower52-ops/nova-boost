// Liens vers la politique de confidentialité et les conditions d'utilisation (pages public/confidentialite.html
// et public/conditions.html). Google les demande pour valider l'écran « Continuer avec Google » :
// un lien en bas de la page d'accueil, et une phrase sous le bouton Google de la fenêtre de connexion.
// Sur une page de commande (body.nbo-open, voir openPage dans order.js), le pied de page est masqué : sinon il
// apparaîtrait en haut, au-dessus de « Retour aux services ».
// La bande verte « Authentification sécurisée par Neon Auth… » de la fenêtre de connexion est masquée (demande du propriétaire).
import './gift-view.js';
import './flex-city-style.js';

if (typeof document !== 'undefined' && !document.getElementById('nb-legal-style')) {
  const st = document.createElement('style');
  st.id = 'nb-legal-style';
  st.textContent = `
.nb-legal{width:min(100%,900px);margin:8px auto 0;padding:6px 22px 18px;text-align:center;font-size:12px;color:#8d96a8}
.nb-legal a{color:#aeb4c2;text-decoration:underline;text-underline-offset:2px}
body.nbo-open .nb-legal{display:none}
.auth-legal{margin:12px 0 0;text-align:center;color:#8d96a8;font-size:12px;line-height:1.5}
.auth-legal a{color:#aeb4c2;text-decoration:underline}
#modal #modalIntro{display:none!important}
`;
  document.head.append(st);

  const links = '<a href="/conditions">Conditions d’utilisation</a> · <a href="/confidentialite">Confidentialité</a>';
  const footer = document.createElement('footer');
  footer.className = 'nb-legal';
  footer.innerHTML = `© Cash Boost · ${links}`;
  const app = document.getElementById('app');
  if (app) app.after(footer);

  const sw = document.querySelector('#modal .auth-switch');
  if (sw) {
    const p = document.createElement('p');
    p.className = 'auth-legal';
    p.innerHTML = 'En continuant, tu acceptes les <a href="/conditions">Conditions d’utilisation</a> et la <a href="/confidentialite">Politique de confidentialité</a>.';
    sw.after(p);
  }
}
