// Décoration de Noël : neige (points et étoiles), guirlande lumineuse sous la barre du haut (lumières à tour de rôle,
// boules et givre), sapins en arrière-plan, bannière « Joyeuses fêtes », accents rouge et vert,
// bonnet de Père Noël sur le logo du haut et sur les avatars. Tout est en CSS/SVG (aucune image), léger pour les petits téléphones.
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
.nb-logo{position:relative;display:inline-block;line-height:0}
.nb-logo-hat{position:absolute;left:-9%;top:-14%;width:49%;height:auto;transform:rotate(-22deg);pointer-events:none;filter:drop-shadow(0 1px 1px #0008)}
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

// Sapins en arrière-plan : posés sur les côtés, toujours DERRIÈRE les textes, les cartes et les boutons.
// Dessin de 100 × 160 : quatre étages aux bords arrondis, un peu de givre, un tronc. Les lumières sont à part
// (même cadre, donc mêmes positions) pour pouvoir scintiller.
const TIERS = [
  'M50 8L72 46Q61 42 55 47Q50 42 45 47Q39 42 28 46Z',
  'M50 30L80 78Q68 73 60 79Q50 73 40 79Q32 73 20 78Z',
  'M50 56L88 110Q74 104 65 111Q50 104 35 111Q26 104 12 110Z',
  'M50 84L96 144Q81 137 70 144Q50 136 30 144Q19 137 4 144Z'
];
const FROST = 'M28 46Q39 42 45 47M55 47Q61 42 72 46M20 78Q32 73 40 79M60 79Q68 73 80 78M12 110Q26 104 35 111M65 111Q74 104 88 110M4 144Q19 137 30 144M70 144Q81 137 96 144';
const tree = (fill, alpha, frost) => svgUrl(100, 160,
  `<g fill="${fill}" opacity="${alpha}"><rect x="45" y="138" width="10" height="20" rx="2"/>${TIERS.map(d => `<path d="${d}"/>`).join('')}</g>`
  + `<path d="${FROST}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity="${frost}"/>`);
const lights = alpha => svgUrl(100, 160, [[50, 24, '#f3c64a'], [40, 40, '#e0485a'], [60, 66, '#f3c64a'], [36, 70, '#e0485a'], [66, 96, '#e0485a'], [30, 100, '#f3c64a'], [50, 92, '#f3c64a'], [74, 130, '#f3c64a'], [24, 132, '#e0485a'], [52, 124, '#e0485a']]
  .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="4.500" fill="${c}" opacity="${alpha * 0.35}"/><circle cx="${x}" cy="${y}" r="2" fill="${c}" opacity="${alpha}"/>`).join(''));

const DARK = { tree: tree('#2f9c86', 0.26, 0.2), lights: lights(0.8) };
const LIGHT = { tree: tree('#1f6b4f', 0.11, 0.7), lights: lights(0.45) };

// Où placer les sapins : [position, largeur]. Ils débordent du bord pour laisser le milieu libre.
const PLACES = {
  '.nbe .nbe-hero': [DARK, [['right -46px top 8px', 130], ['left -52px bottom -6px', 120]]],
  '.nbe .nbe-univers': [LIGHT, [['left -48px top 4px', 124], ['right -56px top 52%', 140]]],
  '.nbe .nbe-steps': [LIGHT, [['right -40px top 40px', 132], ['left -62px bottom 0', 128]]],
  '.nbe .nbe-why-e': [LIGHT, [['right -50px top -8px', 118]]],
  '.nbe .nbe-catalog': [LIGHT, [['left -44px bottom -4px', 112], ['right -44px bottom -4px', 112]]],
  '.nbe .nbe-faq': [LIGHT, [['right -52px bottom -8px', 126]]],
  '.nbe .nbe-footer': [DARK, [['right -36px top 18px', 130]]],
  // Les autres pages (fond sombre) : deux sapins fixes de chaque côté, au-dessus du menu du bas.
  // Celui de gauche est posé à 124 px du bas : son tronc ne touche plus le bord du menu du bas (avant, à 84 px,
  // le bout du tronc dépassait juste au-dessus du menu et ressemblait à une trace bleue).
  '.nb-sapins': [DARK, [['left -58px bottom 124px', 142], ['right -50px bottom 190px', 118]]]
};

const TREES_CSS = Object.entries(PLACES).map(([selector, [theme, places]]) => {
  const layout = `background-repeat:no-repeat;background-position:${places.map(p => p[0]).join(',')};background-size:${places.map(p => `${p[1]}px ${p[1] * 1.6}px`).join(',')}`;
  const images = url => places.map(() => url).join(',');
  const host = selector === '.nb-sapins' ? '' : `${selector}{position:relative;isolation:isolate}`;
  return `${host}
${selector}::before,${selector}::after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;${layout}}
${selector}::before{background-image:${images(theme.tree)}}
${selector}::after{background-image:${images(theme.lights)};animation:nb-glow 3.2s ease-in-out infinite}`;
}).join('\n') + `
.nb-sapins{position:fixed;inset:0;z-index:-1;pointer-events:none}
@keyframes nb-glow{0%,100%{opacity:1}50%{opacity:.35}}
@media(prefers-reduced-motion:reduce){${Object.keys(PLACES).map(s => `${s}::after`).join(',')}{animation:none}}
`;

function trees() {
  const layer = document.createElement('div');
  layer.className = 'nb-sapins';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
}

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

// Bonnet posé sur le « C » du logo en haut à gauche. Le fichier du logo n'est pas modifié : après les fêtes,
// le bonnet disparaît avec le reste du décor. Tout est en pourcentage, pour suivre la taille du logo.
const FUR = '<g fill="url(#nbh-fur)"><circle cx="36" cy="70" r="9"/><circle cx="46" cy="69" r="9.5"/><circle cx="56" cy="70" r="9"/><circle cx="66" cy="68.5" r="9.5"/><circle cx="76" cy="70" r="9"/><circle cx="86" cy="69" r="9.5"/><circle cx="96" cy="70" r="9"/><circle cx="106" cy="70" r="8.5"/></g>';
const HOLLY = '<g transform="translate(84 67)"><g fill="#1f8a4c" stroke="#0f5c31" stroke-width=".8"><path d="M0 0Q3 -6 7 -4Q8 -9 13 -7Q15 -11 22 -8Q18 -5 19 -1Q14 -1 13 3Q8 1 6 4Q4 1 0 0Z" transform="rotate(-18)"/><path d="M0 0Q3 -6 7 -4Q8 -9 13 -7Q15 -11 22 -8Q18 -5 19 -1Q14 -1 13 3Q8 1 6 4Q4 1 0 0Z" transform="rotate(196)"/></g><g fill="#e0263c" stroke="#8f1020" stroke-width=".7"><circle cx="-1" cy="-2.5" r="3.8"/><circle cx="4.500" cy="1" r="3.8"/><circle cx="-2.500" cy="3.500" r="3.8"/></g><g fill="#fff" opacity=".8"><circle cx="-2.200" cy="-3.700" r="1"/><circle cx="3.300" cy="-.200" r="1"/><circle cx="-3.700" cy="2.300" r="1"/></g></g>';
const LOGO_HAT = '<svg class="nb-logo-hat" viewBox="0 0 120 84" aria-hidden="true"><defs><linearGradient id="nbh-red" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5560"/><stop offset=".5" stop-color="#d81f33"/><stop offset="1" stop-color="#8e0f1f"/></linearGradient><radialGradient id="nbh-fur" cx=".35" cy=".3" r=".8"><stop offset=".45" stop-color="#fff"/><stop offset="1" stop-color="#c9d3e3"/></radialGradient></defs>'
  + '<path d="M38 68C39 50 44 36 33 34C23 33 18 43 18 55L9 53C6 28 31 6 64 7C91 9 104 36 106 68Z" fill="url(#nbh-red)"/>'
  + '<path d="M33 34C45 30 58 33 68 44C58 40 47 40 42 45C42 39 39 35 33 34Z" fill="#8e0f1f" opacity=".65"/>'
  + '<path d="M25 27C35 15 50 11 64 13" fill="none" stroke="#ff8a90" stroke-width="3.500" stroke-linecap="round" opacity=".7"/>'
  + FUR + '<g fill="url(#nbh-fur)"><circle cx="15" cy="60" r="9"/><circle cx="10" cy="55" r="6"/><circle cx="20" cy="54" r="6"/><circle cx="8" cy="63" r="5.5"/><circle cx="14" cy="68" r="5.5"/><circle cx="22" cy="65" r="5.5"/><circle cx="23" cy="59" r="5"/></g>' + HOLLY + '</svg>';

function logoHat() {
  const logo = document.querySelector('.topbar .brand-logo');
  if (!logo) return;
  const box = document.createElement('span');
  box.className = 'nb-logo';
  logo.replaceWith(box);
  box.append(logo);
  box.insertAdjacentHTML('beforeend', LOGO_HAT);
}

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
  style.textContent = CSS + TREES_CSS;
  document.head.append(style);
  trees();
  garland();
  logoHat();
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
