import './home.css';
import './extras.js';
import './admin.js';

// Accueil et liste des services de Nova Boost, repris de la structure de l’accueil du site Cash Boost.
const CAT = { finance: 'Finance et crypto', games: 'Jeux', gift: 'Carte cadeau' };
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
  bolt: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>')
};

// Une ligne de service (utilisée sur l’accueil et dans l’onglet Services).
export function serviceRow(s, esc) {
  return `<article class="nbh-row ${s.isActive ? '' : 'is-off'}"><div class="service-art nbh-art ${esc(s.style)}"><span class="art-symbol">${esc(s.symbol)}</span></div><div class="nbh-info"><h3>${esc(s.name)} ${s.auto ? '<span class="tag">Auto</span>' : ''}</h3><p>${esc(s.subtitle || CAT[s.category] || '')}</p></div><button class="order-btn" data-service="${esc(s.code)}" ${s.isActive ? '' : 'disabled'}>${s.isActive ? 'COMMANDER' : 'BIENTÔT'}</button></article>`;
}

export function homePage({ services, esc }) {
  const slides = SLIDES.map(([code, cta]) => {
    const s = services.find(x => x.code === code);
    return s ? `<article class="nbh-slide ${esc(s.style)}"><span class="nbh-sym" aria-hidden="true">${esc(s.symbol)}</span><h3>${esc(s.name)}</h3><button type="button" class="nbh-cta" data-go="services">${esc(cta)} <span aria-hidden="true">↗</span></button></article>` : '';
  }).join('');
  return `<div class="page-shell">
<section class="nbh-promo" aria-label="Offres et services Nova Boost">${slides}</section>
<section class="nbh-hero">
<h1 class="nbh-title"><span>Recharge en quelques minutes,</span><span class="g">paie avec ton solde.</span></h1>
<p class="nbh-sub">Plasma One, Binance, jeux, cartes cadeaux et bien plus. Paie depuis ton portefeuille Nova Boost et suis chaque commande depuis l’application.</p>
<button type="button" class="nbh-main" data-go="services">Explorer les services <span aria-hidden="true">→</span></button>
<div class="nbh-trust"><div><i>⚡</i><strong>Rapide</strong><small>Suivi en direct</small></div><div><i>🔒</i><strong>Sécurisé</strong><small>Paiement vérifié</small></div><div><i>◈</i><strong>PIN</strong><small>Solde protégé</small></div></div>
</section>
<div class="eyebrow">Services</div>
<h1 class="page-title">Quel service souhaites-tu recharger ?</h1>
<p class="sub">Choisis ton service, règle avec ton portefeuille et suis ta commande depuis l’application.</p>
<div class="nbh-list">${services.map(s => serviceRow(s, esc)).join('')}</div>
<section class="nbh-why">
<div class="eyebrow">Pourquoi Nova Boost</div>
<h2>La fiabilité à chaque étape.</h2>
<ul>
<li><i>✓</i><span><b>Paiement vérifié</b>Chaque dépôt est contrôlé avant d’être crédité sur ton solde.</span></li>
<li><i>✓</i><span><b>Suivi de commande</b>Le statut de chaque commande est visible dans l’onglet « Commandes ».</span></li>
<li><i>✓</i><span><b>Portefeuille protégé</b>Un code PIN à 4 chiffres confirme chaque achat, transfert et retrait.</span></li>
</ul>
<button type="button" class="nbf-open" data-faq><span>Questions fréquentes</span><span aria-hidden="true">→</span></button>
</section>
<section class="nbh-journey">
<div class="eyebrow">Un parcours fluide</div>
<h2>Simple du début à la fin.</h2>
<p class="nbh-lead">Une commande claire, un paiement sécurisé et un suivi à chaque étape.</p>
<div class="nbh-steps">
<div class="nbh-step"><div class="nbh-step-top"><span class="nbh-num">01</span><span class="nbh-ic">${ICONS.catalog}</span></div><small>Catalogue</small><h3>Choisis ton service</h3><p>Sélectionne la recharge ou la carte dont tu as besoin et indique le montant.</p><span class="nbh-tag">Recharges · Cartes · Crypto</span></div>
<div class="nbh-step"><div class="nbh-step-top"><span class="nbh-num">02</span><span class="nbh-ic">${ICONS.shield}</span></div><small>Validation</small><h3>Paie avec ton portefeuille</h3><p>Renseigne les informations demandées, vérifie ta commande puis confirme avec ton PIN.</p><span class="nbh-tag">Paiement par solde</span></div>
<div class="nbh-step"><div class="nbh-step-top"><span class="nbh-num">03</span><span class="nbh-ic">${ICONS.bolt}</span></div><small>Traitement</small><h3>Suis ta livraison</h3><p>Retrouve le suivi et l’avancement de ta recharge dans l’onglet « Commandes ».</p><span class="nbh-tag">Suivi dans l’application</span></div>
</div>
</section>
</div>`;
}
