// Décoration de Noël : neige (points et étoiles), guirlande lumineuse sous la barre du haut (lumières à tour de rôle,
// boules et givre), bannière « Joyeuses fêtes », accents rouge et vert,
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
.nb-flake.star{border-radius:0;background:center/contain no-repeat}
@keyframes nb-snow{from{transform:translate3d(0,-8vh,0) rotate(0deg)}to{transform:translate3d(var(--dx),108vh,0) rotate(var(--r))}}
.nb-garland{position:absolute;top:100%;left:0;right:0;height:22px;overflow:hidden;pointer-events:none}
.nb-garland i{position:absolute;inset:0;background:left top/192px 22px repeat-x}
.nb-garland .nb-lamps{animation:nb-twinkle 2.4s ease-in-out infinite}
@keyframes nb-twinkle{0%,100%{opacity:1}50%{opacity:.25}}
.nb-fete{position:fixed;top:104px;left:50%;transform:translateX(-50%);z-index:61;max-width:calc(100% - 24px);display:flex;align-items:center;gap:10px;padding:10px 12px 10px 14px;border-radius:14px;background:linear-gradient(100deg,#c62839,#168a4a);color:#fff;font:600 13px/1.35 Inter,system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px #0006;animation:nb-fete-in .4s ease both}
.nb-fete button{flex:none;border:0;background:#ffffff26;color:#fff;border-radius:50%;width:24px;height:24px;font-size:16px;line-height:1;cursor:pointer}
.nb-fete.out{animation:nb-fete-out .4s ease both}
@keyframes nb-fete-in{from{opacity:0;transform:translate(-50%,-12px)}to{opacity:1;transform:translate(-50%,0)}}
@keyframes nb-fete-out{from{opacity:1;transform:translate(-50%,0)}to{opacity:0;transform:translate(-50%,-12px)}}
.wide-btn.primary,.nbo-pay,.nbe-main{background:linear-gradient(100deg,#c62839,#168a4a)!important;color:#fff!important}
.bottomnav{border-color:#c6283955!important;box-shadow:0 10px 30px #0009,0 0 18px #168a4a33!important}
.nb-hat{position:absolute;left:22%;top:-4%;width:50%;height:auto;transform:rotate(-8deg);pointer-events:none}
@media(prefers-reduced-motion:reduce){.nb-garland .nb-lamps{animation:none}.nb-fete{animation:none}}
`;

// Guirlande : des motifs de 192 px répétés en largeur, jamais agrandis. 22 px de haut au maximum, pour tenir dans
// la marge sous la barre du haut sans cacher le logo, la cloche ni les titres.
const svgUrl = (w, h, body) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}")`;

const bauble = (x, color, band) => `<path d="M${x} 6V11" stroke="#d7dbe4" stroke-width="1"/><rect x="${x - 2}" y="10" width="4" height="3" rx="1" fill="#f3c64a"/><circle cx="${x}" cy="17" r="4.8" fill="${color}"/><path d="M${x - 4.3} 18.2Q${x} 20.4 ${x + 4.3} 18.2" fill="none" stroke="${band}" stroke-width="1.2"/><circle cx="${x - 1.7}" cy="15.2" r="1.2" fill="#fff" opacity=".75"/>`;

// Partie fixe : fil vert, boules et givre.
const DECOR = svgUrl(192, 22,
  '<path d="M0 5Q48 12 96 5T192 5" fill="none" stroke="#2f7d4f" stroke-width="1.6"/>'
  + bauble(48, '#d62839', '#ffd36b') + bauble(144, '#e8b53a', '#fff3c4')
  + '<path d="M0 0H192V2Q188 2 186 3L184.5 7L183 3Q176 1 168 3Q160 5 152 2.5L150 6L148 2.5Q138 1 128 3Q118 4 108 2L106.5 8L105 2Q96 1 88 3Q80 4 72 2L70 5.5L68 2Q58 1 48 3Q38 5 30 2L28.500 7L27 2Q18 1 10 3Q4 4 0 2Z" fill="#eef6ff" opacity=".85"/>');

// Trois groupes d'ampoules qui s'éteignent et se rallument à tour de rôle.
const BULBS = [[12, 8, '#ef4444'], [28, 9.5, '#facc15'], [68, 9.5, '#22c55e'], [84, 8, '#3b82f6'], [108, 8, '#facc15'], [124, 9.5, '#ef4444'], [164, 9.5, '#3b82f6'], [180, 8, '#22c55e']];
const LAMPS = [0, 1, 2].map(group => svgUrl(192, 22, BULBS.map(([x, y, c], i) => i % 3 === group
  ? `<ellipse cx="${x}" cy="${y + 5}" rx="6" ry="7" fill="${c}" opacity=".25"/><rect x="${x - 1.5}" y="${y - 1}" width="3" height="3" fill="#9aa3ad"/><ellipse cx="${x}" cy="${y + 5.5}" rx="3.2" ry="4.5" fill="${c}"/>`
  : '').join('')));

// Flocon à six branches.
const STAR = svgUrl(12, 12, '<path d="M6 .8V11.2M1.500 3.4L10.500 8.6M10.500 3.4L1.500 8.6" stroke="#fff" stroke-width="1.100" stroke-linecap="round"/>');

function garland() {
  const g = document.createElement('div');
  g.className = 'nb-garland';
  g.setAttribute('aria-hidden', 'true');
  const layer = (image, lamp) => {
    const i = document.createElement('i');
    i.style.backgroundImage = image;
    if (lamp !== undefined) { i.className = 'nb-lamps'; i.style.animationDelay = `-${(lamp * 0.8).toFixed(1)}s`; }
    g.append(i);
  };
  layer(DECOR);
  LAMPS.forEach(layer);
  // Accrochée sous la barre du haut : elle la suit au défilement.
  (document.querySelector('.topbar') || document.body).append(g);
}

const HAT = '<svg class="nb-hat" viewBox="0 0 64 48" aria-hidden="true"><path d="M6 40Q10 8 36 6Q46 5 50 14Q58 30 58 40Z" fill="#d62839"/><rect x="2" y="36" width="60" height="11" rx="5.5" fill="#fff"/><circle cx="52" cy="8" r="6" fill="#fff"/></svg>';

function snow(reduce) {
  if (reduce) return;
  const layer = document.createElement('div');
  layer.className = 'nb-noel-snow';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 22; i++) {
    const f = document.createElement('i');
    f.className = 'nb-flake';
    const star = i % 3 === 0;
    const size = star ? 9 + Math.random() * 5 : 3 + Math.random() * 4;
    f.style.cssText = `--x:${(Math.random() * 100).toFixed(1)}%;--s:${size.toFixed(1)}px;--o:${(0.35 + Math.random() * 0.5).toFixed(2)};--d:${(9 + Math.random() * 9).toFixed(1)}s;--l:-${(Math.random() * 14).toFixed(1)}s;--dx:${(Math.random() * 60 - 30).toFixed(0)}px;--r:${star ? (Math.random() * 360 - 180).toFixed(0) : 0}deg`;
    if (star) { f.classList.add('star'); f.style.backgroundImage = STAR; }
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
  garland();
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
