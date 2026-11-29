// Décoration de Noël : neige douce, guirlande lumineuse, bannière « Joyeuses fêtes », accents rouge et vert,
// bonnet de Père Noël sur les avatars. Tout est en CSS/SVG (aucune image), léger pour les petits téléphones.
// S'allume seule du 20 novembre au 6 janvier, chaque année, puis disparaît sans rien toucher.
// Pour tester hors saison : ajouter ?noel=1 à l'adresse du site (?noel=0 pour forcer l'arrêt).

function inSeason() {
  const flag = new URLSearchParams(location.search).get('noel');
  if (flag === '0') return false;
  if (flag === '1') return true;
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  return (m === 10 && day >= 20) || m === 11 || (m === 0 && day <= 6);
}

const CSS = `
.nb-noel-snow{position:fixed;inset:0;z-index:30;pointer-events:none;overflow:hidden}
.nb-flake{position:absolute;top:0;left:var(--x);width:var(--s);height:var(--s);border-radius:50%;background:#fff;opacity:var(--o);will-change:transform;animation:nb-snow var(--d) linear var(--l) infinite}
@keyframes nb-snow{from{transform:translate3d(0,-8vh,0)}to{transform:translate3d(var(--dx),108vh,0)}}
.nb-garland{position:fixed;top:0;left:0;right:0;height:22px;z-index:60;pointer-events:none;animation:nb-twinkle 1.8s ease-in-out infinite alternate}
.nb-garland svg{display:block;width:100%;height:22px}
@keyframes nb-twinkle{from{opacity:.72}to{opacity:1}}
.nb-fete{position:fixed;top:30px;left:50%;transform:translateX(-50%);z-index:61;max-width:calc(100% - 24px);display:flex;align-items:center;gap:10px;padding:10px 12px 10px 14px;border-radius:14px;background:linear-gradient(100deg,#c62839,#168a4a);color:#fff;font:600 13px/1.35 Inter,system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px #0006;animation:nb-fete-in .4s ease both}
.nb-fete button{flex:none;border:0;background:#ffffff26;color:#fff;border-radius:50%;width:24px;height:24px;font-size:16px;line-height:1;cursor:pointer}
.nb-fete.out{animation:nb-fete-out .4s ease both}
@keyframes nb-fete-in{from{opacity:0;transform:translate(-50%,-12px)}to{opacity:1;transform:translate(-50%,0)}}
@keyframes nb-fete-out{from{opacity:1;transform:translate(-50%,0)}to{opacity:0;transform:translate(-50%,-12px)}}
.wide-btn.primary,.nbo-pay,.nbe-main{background:linear-gradient(100deg,#c62839,#168a4a)!important;color:#fff!important}
.bottomnav{border-color:#c6283955!important;box-shadow:0 10px 30px #0009,0 0 18px #168a4a33!important}
.nb-hat{position:absolute;left:22%;top:-4%;width:50%;height:auto;transform:rotate(-8deg);pointer-events:none}
@media(prefers-reduced-motion:reduce){.nb-garland{animation:none}.nb-fete{animation:none}}
`;

// Pas de viewBox : le motif est dessiné en pixels (une ampoule tous les 24 px), il ne doit pas être agrandi.
const GARLAND = '<svg width="100%" height="22" aria-hidden="true"><defs><pattern id="nbg" width="96" height="22" patternUnits="userSpaceOnUse"><path d="M0 3Q12 13 24 3T48 3T72 3T96 3" fill="none" stroke="#3d5a3d" stroke-width="1.6"/><circle cx="12" cy="11" r="4" fill="#ef4444"/><circle cx="36" cy="11" r="4" fill="#facc15"/><circle cx="60" cy="11" r="4" fill="#22c55e"/><circle cx="84" cy="11" r="4" fill="#3b82f6"/></pattern></defs><rect width="100%" height="22" fill="url(#nbg)"/></svg>';

const HAT = '<svg class="nb-hat" viewBox="0 0 64 48" aria-hidden="true"><path d="M6 40Q10 8 36 6Q46 5 50 14Q58 30 58 40Z" fill="#d62839"/><rect x="2" y="36" width="60" height="11" rx="5.5" fill="#fff"/><circle cx="52" cy="8" r="6" fill="#fff"/></svg>';

function snow(reduce) {
  if (reduce) return;
  const layer = document.createElement('div');
  layer.className = 'nb-noel-snow';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 22; i++) {
    const f = document.createElement('i');
    f.className = 'nb-flake';
    const size = 3 + Math.random() * 4;
    f.style.cssText = `--x:${(Math.random() * 100).toFixed(1)}%;--s:${size.toFixed(1)}px;--o:${(0.35 + Math.random() * 0.5).toFixed(2)};--d:${(9 + Math.random() * 9).toFixed(1)}s;--l:-${(Math.random() * 14).toFixed(1)}s;--dx:${(Math.random() * 60 - 30).toFixed(0)}px`;
    layer.append(f);
  }
  document.body.append(layer);
}

function banner() {
  try { if (sessionStorage.getItem('nb_fete_seen')) return; sessionStorage.setItem('nb_fete_seen', '1'); } catch { /* sans effet */ }
  const b = document.createElement('div');
  b.className = 'nb-fete';
  b.setAttribute('role', 'status');
  b.innerHTML = '<span>🎄 Joyeuses fêtes ! Bonne fin d’année à tous nos clients.</span><button type="button" aria-label="Fermer">×</button>';
  const close = () => { b.classList.add('out'); setTimeout(() => b.remove(), 450); };
  b.querySelector('button').onclick = close;
  document.body.append(b);
  setTimeout(close, 8000);
}

function hats() {
  document.querySelectorAll('.account-avatar[data-nbav]:not([data-nbhat])').forEach(el => {
    el.dataset.nbhat = '1';
    el.style.position = 'relative';
    el.insertAdjacentHTML('beforeend', HAT);
  });
}

function start() {
  if (!inSeason() || document.getElementById('nb-noel-style')) return;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const style = document.createElement('style');
  style.id = 'nb-noel-style';
  style.textContent = CSS;
  document.head.append(style);
  const g = document.createElement('div');
  g.className = 'nb-garland';
  g.setAttribute('aria-hidden', 'true');
  g.innerHTML = GARLAND;
  document.body.append(g);
  snow(reduce);
  // La bannière attend la fin de l'écran de démarrage (ou 5 s au maximum).
  let shown = false;
  const show = () => { if (!shown) { shown = true; banner(); } };
  window.addEventListener('cashboost:splash-complete', show, { once: true });
  setTimeout(show, 5000);
  // Les avatars sont redessinés à chaque ouverture de « Mon compte » : on remet le bonnet à chaque fois.
  new MutationObserver(hats).observe(document.documentElement, { childList: true, subtree: true });
  hats();
}

if (typeof document !== 'undefined') {
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
}
