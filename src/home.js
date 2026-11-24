import './home.css';
import './extras.js';
import './admin.js';
import './card-photos.js';

const CAT = { finance: 'Finance et crypto', games: 'Jeux', gift: 'Cartes cadeaux' };
const SLIDES = [
  ['plasma_one', 'Découvrir Plasma One'],
  ['binance_usdt', 'Voir Binance'],
  ['free_fire', 'Recharger Free Fire'],
  ['pubg_mobile', 'Recharger PUBG'],
  ['pocket_option', 'Voir Pocket Option'],
  ['blood_strike', 'Voir Blood Strike']
];
const svg = d => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  catalog: svg('<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>'),
  shield: svg('<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>'),
  bolt: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'),
  wallet: svg('<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9h18M16 14h2"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>')
};

// Services en grille de cartes (2 colonnes) : toute la carte s'ouvre au toucher, sans bouton « Commander ».
// Le nom est écrit en bas de la carte ; une pastille en haut indique « Auto » ou « Bientôt ».
const CARD_CSS = `
.nbh-list.nbh-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.nbh-list.nbh-list>.empty{grid-column:1/-1}
.nbh-card.service-art{position:relative;display:block;width:100%;height:auto;aspect-ratio:3/4;margin:0;padding:0;border:1px solid #2b3a55;border-radius:20px;overflow:hidden;cursor:pointer;text-align:left;font:inherit;color:#fff;transition:transform .12s ease}
.nbh-card.service-art.gift{background:linear-gradient(145deg,#42265d,#171325)}
.nbh-card.service-art:active{transform:scale(.97)}
.nbh-card.service-art .art-symbol{position:absolute;inset:0 0 18% 0;display:grid;place-items:center;font-size:clamp(40px,14vw,68px);text-align:center;line-height:1}
.nbh-card-name{position:absolute;left:0;right:0;bottom:0;display:grid;gap:2px;padding:34px 12px 12px;background:linear-gradient(to bottom,transparent,rgba(0,0,0,.82));font-size:15px;font-weight:800;line-height:1.2;color:#fff}
.nbh-card-name small{font-size:12px;font-weight:600;color:#d5dae4}
.nbh-card-badge{position:absolute;top:10px;left:10px;padding:4px 10px;border-radius:999px;background:#2ee6a0;color:#04281b;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
.nbh-card-badge.off{background:#2c303b;color:#d0d4dd}
.nbh-card.service-art:disabled{cursor:not-allowed}
.nbh-card.service-art:disabled .art-symbol{opacity:.4}
@media(min-width:700px){.nbh-list.nbh-list{grid-template-columns:repeat(3,minmax(0,1fr))}}
`;
if (typeof document !== 'undefined' && !document.getElementById('nbh-card-style')) {
  const st = document.createElement('style');
  st.id = 'nbh-card-style';
  st.textContent = CARD_CSS;
  document.head.append(st);
}

// Une carte de service (utilisée dans l’onglet Services).
export function serviceRow(s, esc) {
  const canOrder = s.isActive && s.canOrder === true;
  const badge = !canOrder ? '<span class="nbh-card-badge off">Bientôt</span>' : s.auto ? '<span class="nbh-card-badge">Auto</span>' : '';
  return `<button type="button" class="nbh-card service-art ${esc(s.style)}" data-service="${esc(s.code)}" aria-label="${esc(s.name)}" ${canOrder ? '' : 'disabled'}>${badge}<span class="art-symbol" aria-hidden="true">${esc(s.symbol)}</span><span class="nbh-card-name">${esc(s.name)}${s.subtitle ? `<small>${esc(s.subtitle)}</small>` : ''}</span></button>`;
}

