import './home.css';
import './home-e.css';
import './extras.js';
import './admin.js';
import './card-photos.js';
import './assistant-fix.js';

const svg = d => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
// 4e valeur = catégorie à ouvrir dans l'onglet Services (mêmes valeurs que les pastilles : games, gift, finance, all).
const UNIVERS = [
  ['Jeux &amp; gaming', 'Free Fire, PUBG Mobile, Blood Strike', svg('<rect x="2" y="7" width="20" height="11" rx="5.5"/><path d="M7 10.5v4M5 12.5h4M15.5 11.5h.01M18 13.5h.01"/>'), 'games'],
  ['Cartes cadeaux', 'Netflix, Apple, Nintendo eShop USA', svg('<path d="M4 11v9h16v-9M3 7h18v4H3zM12 7v13M12 7C9 7 7 6 7 4.5S10 3 12 7c2-4 5-4 5-2.5S15 7 12 7"/>'), 'gift'],
  ['Finance &amp; crypto', 'Plasma One, Pocket Option', svg('<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>'), 'finance']
];
const WHATSAPP = 'https://wa.me/50942931424';
const SEARCH_ICON = '<svg class="nbe-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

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
.nbe-eyebrow{margin:0 0 14px;font-size:15px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#f3f4f7}
.nbe-search{position:relative;display:block;margin:26px 0 0}
.nbe-search-input{display:block;width:100%;height:58px;margin:0;padding:0 18px 0 52px;border:0;border-radius:18px;background:#f3f3f4;color:#111827;font:inherit;font-size:16px;-webkit-appearance:none;appearance:none;outline:none;box-sizing:border-box}
.nbe-search-input::placeholder{color:#8e96a8}
.nbe-search-input:focus{box-shadow:0 0 0 2px #3986f6}
.nbe-search-input::-webkit-search-cancel-button,.nbe-search-input::-webkit-search-decoration{-webkit-appearance:none;display:none}
.nbe-search-icon{position:absolute;left:19px;top:50%;width:20px;height:20px;transform:translateY(-50%);color:#8e96a8;pointer-events:none}
`;
if (typeof document !== 'undefined' && !document.getElementById('nbh-card-style')) {
  const st = document.createElement('style');
  st.id = 'nbh-card-style';
  st.textContent = CARD_CSS;
  document.head.append(st);
}

// Boutons de l'accueil avec data-cat : après l'ouverture de l'onglet Services (data-go), on active la pastille
// de la catégorie voulue. La catégorie est lue en phase de capture, avant que la page ne soit redessinée.
if (typeof document !== 'undefined' && !window.__nbhCatNav) {
  window.__nbhCatNav = true;
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest ? e.target.closest('[data-cat]') : null;
    if (!el) return;
    const cat = el.getAttribute('data-cat');
    setTimeout(() => {
      const chip = document.querySelector(`.chip[data-category="${cat}"]`);
      if (chip) chip.click();
    }, 0);
  }, true);
}

// Recherche de l'accueil : à la validation (touche Rechercher du clavier), ouvre l'onglet Services sur « Tout »
// avec le texte tapé déjà dans la barre de recherche des services.
if (typeof document !== 'undefined' && !window.__nbeSearchNav) {
  window.__nbeSearchNav = true;
  document.addEventListener('submit', e => {
    const form = e.target;
    if (!form || !form.classList || !form.classList.contains('nbe-search')) return;
    e.preventDefault();
    const q = (form.querySelector('input')?.value || '').trim();
    document.querySelector('.navitem[data-tab="services"]')?.click();
    document.querySelector('.chip[data-category="all"]')?.click();
    const field = document.getElementById('serviceSearch');
    if (field) {
      field.value = q;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  }, true);
}

// Une carte de service (utilisée dans l’onglet Services).
export function serviceRow(s, esc) {
  const canOrder = s.isActive && s.canOrder === true;
  const badge = !canOrder ? '<span class="nbh-card-badge off">Bientôt</span>' : s.auto ? '<span class="nbh-card-badge">Auto</span>' : '';
  return `<button type="button" class="nbh-card service-art ${esc(s.style)}" data-service="${esc(s.code)}" aria-label="${esc(s.name)}" ${canOrder ? '' : 'disabled'}>${badge}<span class="art-symbol" aria-hidden="true">${esc(s.symbol)}</span><span class="nbh-card-name">${esc(s.name)}${s.subtitle ? `<small>${esc(s.subtitle)}</small>` : ''}</span></button>`;
}

export function homePage({ services, esc }) {
  // « Bientôt » suit le catalogue : affiché seulement une fois le catalogue chargé.
  const loaded = services.some(s => s.isActive);
  const catalog = services.map(s => {
    const name = s.name.replace(/ Card USD$/, '').replace(/ Gift Card$/, '');
    return `<span>${esc(name)}${loaded && !s.isActive ? ' · <b>Bientôt</b>' : ''}</span>`;
  }).join('');
  const univers = UNIVERS.map(([title, examples, icon, cat]) => `<button type="button" class="nbe-card" data-go="services" data-cat="${cat}"><span class="nbe-icon">${icon}</span><span class="nbe-card-text"><b>${title}</b><small>${examples}</small><i>Découvrir →</i></span></button>`).join('');
  return `<div class="nbe">

<section class="nbe-hero">
  <div class="nbe-eyebrow">Nova Boost</div>
  <h1>Tout ton monde <span>numérique</span> au même endroit.</h1>
  <form class="nbe-search" role="search" autocomplete="off">${SEARCH_ICON}<input class="nbe-search-input" id="homeSearch" name="nb-home-query" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Rechercher un service" placeholder="Rechercher un service…"></form>
</section>

<section class="nbe-univers">
  <h2>Trois univers, un seul compte</h2>
  <p>Choisis ce que tu cherches.</p>
  ${univers}
</section>

<section class="nbe-steps">
  <h2>Trois étapes, c’est tout</h2>
  <div class="nbe-step"><b>01</b><div><strong>Choisis ton service</strong>Parcours le catalogue.</div></div>
  <div class="nbe-step"><b>02</b><div><strong>Vérifie ta commande</strong>Relis les informations, puis confirme.</div></div>
  <div class="nbe-step"><b>03</b><div><strong>Suis son statut</strong>Tout est dans l’onglet Commandes.</div></div>
</section>

<section class="nbe-why-e">
  <h2>Pourquoi Nova Boost ?</h2>
  <div class="nbe-grid">
    <div><b>Tout au même endroit</b>Services, portefeuille et commandes.</div>
    <div><b>Suivi clair</b>Ton historique et tes statuts.</div>
    <div><b>Contrôles de compte</b>Des vérifications sur les fonctions sensibles.</div>
    <div><b>Pensé pour mobile</b>Le menu reste en bas de l’écran.</div>
  </div>
</section>

<section class="nbe-catalog">
  <h2>Dans le catalogue</h2>
  <div class="nbe-cloud">${catalog}</div>
  <button type="button" class="nbe-link" data-go="services" data-cat="all">Parcourir le catalogue →</button>
</section>

<section class="nbe-faq">
  <h2>Questions fréquentes</h2>
  <details><summary>Où retrouver mes commandes ?</summary><p>Ouvre l’onglet « Commandes » dans la navigation pour consulter ton historique et les statuts disponibles.</p></details>
  <details><summary>Où consulter mon solde ?</summary><p>Accède à « Portefeuille » pour retrouver ton solde, tes dépôts et les mouvements associés à ton compte.</p></details>
  <details><summary>Comment suivre une opération ?</summary><p>Consulte les détails et le statut dans ton espace Commandes ou Portefeuille selon le type d’opération.</p></details>
  <details><summary>Que faire si j’ai besoin d’assistance ?</summary><p>Utilise le bouton de support présent dans l’application pour accéder au canal d’assistance disponible.</p></details>
</section>

<footer class="nbe-footer">
  <div class="nbe-footer-brand"><b>NOVA BOOST</b><span>Tes services numériques réunis dans un espace simple et organisé.</span><a href="${WHATSAPP}" target="_blank" rel="noopener">WhatsApp : +509 4293 1424</a></div>
  <div class="nbe-cols">
    <div><b>Services</b><button type="button" data-go="services" data-cat="games">Jeux &amp; gaming</button><button type="button" data-go="services" data-cat="gift">Cartes cadeaux</button><button type="button" data-go="services" data-cat="finance">Finance &amp; crypto</button></div>
    <div><b>Compte</b><button type="button" data-go="account">Mon compte</button><button type="button" data-go="wallet">Portefeuille</button><button type="button" data-go="orders">Commandes</button></div>
  </div>
  <small>Nova Boost · Ton univers digital.</small>
</footer>
</div>`;
}