export function homePage({ services, esc }) {
  const slides = SLIDES.map(([code, cta]) => {
    const s = services.find(x => x.code === code);
    return s ? `<article class="nbh-slide ${esc(s.style)}"><span class="nbh-sym" aria-hidden="true">${esc(s.symbol)}</span><h3>${esc(s.name)}</h3><button type="button" class="nbh-cta" data-go="services">${esc(cta)} <span aria-hidden="true">↗</span></button></article>` : '';
  }).join('');
  const featured = services.slice(0, 4).map(s => serviceRow(s, esc)).join('');
  const brandNames = services.map(s => s.name.replace(/ Card USD$/, '').replace(/ Gift Card$/, '')).filter((v,i,a)=>a.indexOf(v)===i);
  const categoryTiles = [
    ['games','🎮','Jeux & gaming','Recharges et contenus pour tes jeux'],
    ['gift','🎁','Cartes cadeaux','Des cartes pour tes plateformes préférées'],
    ['finance','◈','Finance & crypto','Découvre les services financiers disponibles']
  ].map(([key,icon,title,desc])=>`<button class="nbh-category" type="button" data-go="services"><span>${icon}</span><b>${title}</b><small>${desc}</small><i>Explorer →</i></button>`).join('');
  return `<div class="page-shell">


<section class="nbh-hero nbh-hero-showcase">
  <div class="nbh-hero-art" aria-hidden="true"><span class="nbh-orbit nbh-orbit-one"></span><span class="nbh-orbit nbh-orbit-two"></span><span class="nbh-orbit nbh-orbit-three"></span><span class="nbh-hero-monogram">N</span><span class="nbh-hero-spark">✦</span></div>
  <div class="nbh-hero-content">
    <div class="nbh-hero-kicker"><span class="nbh-live-dot"></span> BIENVENUE DANS NOVA BOOST</div>
    <h1 class="nbh-title"><span>Tout ton univers</span><span class="g">numérique, au même endroit.</span></h1>
    <p class="nbh-sub">Découvre tes services, retrouve tes recharges et cartes cadeaux, puis garde un œil sur tes opérations depuis ton espace Nova Boost.</p>
    <div class="nbh-hero-actions"><button type="button" class="nbh-main" data-go="services">Explorer Nova Boost <span aria-hidden="true">→</span></button><button type="button" class="nbh-secondary" data-go="wallet">Voir mon portefeuille</button></div>
  </div>
  <div class="nbh-hero-index">
    <div><span>01</span><b>Services</b><small>Un catalogue organisé</small></div>
    <div><span>02</span><b>Portefeuille</b><small>Ton espace de paiement</small></div>
    <div><span>03</span><b>Commandes</b><small>Un suivi centralisé</small></div>
  </div>
</section>

<section class="nbh-univers">
  <div class="nbh-section-head"><div><div class="eyebrow">Explore Nova Boost</div><h2>Un univers, plusieurs possibilités.</h2><p>Accède directement à la catégorie qui t’intéresse.</p></div><span class="nbh-section-mark">NB / 01</span></div>
  <div class="nbh-category-grid">${categoryTiles}</div>
</section>





<section class="nbh-journey">
  <div class="eyebrow">Comment ça marche</div><h2>Tu avances à ton rythme.</h2>
  <p class="nbh-lead">Un parcours en trois étapes pour retrouver et suivre tes opérations.</p>
  <div class="nbh-steps">
    <div class="nbh-step"><div class="nbh-step-top"><span class="nbh-num">01</span><span class="nbh-ic">${ICONS.catalog}</span></div><small>Découverte</small><h3>Choisis ton service</h3><p>Parcours le catalogue et sélectionne le service qui correspond à ton besoin.</p><span class="nbh-tag">Un catalogue centralisé</span></div>
    <div class="nbh-step"><div class="nbh-step-top"><span class="nbh-num">02</span><span class="nbh-ic">${ICONS.shield}</span></div><small>Confirmation</small><h3>Vérifie ta commande</h3><p>Relis les informations demandées et confirme uniquement lorsque tout est correct.</p><span class="nbh-tag">Validation sécurisée</span></div>
    <div class="nbh-step"><div class="nbh-step-top"><span class="nbh-num">03</span><span class="nbh-ic">${ICONS.bolt}</span></div><small>Suivi</small><h3>Retrouve son statut</h3><p>Consulte l’onglet Commandes pour suivre l’état de tes opérations.</p><span class="nbh-tag">Historique accessible</span></div>
  </div>
</section>

<section class="nbh-why">
  <div class="eyebrow">L’expérience Nova Boost</div><h2>Conçu pour simplifier tes opérations.</h2>
  <p class="nbh-why-lead">Un espace organisé pour gérer tes services numériques sans multiplier les applications.</p>
  <div class="nbh-benefits">
    <article><span>01</span><div><b>Tout au même endroit</b><p>Services, portefeuille et commandes sont accessibles depuis la même interface.</p></div></article>
    <article><span>02</span><div><b>Un suivi centralisé</b><p>Retrouve l’historique et les statuts de tes commandes dans ton compte.</p></div></article>
    <article><span>03</span><div><b>Des contrôles de compte</b><p>Les fonctions sensibles sont soumises aux vérifications prévues par la plateforme.</p></div></article>
    <article><span>04</span><div><b>Une interface mobile</b><p>Les principales rubriques restent accessibles depuis la navigation en bas de l’écran.</p></div></article>
  </div>
</section>

<section class="nbh-brands">
  <div class="eyebrow">Dans le catalogue</div><h2>Des services et univers familiers.</h2>
  <p>Voici quelques noms présents parmi les services configurés dans Nova Boost.</p>
  <div class="nbh-brand-cloud">${brandNames.map(n=>`<span>${esc(n)}</span>`).join('')}</div>
  <button type="button" class="nbh-text-link" data-go="services">Parcourir le catalogue ↗</button>
</section>

<section class="nbh-faq">
  <div class="eyebrow">Besoin d’aide ?</div><h2>Questions fréquentes.</h2>
  <details><summary>Où retrouver mes commandes ?</summary><p>Ouvre l’onglet « Commandes » dans la navigation pour consulter ton historique et les statuts disponibles.</p></details>
  <details><summary>Où consulter mon solde ?</summary><p>Accède à « Portefeuille » pour retrouver ton solde, tes dépôts et les mouvements associés à ton compte.</p></details>
  <details><summary>Comment suivre une opération ?</summary><p>Consulte les détails et le statut dans ton espace Commandes ou Portefeuille selon le type d’opération.</p></details>
  <details><summary>Que faire si j’ai besoin d’assistance ?</summary><p>Utilise le bouton de support présent dans l’application pour accéder au canal d’assistance disponible.</p></details>
</section>

<footer class="nbh-footer">
  <div class="nbh-footer-brand"><span class="nbh-footer-mark">N</span><b>NOVA BOOST</b></div>
  <p>Tes services numériques réunis dans un espace simple et organisé.</p>
  <div class="nbh-footer-links"><button type="button" data-go="services">Services</button><button type="button" data-go="wallet">Portefeuille</button><button type="button" data-go="orders">Commandes</button><button type="button" data-go="account">Mon compte</button></div>
  <small>Nova Boost · Ton univers digital.</small>
</footer>
</div>`;
}
