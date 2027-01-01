// Page de commande d'un service (plein écran) : pack ou montant, identifiant du compte, paiement avec le solde.
// Aucun appel fournisseur ici : l'achat passe par /api/purchase, désactivé côté serveur
// tant que FINANCIAL_OPS_ENABLED n'est pas à true sur le Worker.
// Si le service a des packs (table service_packs), le prix vient du serveur : le client n'envoie que le code du pack.
// Blood Strike : l'ID joueur doit être vérifié (/api/bloodstrike/validate) avant l'achat ; le serveur l'impose aussi.
// Free Fire (serveur NA) : même principe avec /api/freefire/validate (ID de 5 à 15 chiffres côté serveur).
//   Page identique à Cash Boost : vérification automatique pendant la saisie (dès 8 chiffres), fiche « Compte confirmé »,
//   case « Je confirme que ce compte est le mien », puis suivi de la livraison (en cours, reçue, échouée).
// PUBG Mobile (version Global) : même parcours avec /api/pubg/validate (ID de 5 à 20 chiffres).
// Poppo Live : même parcours que Free Fire avec /api/poppo/validate (G2Bulk, ID de 5 à 20 chiffres) : un seul champ,
//   bouton d'achat grisé tant que le compte n'est pas confirmé, le serveur impose aussi la vérification (migration 0051).
// Cartes cadeaux (Apple, Netflix, Nintendo) : aucun e-mail ni identifiant demandé, comme sur Cash Boost.
// Après l'achat : « Ta carte est en préparation… », puis le code s'affiche dès que la commande est livrée.
// Plasma One : page à part (src/plasma.js), qui réutilise le style et le parcours de paiement d'ici.
// Rafraîchissement : main.js rouvre la page tout de suite (sans passer par l'accueil), le solde affiche « … » puis
//   se met à jour (BAL_EVENT) ; si le service n'est finalement pas disponible, la page est refermée (CLOSE_EVENT).
// Page de commande = vraie page du site (comme Cash Boost) : elle remplace l'en-tête et le contenu (#app) au lieu
//   d'être posée par-dessus. C'est la page du navigateur qui défile, donc « tirer pour rafraîchir » fonctionne, et le
//   service ouvert est retenu (sessionStorage nova_open_service) pour être rouvert après le rafraîchissement (main.js).
// Monnaie : HTG. Le nom historique amount_usd n'est plus utilisé côté client.
// Pack choisi : « EFFACER » apparaît en fondu à une place déjà réservée, le prix du pack se déroule sous le trait
// en 0,2 s ; « EFFACER » le replie vers le haut en 0,2 s (même comportement que la vidéo de référence).
import { api, esc, htg, messageFor, date } from './live.js';
import { openPlasma } from './plasma.js';

// Services payés en USDT envoyés automatiquement (taux et frais dans crypto_payout_config).
const USDT_PAYOUT = new Set(['plasma_one', 'pocket_option']);
const AMOUNT_RE = /^\d{1,7}(\.\d{1,2})?$/;
const FF_ID_RE = /^\d{8,15}$/;
const BS_ID_RE = /^\d{5,20}$/;
const PRESETS = [250, 500, 1000, 2500, 5000];
const POLL_MS = 4000;
const POLL_MAX = 75; // ~5 minutes
const FF_POLL_MS = 5000;
const FF_POLL_MAX_MS = 2 * 60 * 60 * 1000; // 2 h, comme Cash Boost
const DELIVERED = new Set(['completed', 'delivered']);
const FAILED = new Set(['refunded', 'cancelled', 'failed']);
const SLIDE_MS = 200; // durée du déroulé / repli du prix du pack
const SLIDE_EASE = 'cubic-bezier(.02,.01,.47,1)'; // courbe douce (début lent, fin amortie)

const PACK_MSG = {
  pack_unavailable: 'Ce pack n’est plus disponible. Choisis-en un autre.',
  pack_required: 'Ce service se commande par pack. Choisis un pack.',
  id_not_verified: 'Vérifie ton ID joueur avant de payer.',
  player_not_found: 'Aucun joueur trouvé avec cet ID.',
  region_not_supported: 'Ce service est réservé aux comptes du serveur NA.',
  ffm_region_not_supported: 'Ce service est réservé aux comptes du serveur Moyen-Orient et Afrique du Nord (MENA).',
  ffe_region_not_supported: 'Ce service est réservé aux comptes du serveur Europe.',
  pubg_region_not_supported: 'Ce service est réservé aux comptes PUBG Mobile version Global.',
  id_mismatch: 'Les deux ID ne sont pas identiques. Vérifie ton ID utilisateur.',
  rate_limited: 'Trop de vérifications. Réessaie dans quelques minutes.',
  unavailable: 'La vérification est indisponible pour le moment. Réessaie plus tard.'
};
const msgOf = code => PACK_MSG[code] || messageFor(code);

const TARGET = {
  games: { label: 'ID joueur', help: 'Vérifie soigneusement ton ID avant de confirmer.', placeholder: 'ID', mode: 'text' },
  finance: { label: 'Identifiant du compte à recharger', help: 'ID de compte, e-mail ou adresse selon le service.', placeholder: 'ID ou e-mail', mode: 'text' }
};

const WALLET_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16.5" cy="14" r="1.2"/></svg>';

// Icônes Free Fire : Evo Access (une carte par durée), Booyah Pass, abonnement mensuel (M) et hebdomadaire (W).
// Les packs de diamants conservent leur icône diamant.
const FF_PACK_IMAGES = {
  booyah: '/anxx3DL4ZRjk2Ey9UCq4rl7WxnaROmJYp1EILoPvB8zS2cZs.png',
  month: '/anxx3DL4ZRjkWP0muEBVRYVAeKTW64sXHNUkG3JpF2Bgjnq8.png',
  week: '/anxx3DL4ZRjkYnCEOU8H7Z5TRSstwFCKNGv8idOmfWx4A10o.png',
  weekLite: '/freefire-weekly-lite.svg',
  evo3: '/freefire-evo-access.svg',
  evo7: '/freefire-evo-access-7.svg',
  evo30: '/freefire-evo-access-30.svg'
};
const ffLabel = l => {
  const label = String(l ?? '');
  const image = /evo\s*access/i.test(label) ? FF_PACK_IMAGES['evo' + label.match(/\d+/)?.[0]]
    : /booyah\s*pass/i.test(label) ? FF_PACK_IMAGES.booyah
    : /abonnement\s*(?:du\s*)?mois|mensuel|monthly|\bmonth\b/i.test(label) ? FF_PACK_IMAGES.month
    : /abonnement\s*(?:de\s*)?semaine.*lite|\bweek\b.*lite/i.test(label) ? FF_PACK_IMAGES.weekLite
    : /abonnement\s*(?:de\s*)?semaine|hebdomadaire|weekly|\bweek\b/i.test(label) ? FF_PACK_IMAGES.week
    : '';
  if (image) {
    const iconClass = /lite/i.test(label) ? ' nbo-ff-pack-icon--lite' : /evo/i.test(label) ? ' nbo-ff-pack-icon--evo' : '';
    return `<span class="nbo-ff-pack"><img class="nbo-ff-pack-icon${iconClass}" src="${image}" alt="" aria-hidden="true"><span>${esc(label)}</span></span>`;
  }
  const m = /^\s*(\d+)\s*(?:💎|diamants?)\s*$/iu.exec(label);
  return m ? `<span class="nbo-gem" aria-hidden="true">💎</span>${esc(m[1])}` : esc(label);
};

// Blood Strike : « 51 BC » devient « [lingot] 51 » ; les passes gardent leur nom, avec leur image devant.
const BS_PASS_IMAGES = [
  [/ultra\s*skin\s*lucky\s*chest/i, '/bloodstrike-chest.svg', 'nbo-bs-levelup'],
  [/level\s*up\s*pass/i, '/bloodstrike-levelup.svg', 'nbo-bs-levelup'],
  [/^\s*season\s*pass\s*$/i, '/bloodstrike-season.svg', 'nbo-bs-card'],
  [/strike\s*pass\s*elite/i, '/bloodstrike-pass-elite.svg', 'nbo-bs-shield'],
  [/strike\s*pass\s*premium/i, '/bloodstrike-pass-premium.svg', 'nbo-bs-shield']
];
const bsLabel = l => {
  const pass = BS_PASS_IMAGES.find(([re]) => re.test(String(l ?? '')));
  if (pass) return `<img class="${pass[2]}" src="${pass[1]}" alt="" aria-hidden="true">${esc(l)}`;
  const m = /^\s*(\d+)\s*BC\s*$/i.exec(String(l ?? ''));
  return m ? `<img class="nbo-gold" src="/bloodstrike-gold.svg" alt="" aria-hidden="true">${esc(m[1])}` : esc(l);
};

const CSS = `
.nbo-bs-levelup{display:inline-block;width:34px;height:26px;object-fit:contain;vertical-align:-8px;margin-right:7px}.nbo-bs-card{display:inline-block;width:42px;height:24px;vertical-align:-7px;margin-right:7px}.nbo-bs-shield{display:inline-block;width:21px;height:24px;vertical-align:-6px;margin-right:6px}
.nbo-gold{display:inline-block;width:22px;height:18px;object-fit:contain;vertical-align:-3px;margin-right:5px}
.nbo{position:relative;min-height:100vh;min-height:100dvh;box-sizing:border-box;background:var(--nb-bg,#08090d);color:var(--nb-text,#f8f8fb);padding:16px 16px calc(40px + env(safe-area-inset-bottom));animation:nb-enter .2s ease both}
.nbo-in{max-width:560px;margin:0 auto;display:grid;gap:14px}
.nbo-back{justify-self:start;border:0;background:none;color:#9db5d6;font:inherit;font-size:14px;padding:8px 0;cursor:pointer}
.nbo h1{margin:0;font-size:clamp(24px,6vw,32px);font-weight:850;letter-spacing:-.8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.nbo-badge{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:4px 10px;border-radius:20px;background:#123a36;color:#63dfbd}
.nbo-sub{margin:0;color:var(--nb-muted,#aeb4c2);font-size:14px;line-height:1.5}
.nbo-price{font-size:30px;font-weight:800;letter-spacing:-1px;min-height:38px}
.nbo-range{font-size:30px;font-weight:800;letter-spacing:-1px;min-height:38px}
.nbo-packs{display:flex;flex-wrap:wrap;gap:8px}
.nbo-packs.grid{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px;margin:12px 0 4px}.nbo-pack-wrap{display:flex;flex-direction:column;align-items:flex-start;gap:4px}.nbo-packs.grid .nbo-pack{display:inline-flex;align-items:center;justify-content:center;flex:none;width:auto;padding:6px 12px;border:1px solid #282b34;border-radius:8px;background:#090b10;color:inherit;font-size:16px;white-space:nowrap}.nbo-packs.grid .nbo-pack.sel{border-color:#3986f6;background:#172a4b;color:#8fc0ff}.nbo-packs.grid .nbo-pack:disabled{opacity:.45;cursor:not-allowed}.nbo-packs.grid .nbo-pack small{display:none}.nbo-packs.grid .nbo-stock{font-size:11px;line-height:1.2;color:#aeb4c2;padding-left:2px;white-space:nowrap}.nbo-selection-block{display:block;min-width:0}.nbo-sep{display:block;width:100%;border:0;border-top:1px solid #303541;margin:0}.nbo-clear-wrap{display:block;margin:0;visibility:visible;opacity:1;transition:opacity .15s linear}.nbo-clear-wrap.empty{visibility:hidden;opacity:0;transition:none}.nbo-selected-price{display:block;height:0;overflow:hidden;margin:0}.nbo-clear-inner,.nbo-price-inner{overflow:hidden}.nbo-clear{display:block;margin:2px 0 8px;padding:2px 0;border:0;background:none;color:#aeb4c2;font:inherit;font-size:13px;letter-spacing:.06em;cursor:pointer}.nbo-price-inner .nbo-price{padding:0 0 2px}
.nbo-pack{padding:9px 16px;border-radius:12px;border:1px solid #304363;background:#15233a;color:inherit;font:inherit;font-weight:800;font-size:15px;cursor:pointer}
.nbo-packs.grid .nbo-pack{display:grid;gap:3px;text-align:center;align-content:center;min-width:0;flex:1 0 calc(20% - 8px);padding:9px 7px;word-break:normal;background:#090b10;border-color:#282b34;border-radius:11px}.nbo-packs.grid .nbo-pack small{display:none}.nbo-packs.grid .nbo-stock{display:block;font-size:11px;font-weight:500;color:#aeb4c2;white-space:nowrap}
.nbo-pack small{font-size:12px;font-weight:700;color:#aeb4c2}
.nbo-pack.sel{border-color:#3986f6;background:#172a4b;color:#8fc0ff}
.nbo-pack.sel small{color:#8fc0ff}
.nbo-loading{font-size:13px;color:var(--nb-muted,#aeb4c2)}
.nbo-card{background:linear-gradient(145deg,#141e31,#10141e);border:1px solid #2b3a55;border-radius:22px;padding:18px;display:grid;gap:14px}
.nbo-field{display:grid;gap:6px;font-size:13px;color:var(--nb-muted,#aeb4c2)}
.nbo [hidden]{display:none!important}
.nbo-field input{padding:13px;border-radius:12px;border:1px solid #304363;background:#0d1320;color:#fff;font-size:16px}
.nbo-field input.bad{border-color:#ff5a5f}
.nbo-field input.good{border-color:#39c99b}
.nbo-help{margin:0;font-size:12px;color:var(--nb-muted,#aeb4c2)}
.nbo-help.ko{color:#ff9db3;font-weight:600}
.nbo-help.ok{color:#63dfbd;font-weight:600}
.nbo-vrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:-6px}
.nbo-vstat{font-size:13px;font-weight:700;color:var(--nb-muted,#aeb4c2)}
.nbo-vstat.ok{color:#63dfbd}
.nbo-vstat.ko{color:#ff9db3}
.nbo-wallet{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid #3986f6;border-radius:16px;background:#0f1d36}
.nbo-wallet .info{flex:1;min-width:0}
.nbo-wallet-icon{width:38px;height:38px;flex:none;display:grid;place-items:center;border-radius:12px;background:#1b3154;color:#58a5ff;font-size:24px;font-weight:900}
.nbo-wallet strong{display:block;font-size:14px}
.nbo-wallet small{color:var(--nb-muted,#aeb4c2);font-size:12px}
.nbo-add{border:1px solid #304363;background:#15233a;color:inherit;border-radius:12px;padding:9px 12px;font:inherit;font-size:12px;font-weight:800;cursor:pointer}
.nbo-hint{padding:10px 12px;border-radius:12px;background:#3a1c27;color:#ff9db3;font-size:13px;font-weight:600}
.nbo-conf{display:flex;align-items:flex-start;gap:12px;padding:13px;border:1.5px solid #5a8fd6;border-radius:14px;background:#10213d;font-size:14px;font-weight:700;line-height:1.35;cursor:pointer}
.nbo-conf input{width:22px;height:22px;flex:none;margin:0;accent-color:#3986f6}
.nbo-conf.warn{border-color:#ff5a5f;background:#3a1c27}
.nbo-pay{border:0;border-radius:15px;padding:15px;background:linear-gradient(100deg,#3986f6,#19c6e6);color:#07101d;font:inherit;font-weight:850;font-size:15px;letter-spacing:.03em;text-transform:uppercase;cursor:pointer}
.nbo-pay:disabled{opacity:.45;cursor:not-allowed}
.nbo-msg{min-height:18px;font-size:13px;font-weight:600;color:#ff9db3}
.nbo-note{margin:0;font-size:12px;color:var(--nb-muted,#aeb4c2);line-height:1.5}
.nbo-note.c{text-align:center}
.nbo-done{text-align:center;display:grid;gap:12px;padding:8px 0}
.nbo-steps{display:grid;grid-template-columns:1fr;gap:0;margin:8px 0 12px;text-align:left}.nbo-step{position:relative;display:grid;grid-template-columns:24px minmax(0,1fr);grid-template-rows:auto auto auto;column-gap:4px;align-items:start;min-height:96px;color:#aeb4c2;font-size:19px;font-weight:800;line-height:1.3}.nbo-step:not(:last-child):after{content:'';position:absolute;left:12px;top:36px;bottom:8px;width:3px;border-radius:4px;background:#303b4d}.nbo-step-dot{grid-column:1;grid-row:1;width:24px;height:24px;align-self:start;border-radius:50%;display:grid;place-items:center;border:2px solid #526075;background:transparent;color:#aeb4c2;font-size:16px;z-index:1}.nbo-step-label{grid-column:2;grid-row:1;align-self:start;margin-top:-2px}.nbo-step-detail{grid-column:2;grid-row:2;color:#929cad;font-size:16px;font-weight:500;margin-top:12px}.nbo-step-state{grid-column:2;grid-row:3;justify-self:start;margin-top:14px;padding:7px 14px;border-radius:999px;background:#153b35;color:#00c995;font-size:14px;font-weight:800}.nbo-step.active .nbo-step-state{background:#12375a;color:#20a9ff}.nbo-step.pending .nbo-step-state{display:none}.nbo-step.pending .nbo-step-dot{background:#8494aa;border-color:#8494aa}.nbo-step.done{color:#f5f7fb}.nbo-step.done .nbo-step-dot{background:#00c995;border-color:#00c995;color:#071b1b}.nbo-step.active{color:#f5f7fb}.nbo-step.active .nbo-step-dot{border:3px solid #13bde8;color:#13bde8}.nbo-step-line{display:none}.nbo-code-card{display:grid;gap:16px;text-align:left;padding:18px;border-radius:18px;background:#0b1424;border:1px solid #1c2a40;margin:8px 0}.nbo-code-head{font-size:12px;color:#aeb8c8;font-weight:700;letter-spacing:.03em}.nbo-code-value{font-size:25px;line-height:1.4;font-weight:850;letter-spacing:.04em;text-align:center;color:#00d5a0;word-break:break-word;padding:8px 0}.nbo-copy{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;border:0;border-radius:999px;padding:14px;background:#009b39;color:#fff;font:inherit;font-weight:850;cursor:pointer}.nbo-delivery-row{display:flex;justify-content:space-between;gap:12px;align-items:center;font-size:14px;padding:3px 0}.nbo-delivery-row span{color:#aeb4c2}.nbo-delivery-row strong{color:#f5f7fb;text-align:right}.nbo-delivery-row .success{color:#00d5a0}.nbo-finish{border:0;border-radius:999px;padding:15px;background:#f4f5f7;color:#111827;font:inherit;font-weight:800;cursor:pointer;width:100%}.nbo-gift-ready{text-align:center;display:grid;gap:14px}.nbo-gift-ready h2{margin:0}.nbo-ready-mark{font-size:48px;color:#00d5a0;line-height:1}
.nbo-check{width:56px;height:56px;border-radius:50%;background:#39c99b;color:#06111f;font-size:28px;font-weight:900;display:grid;place-items:center;margin:0 auto}
.nbo-done h2{margin:0}
.nbo-recap{text-align:left;padding:12px 14px;border-radius:14px;background:#0d1320;border:1px solid #2b3a55;display:grid;gap:4px;font-size:14px}
.nbo-recap small{color:var(--nb-muted,#aeb4c2);font-size:12px}
.nbo-code{display:grid;gap:8px;text-align:left;padding:12px 14px;border-radius:14px;background:#0d1320;border:1px solid #2b3a55}
.nbo-code code{display:block;word-break:break-all;font-size:16px;font-weight:800;letter-spacing:.06em}
.nbo-sec{border:1px solid #304363;background:#15233a;color:inherit;border-radius:15px;padding:13px;font:inherit;font-weight:800;cursor:pointer}
.nbo-stock{font-size:12px;color:var(--nb-muted,#aeb4c2);font-weight:500}
.nbo-disclaimer{padding:12px 14px;border:1px solid #75602d;border-radius:16px;color:#e8e8eb;font-size:13px;line-height:1.55}
.nbo-description{border-top:3px solid #3986f6;padding:14px 4px;color:inherit}
.nbo-description summary{font-weight:800;cursor:pointer;list-style:none}
.nbo-description summary::-webkit-details-marker{display:none}
.nbo-description p{color:var(--nb-muted,#aeb4c2);font-size:13px;line-height:1.55}
/* Free Fire : même page que Cash Boost */
.nbo-gem{flex:none;display:inline-block;font-size:13px;line-height:1;margin-right:5px;pointer-events:none}
.nbo-ff-pack{display:inline-flex;align-items:center;gap:7px;white-space:nowrap;min-width:0}.nbo-ff-pack-icon{display:block;width:34px;height:34px;flex:0 0 34px;object-fit:contain;border-radius:5px}.nbo-ff-pack-icon--lite{width:42px;height:28px;flex:0 0 42px;object-fit:contain;border-radius:4px}.nbo-ff-pack-icon--evo{width:64px;height:32px;flex:0 0 64px;border-radius:4px}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon){display:inline-flex;align-items:center;justify-content:flex-start;gap:7px;flex:0 0 auto;width:fit-content;max-width:100%;min-height:44px;padding:4px 10px;text-align:left}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon) > span{display:inline-flex;align-items:center;min-width:0}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon--lite){flex:0 0 auto;width:fit-content;max-width:100%;padding:4px 10px}
.nbo-ffbadge{display:block;padding:10px 14px;border-radius:999px;font-size:14px;font-weight:700;background:rgba(245,190,60,.16);border:1px solid rgba(245,190,60,.5);color:#f8f8fb}
.nbo-ffbadge.load{background:#12375a;border-color:#2b5f96;color:#8fc0ff}
.nbo-ffin{position:relative}
.nbo-ffin input{width:100%;box-sizing:border-box;padding-right:46px}
.nbo-ffdot{position:absolute;right:14px;top:50%;width:20px;height:20px;margin-top:-10px;border-radius:50%;border:2px solid #3a4558;box-sizing:border-box}
.nbo-ffdot.load{border-color:#3986f6;border-top-color:transparent;animation:nbo-spin .8s linear infinite}
.nbo-ffdot.ok{background:#39c99b;border-color:#39c99b}
.nbo-ffdot.err{background:#ff5a5f;border-color:#ff5a5f}
@keyframes nbo-spin{to{transform:rotate(360deg)}}
.nbo-ffcard{padding:12px 14px;border-radius:14px;font-size:15px;line-height:1.5;color:#f8f8fb}
.nbo-ffcard small{display:block;color:var(--nb-muted,#aeb4c2);margin-top:6px;font-size:12px}
.nbo-ffcard.load{background:#12375a;border:1px solid #2b5f96}
.nbo-ffcard.ok{background:rgba(52,211,153,.14);border:1px solid rgba(52,211,153,.28)}
.nbo-ffcard.err{background:#3a1c27;color:#ff9db3;font-weight:600}
.nbo-ffretry{margin-top:8px;padding:8px 16px;border-radius:999px;border:1px solid #304363;background:#15233a;color:inherit;font:inherit;font-weight:600;font-size:13px;cursor:pointer}
.nbo-wait{width:56px;height:56px;margin:0 auto;box-sizing:border-box;border-radius:50%;border:4px solid #303b4d;border-top-color:#3986f6;animation:nbo-spin .9s linear infinite}
/* Espacement resserré (aligné sur Cash Boost) */
.nbo .nbo-in{gap:10px}
.nbo .nbo-back{padding:4px 0}
.nbo h1{line-height:1.1}
.nbo .nbo-range,.nbo .nbo-price{min-height:0;line-height:1.15;font-size:28px}
.nbo .nbo-packs.grid{margin:2px 0 0;gap:6px 8px}
.nbo .nbo-pack-wrap{gap:2px}
.nbo .nbo-packs.grid .nbo-pack{padding:5px 12px;flex-wrap:wrap;align-content:center;row-gap:1px}
/* Prix affiché sur chaque pack */
.nbo .nbo-packs.grid .nbo-pack small{display:block!important;flex:0 0 100%;text-align:center;font-size:12px;font-weight:600;line-height:1.2;color:#aeb4c2;white-space:nowrap}
.nbo .nbo-packs.grid .nbo-pack.sel small{color:#8fc0ff}
.nbo .nbo-sep{margin:0}
.nbo .nbo-clear{margin:0;padding:0}
.nbo .nbo-disclaimer{padding:10px 12px}
.nbo .nbo-card{padding:14px;gap:10px;border-radius:20px}
.nbo .nbo-conf{padding:9px 12px;gap:10px;font-size:13.5px}
.nbo .nbo-wallet{padding:8px 12px}
.nbo .nbo-hint{padding:8px 12px}
.nbo .nbo-pay{padding:13px}
.nbo .nbo-msg{min-height:0}
.nbo .nbo-msg:empty{display:none}
.nbo .nbo-note{margin-top:-2px}
.nbo .nbo-description{padding:10px 4px}
/* Page de commande ouverte : l'en-tête et le contenu du site sont cachés, la page de commande prend leur place. */
body.nbo-open > .topbar,body.nbo-open > #app{display:none!important}
` ;

const OPEN_KEY = 'nova_open_service';
// Événements envoyés par main.js : solde du compte chargé, ou page de commande à refermer (rouverte trop tôt).
export const BAL_EVENT = 'nova:balance';
export const CLOSE_EVENT = 'nova:close-order';
// Ouvre une page de commande (order.js ou plasma.js) : la retient pour un rafraîchissement, cache le site, remonte en haut.
// Renvoie la fonction qui referme la page et remet le site là où il était.
export function openPage(root, code) {
  const prevY = window.scrollY;
  try { sessionStorage.setItem(OPEN_KEY, code); } catch { /* sans effet */ }
  document.body.classList.add('nbo-open');
  document.body.append(root);
  window.scrollTo(0, 0);
  return () => {
    try { if (sessionStorage.getItem(OPEN_KEY) === code) sessionStorage.removeItem(OPEN_KEY); } catch { /* sans effet */ }
    root.remove();
    if (!document.querySelector('body > .nbo')) document.body.classList.remove('nbo-open');
    window.scrollTo(0, prevY);
  };
}
// Service resté ouvert avant un rafraîchissement de la page (ou rien).
export function openServiceAfterReload() {
  try { return sessionStorage.getItem(OPEN_KEY) || ''; } catch { return ''; }
}

export function injectStyle() {
  if (document.getElementById('nbo-style')) return;
  const s = document.createElement('style');
  s.id = 'nbo-style';
  s.textContent = CSS;
  document.head.append(s);
}

// Le code PIN a été retiré du site (demande du propriétaire, novembre 2026) : plus de création ni de saisie de PIN.
// Ces deux fonctions restent pour plasma.js. Le serveur n'exige plus de PIN (migration 0039) ; il demande encore un
// identifiant d'autorisation au format UUID dans la requête, d'où l'identifiant aléatoire envoyé ici.
export async function ensurePin() { return null; }

export async function authorizePurchase() {
  return { authorization: crypto.randomUUID() };
}

// Déroule (show) ou replie le bloc du prix du pack, en partant de sa hauteur actuelle.
// Ne fait rien si l'état n'a pas changé : l'animation ne se rejoue pas à chaque rafraîchissement de la page.
function slidePrice(el, show) {
  if (!el) return;
  const want = show ? 'open' : 'closed';
  if (el.dataset.slide === want) return;
  const first = !el.dataset.slide;
  el.dataset.slide = want;
  const from = el.getBoundingClientRect().height;
  el.getAnimations?.().forEach(a => a.cancel());
  el.classList.toggle('empty', !show);
  el.style.height = show ? 'auto' : '0px';
  const to = show ? el.getBoundingClientRect().height : 0;
  if (first || from === to || !el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: SLIDE_MS, easing: SLIDE_EASE });
}

/**
 * Ouvre la page de commande.
 * @param {object} o
 * @param {object} o.auth client Neon Auth
 * @param {{code:string,name:string,category:string,subtitle?:string,auto?:boolean}} o.service
 * @param {() => (number|null)} o.getBalance solde actuel en HTG (null si inconnu)
 * @param {() => Promise<void>} o.onPaid appelé après un achat réussi (rafraîchit le compte)
 * @param {() => void} o.onAddFunds ouvre le portefeuille
 */
export function openOrder({ auth, service, getBalance, onPaid, onAddFunds }) {
  // Plasma One et Pocket Option : page dédiée (nombre d'USDT et adresse BNB Smart Chain), envoi automatique des USDT (src/plasma.js).
  if (USDT_PAYOUT.has(service.code)) return openPlasma({ auth, service, getBalance, onPaid, onAddFunds });
  injectStyle();
  const cfg = TARGET[service.category] || TARGET.finance;
  const isBS = service.code === 'blood_strike';
  const isMena = service.code === 'free_fire_mena';
  // Free Fire MENA partage la page de Free Fire ; seuls le serveur, les textes et la vérification changent.
  const isEu = service.code === 'free_fire_eu';
  const isFF = service.code === 'free_fire' || isMena || isEu;
  const isPUBG = service.code === 'pubg_mobile';
  const isPoppo = service.code === 'poppo_live';
  // Jeux dont l'ID joueur est vérifié côté serveur avant l'achat (Blood Strike, Free Fire serveur NA, PUBG Mobile Global, Poppo Live).
  const needsId = isBS || isFF || isPUBG || isPoppo;
  const gameName = isFF ? 'Free Fire' : isPUBG ? 'PUBG Mobile' : isPoppo ? 'Poppo Live' : 'Blood Strike';
  const validatePath = isEu ? '/api/freefire-eu/validate' : isMena ? '/api/freefire-mena/validate' : isFF ? '/api/freefire/validate' : isPUBG ? '/api/pubg/validate' : isPoppo ? '/api/poppo/validate' : '/api/bloodstrike/validate';
  const idMax = isFF ? 15 : 20;
  const isApple = service.code === 'apple_gift_card';
  const isNetflix = service.code === 'netflix_card_usd';
  const isNintendo = service.code === 'nintendo_eshop_usa';
  const isPSN = service.code === 'playstation_usa';
  const isXbox = service.code === 'xbox_usa';
  const isRoblox = service.code === 'roblox_global';
  // Apple, Free Fire, Blood Strike, PUBG et Poppo : fourchette de prix en haut, prix du pack choisi sous les packs.
  const hasRange = isApple || isNetflix || isNintendo || isPSN || isXbox || isRoblox || isFF || isBS || isPUBG || isPoppo;
  // Cartes cadeaux (Apple, Netflix, Nintendo) : pas d'e-mail ni d'identifiant, le code arrive dans « Mes Gift Codes ».
  const isGift = service.category === 'gift';
  // Flex City : le nom affiché sur le compte est demandé avec l'ID (la base ne vérifie pas cet ID).
  const needsName = service.code === 'flex_city';
  // Services dont le stock fournisseur est suivi (synchronisation admin) : un pack sans stock connu est bloqué.
  const stocked = isApple;
  const root = document.createElement('div');
  root.className = 'nbo';
  const leave = openPage(root, service.code);

  let amount = '', conf = false, warn = false, busy = false, reqId = null, reqKey = '';
  let packs = null, packMode = false, packCode = '';
  let bsChecked = ''; // ID joueur vérifié (Blood Strike, Free Fire, PUBG ou Poppo) ; le serveur l'impose aussi à l'achat
  // Jeux à ID vérifié : état de la vérification automatique ('', 'load', 'ok', 'err')
  let ffState = '', ffMsg = '', ffName = '', ffRetry = false, ffTimer = null, ffSeq = 0;
  const close = () => { clearTimeout(ffTimer); document.removeEventListener('keydown', onKey); window.removeEventListener(BAL_EVENT, onBal); window.removeEventListener(CLOSE_EVENT, close); leave(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('form')) close(); };
  document.addEventListener('keydown', onKey);
  // Solde chargé (ou rechargé) après l'ouverture de la page : on met l'affichage à jour.
  const onBal = () => { if ($('nboPay')) paint(); };
  window.addEventListener(BAL_EVENT, onBal);
  window.addEventListener(CLOSE_EVENT, close);

  const title = isGift ? esc(service.name) : isEu ? 'Free Fire Europe' : isMena ? 'Free Fire MENA' : isFF ? 'Free Fire Nord-Amérique' : `Recharger ${esc(service.name)}`;
  const targetLabel = isPoppo ? 'ID utilisateur Poppo Live' : needsId ? `ID joueur ${gameName}` : cfg.label;
  const confText = isApple ? 'Je confirme que mon identifiant Apple utilise la région États-Unis.'
    : isNetflix ? 'Je confirme que mon compte Netflix est un compte des États-Unis (facturé en USD).'
    : isNintendo ? 'Je confirme que mon compte Nintendo utilise la région États-Unis.'
    : isPSN ? 'Je confirme que mon compte PlayStation (PSN) est un compte des États-Unis.'
    : isXbox ? 'Je confirme que mon compte Microsoft (Xbox) est un compte des États-Unis.'
    : isRoblox ? 'Je confirme que ce code sera utilisé sur mon compte Roblox.'
    : needsId ? 'Je confirme que cet ID joueur est correct et que ce compte est le mien.'
    : 'Je confirme que ces informations sont correctes';

  root.innerHTML = `<div class="nbo-in">
    <button class="nbo-back" type="button" id="nboBack">← Retour aux services</button>
    <h1>${title}${service.auto || isFF ? '<span class="nbo-badge">Auto</span>' : ''}</h1>
    ${service.subtitle && !isFF ? `<p class="nbo-sub">${esc(service.subtitle)}</p>` : ''}
    ${hasRange ? '<div class="nbo-range" id="nboRange">&nbsp;</div>' : '<div class="nbo-price" id="nboPrice">—</div>'}
    <div class="nbo-packs" id="nboPacks"><span class="nbo-loading">Chargement des packs…</span></div>
    ${hasRange ? '<div class="nbo-selection-block"><div class="nbo-clear-wrap empty" id="nboClearWrap"><div class="nbo-clear-inner"><button type="button" class="nbo-clear" id="nboClear" aria-label="Effacer le pack sélectionné">EFFACER</button></div></div><hr class="nbo-sep"><div class="nbo-selected-price empty" id="nboSelectedPrice"><div class="nbo-price-inner"><div class="nbo-price" id="nboPrice">—</div></div></div></div>' : ''}
    ${isApple ? '<div class="nbo-disclaimer">Carte en USD : utilisable uniquement avec un compte Apple configuré sur la région <strong>États-Unis</strong>. Vérifie la région de ton identifiant Apple avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}
    ${isNetflix ? '<div class="nbo-disclaimer">Carte en USD : utilisable uniquement avec un compte Netflix des <strong>États-Unis</strong> (facturé en dollars US). Vérifie la région de ton compte Netflix avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}
    ${isNintendo ? '<div class="nbo-disclaimer">Carte en USD : utilisable uniquement avec un compte Nintendo configuré sur la région <strong>États-Unis</strong>. Vérifie la région de ton compte Nintendo avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}
    ${isPSN ? '<div class="nbo-disclaimer">Carte en USD : utilisable uniquement avec un compte PlayStation (PSN) des <strong>États-Unis</strong>. Vérifie la région de ton compte avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}
    ${isXbox ? '<div class="nbo-disclaimer">Carte en USD : utilisable uniquement avec un compte Microsoft (Xbox) des <strong>États-Unis</strong>. Vérifie la région de ton compte avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}
    ${isRoblox ? '<div class="nbo-disclaimer">Code Roblox Global. Les codes livrés ne sont pas remboursables.</div>' : ''}
    <div class="nbo-card">
      ${needsId ? '<div class="nbo-ffbadge" id="nboFFBadge">Vérification requise</div>' : ''}
      <label class="nbo-field" id="nboAmountField" hidden>Montant (HTG)<input id="nboAmount" inputmode="decimal" autocomplete="off" placeholder="1000"></label>
      ${needsId
        ? `<label class="nbo-field"><span>${esc(targetLabel)}</span><div class="nbo-ffin"><input id="nboTarget" type="text" inputmode="numeric" maxlength="${idMax}" autocomplete="off" placeholder="ID"><span class="nbo-ffdot" id="nboFFDot"></span></div><p class="nbo-help">Vérification ID automatique requise pour ${isEu ? 'Free Fire Europe' : isMena ? 'Free Fire MENA' : isFF ? 'Free Fire Nord-Amérique' : esc(gameName)}.</p>${isFF ? `<p class="nbo-help">Réservé aux comptes du serveur ${isEu ? 'Europe' : isMena ? 'Moyen-Orient et Afrique du Nord (MENA)' : 'Nord-Amérique (NA)'}.</p>` : ''}${isPUBG ? '<p class="nbo-help">Réservé aux comptes PUBG Mobile version Global.</p>' : ''}</label><div id="nboFFV"></div>`
        : !isGift ? `${needsName ? '<label class="nbo-field"><span>Nom sur le compte</span><input id="nboName" type="text" maxlength="60" autocomplete="off" placeholder="Nom dans le jeu"></label>' : ''}<label class="nbo-field"><span>${esc(cfg.label)}</span><input id="nboTarget" type="${cfg.mode}" maxlength="120" autocomplete="off" placeholder="${esc(cfg.placeholder)}"><p class="nbo-help">${esc(cfg.help)}</p></label>` : ''}
      <div class="nbo-vrow" id="nboVerify" hidden><button type="button" class="nbo-add" id="nboVerifyBtn">Vérifier l’ID</button><span class="nbo-vstat" id="nboVStat" role="status"></span></div>
      <label class="nbo-conf" id="nboConfBox"${isFF ? ' hidden' : ''}><input type="checkbox" id="nboConf"><span>${confText}</span></label>
      <div class="nbo-wallet"><span class="nbo-wallet-icon" aria-hidden="true">${WALLET_ICON}</span><div class="info"><strong>Paiement avec ton portefeuille</strong><small id="nboBal">Solde : …</small></div><button type="button" class="nbo-add" id="nboAdd">+ Fonds</button></div>
      <div class="nbo-hint" id="nboHint" hidden role="status"></div>
      <button type="button" class="nbo-pay" id="nboPay">Acheter maintenant</button>
      <div class="nbo-msg" id="nboMsg" role="alert"></div>
      <p class="nbo-note${isFF || isPoppo ? ' c' : ''}">${needsId ? 'Vérifie soigneusement ton ID joueur avant de confirmer. Remboursement automatique si la recharge échoue.' : 'Ton solde est débité dès que tu touches « Acheter maintenant ». Remboursement automatique si la commande échoue.'}</p>
    </div>
    ${isApple ? '<details class="nbo-description"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Connecte-toi à ton compte Apple configuré sur la région États-Unis, puis utilise le code dans la section d’échange de cartes cadeaux de ton compte.</p></details>' : ''}
    ${isNetflix ? '<details class="nbo-description"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Connecte-toi à ton compte Netflix des États-Unis, ouvre la page netflix.com/redeem, puis saisis le code pour ajouter le montant à ton compte.</p></details>' : ''}
    ${isNintendo ? '<details class="nbo-description"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Ouvre le Nintendo eShop avec ton compte Nintendo configuré sur la région États-Unis, choisis « Utiliser un code », puis saisis le code pour ajouter le montant à ton compte.</p></details>' : ''}
    ${isPSN ? '<details class="nbo-description"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Ouvre le PlayStation Store avec ton compte PSN des États-Unis, choisis « Utiliser des codes », puis saisis le code.</p></details>' : ''}
    ${isXbox ? '<details class="nbo-description"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Connecte-toi à ton compte Microsoft des États-Unis, ouvre la page redeem.microsoft.com, puis saisis le code.</p></details>' : ''}
    ${isRoblox ? '<details class="nbo-description" open><summary>Informations : Robux - Global</summary><p><strong>Site d’activation :</strong><br><a href="https://www.roblox.com/redeem" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;text-decoration:underline">https://www.roblox.com/redeem</a></p><p>Après livraison, copie ton code Roblox dans « Mes Gift Codes », puis ouvre la page roblox.com/redeem, connecte-toi à ton compte Roblox, colle le code et valide.</p></details>' : ''}
  </div>`;

  const $ = id => root.querySelector('#' + id);
  const msg = t => { $('nboMsg').textContent = t || ''; };
  const num = () => (AMOUNT_RE.test(amount) ? Number(amount) : NaN);
  const curPack = () => (packMode ? packs.find(p => p.code === packCode) || null : null);
  const price = () => (packMode ? (curPack() ? Number(curPack().price_htg) : NaN) : num());
  const cleanId = () => $('nboTarget')?.value.replace(/\s/g, '') || '';
  const vstat = (text, cls = '') => { const el = $('nboVStat'); el.className = 'nbo-vstat' + (cls ? ' ' + cls : ''); el.textContent = text; };
  // Compte vérifié pour l'ID actuellement saisi
  const ffVerified = () => ffState === 'ok' && bsChecked !== '' && bsChecked === cleanId();

  function renderPacks() {
    const box = $('nboPacks');
    if (packMode) {
      box.className = 'nbo-packs grid';
      box.innerHTML = packs.map(p => { const appleLabel = String(p.label).match(/(\d+(?:\.\d+)?\s*USD)/i)?.[1] || p.label; const stockLabel = p.unavailable ? 'Indisponible' : Number.isInteger(p.stock) ? (p.stock < 1 ? 'Rupture de stock' : `${p.stock} en stock`) : 'Stock indisponible'; const blocked = p.unavailable || (stocked && (!Number.isInteger(p.stock) || p.stock < 1)); const labelHtml = isFF ? ffLabel(p.label) : isBS ? bsLabel(p.label) : esc(isApple || isNetflix || isNintendo || isPSN || isXbox ? appleLabel : p.label); return `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack${packCode === p.code ? ' sel' : ''}" data-pack="${esc(p.code)}" aria-label="${esc(p.label)}" ${blocked ? 'disabled' : ''}><span>${labelHtml}</span><small>${esc(htg(p.price_htg))}</small></button>${stocked || p.unavailable ? `<span class="nbo-stock">${stockLabel}</span>` : ''}</div>`; }).join('');
      $('nboAmountField').hidden = true;
    } else {
      box.className = 'nbo-packs';
      box.innerHTML = PRESETS.map(p => `<button type="button" class="nbo-pack" data-amt="${p}">${p} HTG</button>`).join('');
      $('nboAmountField').hidden = isFF;
    }
  }

  // Bandeau, pastille de l'ID, fiche « Compte confirmé » et case de confirmation
  function paintFF() {
    const ok = ffVerified();
    $('nboFFDot').className = 'nbo-ffdot ' + ffState;
    const bd = $('nboFFBadge');
    bd.hidden = ok;
    bd.className = 'nbo-ffbadge' + (ffState === 'load' ? ' load' : '');
    bd.textContent = ffState === 'load' ? 'Vérification en cours…' : 'Vérification requise';
    const v = $('nboFFV');
    if (ffState === 'load') v.innerHTML = '<div class="nbo-ffcard load">Vérification du compte en cours…</div>';
    else if (ok) v.innerHTML = `<div class="nbo-ffcard ok"><b>✓ Compte ${esc(gameName)} confirmé</b><small>Nom du joueur</small><b>${esc(ffName || '—')}</b><small>ID joueur</small>${esc(bsChecked)}${isFF ? `<small>Serveur</small>${isEu ? 'Europe' : isMena ? 'MENA' : 'NA'}` : ''}${isPUBG ? '<small>Version</small>Global' : ''}</div>`;
    else if (ffState === 'err') {
      v.innerHTML = `<div class="nbo-ffcard err">${esc(ffMsg)}${ffRetry ? '<br><button type="button" class="nbo-ffretry" id="nboFFRetry">Réessayer</button>' : ''}</div>`;
      if (ffRetry) $('nboFFRetry').onclick = ffCheck;
    } else v.innerHTML = '';
    $('nboConfBox').hidden = !ok;
  }

  function paint() {
    const n = price(), bal = getBalance();
    if (hasRange) {
      const prices = (packs || []).map(p => Number(p.price_htg)).filter(v => Number.isFinite(v) && v > 0);
      $('nboRange').textContent = prices.length ? `${htg(Math.min(...prices))} – ${htg(Math.max(...prices))}` : packs === null ? ' ' : '—';
      // Le dernier prix reste écrit pendant le repli, pour qu'il disparaisse en glissant (et non en devenant « — »).
      if (curPack()) $('nboPrice').textContent = htg(n);
      $('nboClearWrap').classList.toggle('empty', !curPack());
      slidePrice($('nboSelectedPrice'), !!curPack());
    } else $('nboPrice').textContent = Number.isFinite(n) && n > 0 ? htg(n) : '—';
    root.querySelectorAll('[data-amt]').forEach(b => b.classList.toggle('sel', !packMode && Number(b.dataset.amt) === n));
    root.querySelectorAll('[data-pack]').forEach(b => b.classList.toggle('sel', packMode && b.dataset.pack === packCode));
    $('nboBal').textContent = bal === undefined ? 'Solde : …' : bal == null ? 'Solde : indisponible' : `Solde : ${htg(bal)}`;
    const hint = $('nboHint');
    if (bal != null && Number.isFinite(n) && n > bal) { hint.textContent = `Solde insuffisant : il te manque ${htg(n - bal)}. Ajoute des fonds pour continuer.`; hint.hidden = false; }
    else hint.hidden = true;
    if (needsId) paintFF();
    $('nboConfBox').classList.toggle('warn', warn && !conf);
    // Jeux à ID vérifié : bouton actif seulement quand un pack est choisi et que le compte est vérifié.
    $('nboPay').disabled = busy || packs === null || (needsId && (!curPack() || !ffVerified()));
    $('nboPay').textContent = busy ? 'Paiement en cours…' : 'Acheter maintenant';
  }

  async function loadPacks() {
    try {
      const r = await api(auth, `/api/packs?service=${encodeURIComponent(service.code)}`);
      if (!r.data?.ok || !Array.isArray(r.data.packs)) {
        packs = null;
        packMode = false;
        msg(msgOf(r.data?.status || 'server_error'));
        paint();
        return;
      }
      packs = r.data.packs;
      packMode = packs.length > 0;
    } catch (error) {
      console.error('Packs Nova Boost non chargés :', error);
      // Fail closed: never fall back to free-form amount when the server catalogue failed.
      packs = null;
      packMode = false;
      msg(messageFor('server_error'));
      paint();
      return;
    }
    if (!$('nboPacks')) return;
    renderPacks();
    paint();
  }

  // Vérification automatique de l'ID joueur : lecture seule, aucun débit.
  // Les endpoints, fournisseurs et règles de région propres à chaque jeu restent distincts.
  async function ffCheck() {
    const id = cleanId(), my = ++ffSeq, game = gameName;
    const validFormat = (isFF ? FF_ID_RE : BS_ID_RE).test(id);
    bsChecked = '';
    if (!validFormat) { ffState = 'err'; ffMsg = isFF ? 'ID joueur invalide : 8 à 15 chiffres.' : 'ID joueur invalide : 5 à 20 chiffres.'; ffRetry = false; return paint(); }
    ffState = 'load'; paint();
    let d = {};
    try { d = (await api(auth, validatePath, { method: 'POST', body: { player_id: id } })).data || {}; }
    catch (error) { console.error('Vérification ID ' + game + ' :', error); d = { ok: false, status: 'server_error' }; }
    if (my !== ffSeq || cleanId() !== id) return;
    if (d.ok && d.status === 'valid') { bsChecked = id; ffName = d.player_name || ''; ffState = 'ok'; ffMsg = ''; ffRetry = false; }
    else {
      ffState = 'err'; ffName = '';
      const code = d.ok ? 'unavailable' : (d.status === 'invalid_format' ? 'invalid_input' : d.status);
      ffMsg = code === 'player_not_found' ? `Aucun compte ${game} trouvé avec cet ID.` : msgOf(code);
      ffRetry = !['player_not_found', 'region_not_supported', 'pubg_region_not_supported', 'ffm_region_not_supported', 'ffe_region_not_supported', 'invalid_input'].includes(code);
    }
    paint();
  }

  const recapHtml = order => `<div class="nbo-recap"><small>Service</small><b>${esc(service.name)}</b>${order.pack ? `<small>Pack</small><b>${esc(order.pack)}</b>` : ''}<small>Montant</small><b>${esc(htg(order.amount))}</b>${order.target ? `<small>${esc(cfg.label)}</small><b>${esc(order.target)}</b>` : ''}<small>Nouveau solde</small><b>${esc(htg(order.balance))}</b></div>`;

  function showDone(order) {
    $('nboPay').closest('.nbo-card').innerHTML = `<div class="nbo-done"><div class="nbo-check">✓</div><h2>Commande enregistrée</h2><p class="nbo-sub">Le montant a été débité de ton portefeuille. La livraison peut être en cours : suis son statut dans « Mes commandes ».</p>${recapHtml(order)}<button type="button" class="nbo-pay" id="nboClose">Terminer</button><button type="button" class="nbo-sec" id="nboAgain">Commander à nouveau</button></div>`;
    $('nboClose').onclick = close;
    $('nboAgain').onclick = () => { close(); openOrder({ auth, service, getBalance, onPaid, onAddFunds }); };
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Jeux : « Commande confirmée » (cercle qui tourne), puis « Recharge reçue » ou « Recharge non effectuée » (suivi de la commande).
  function showFFDelivery(order, orderId) {
    root.querySelectorAll('.nbo-in > :not(.nbo-back):not(h1):not(.nbo-card)').forEach(el => { el.hidden = true; });
    const card = $('nboPay').closest('.nbo-card');
    const ref = String(orderId || '').replace(/-/g, '').slice(0, 8).toUpperCase() || '—';
    const who = `<small>Pseudo du joueur</small><b>${esc(ffName || 'Non disponible')}</b>`;
    const fiche = (cls, packTitle) => `<div class="nbo-ffcard ${cls}" style="text-align:left">${who}<small>${packTitle}</small><b>${esc(order.pack || '—')}</b><small>Numéro de commande</small><b>${esc(ref)}</b></div>`;
    const bought = isPUBG ? 'UC achetés' : isPoppo ? 'Coins achetés' : 'Diamants achetés';
    const view = (kind, text) => {
      if (!card.isConnected) return;
      if (kind === 'received') card.innerHTML = `<div class="nbo-done"><div class="nbo-check">✓</div><h2>Recharge ${esc(gameName)} reçue</h2><p class="nbo-sub">Ton achat a été livré sur ton compte.</p>${fiche('ok', bought)}<button type="button" class="nbo-pay" id="nboOrders">Voir mes commandes</button><button type="button" class="nbo-sec" id="nboAgain">Commander à nouveau</button></div>`;
      else if (kind === 'failed') card.innerHTML = `<div class="nbo-done"><div class="nbo-check" style="background:#ff5a5f">!</div><h2>Recharge non effectuée</h2><div class="nbo-ffcard err">${esc(text || 'La recharge a échoué. Le remboursement de ton portefeuille est traité automatiquement.')}</div><small class="nbo-help">Commande : ${esc(ref)}</small><button type="button" class="nbo-pay" id="nboOrders">Voir mes commandes</button></div>`;
      else card.innerHTML = `<div class="nbo-done"><div class="nbo-wait" role="status" aria-label="Traitement en cours"></div><h2>Commande confirmée</h2><p class="nbo-sub">${esc(text || 'Ton portefeuille a été débité. Ta recharge est en cours de traitement. Cette page se mettra à jour automatiquement dès que la livraison sera confirmée.')}</p>${fiche('load', 'Pack commandé')}<button type="button" class="nbo-pay" id="nboOrders">Voir mes commandes</button></div>`;
      $('nboOrders').onclick = () => { close(); document.querySelector('.navitem[data-tab="orders"]')?.click(); };
      const again = $('nboAgain');
      if (again) again.onclick = () => { close(); openOrder({ auth, service, getBalance, onPaid, onAddFunds }); };
    };
    view('pending');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    (async () => {
      const started = Date.now();
      while (Date.now() - started < FF_POLL_MAX_MS) {
        await new Promise(r => setTimeout(r, FF_POLL_MS));
        if (!root.isConnected) return; // page fermée : le suivi reste dans « Mes commandes »
        let status = '';
        try { status = ((await api(auth, '/api/orders?limit=20')).data?.items || []).find(o => o.id === orderId)?.status || ''; }
        catch { continue; }
        if (DELIVERED.has(status)) { view('received'); try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); } return; }
        if (FAILED.has(status)) {
          view('failed', status === 'refunded' ? 'La recharge n’a pas pu être livrée. Ton solde a été recrédité automatiquement.' : 'La commande n’a pas abouti. Consulte « Mes commandes ».');
          try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
          return;
        }
      }
      view('pending', 'La livraison prend plus de temps que prévu. Tu peux retrouver le suivi dans « Voir mes commandes ».');
    })();
  }

  // Carte cadeau : « en préparation », puis le code s'affiche dès que la commande est livrée (comme sur Cash Boost).
  function showPrep(order, orderId) {
    // Comme sur Cash Boost : on cache tout le haut de la page (fourchette de prix, packs, EFFACER, prix, avertissement, description).
    // Il ne reste que « Retour aux services », le titre et la carte de suivi.
    root.querySelectorAll('.nbo-in > :not(.nbo-back):not(h1):not(.nbo-card)').forEach(el => { el.hidden = true; });
    $('nboPay').closest('.nbo-card').innerHTML = `<div class="nbo-done" id="nboPrep"><div class="nbo-ready-mark" id="nboPrepIcon"><svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 17.5 24 8l16 9.5v17L24 44 8 34.5z"/><path d="M8 17.5 24 27l16-9.5M24 27v17M17 12l16 9.5"/><path d="m31 29 4 4 7-8"/></svg></div><h2 id="nboPrepTitle">Préparation de ta carte</h2><p class="nbo-sub" id="nboPrepText">Nous préparons actuellement ton code cadeau.</p><div class="nbo-steps" id="nboSteps"><div class="nbo-step done"><span class="nbo-step-dot">✓</span><span class="nbo-step-label">Paiement confirmé</span><span class="nbo-step-detail">Transaction validée</span><span class="nbo-step-state">Terminé</span></div><div class="nbo-step active"><span class="nbo-step-dot"></span><span class="nbo-step-label">Préparation</span><span class="nbo-step-detail">En cours de traitement</span><span class="nbo-step-state">En cours</span></div><div class="nbo-step pending"><span class="nbo-step-dot"></span><span class="nbo-step-label">Code disponible</span><span class="nbo-step-detail">En attente</span><span class="nbo-step-state">En attente</span></div></div><div id="nboCodes"></div></div>`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (orderId) waitForCode(orderId, order);
    else $('nboPrepText').textContent = 'Ta commande est enregistrée. Ton code apparaîtra dans « Mes Gift Codes » dès sa livraison.';
  }

  const setPrep = (title, text) => {
    if ($('nboPrepTitle') && title) $('nboPrepTitle').textContent = title;
    if ($('nboPrepText')) $('nboPrepText').textContent = text;
    const steps = $('nboSteps')?.querySelectorAll('.nbo-step');
    if (steps?.length === 3 && title === 'Ta carte est prête') {
      steps.forEach(step => { step.classList.remove('active','pending'); step.classList.add('done'); const dot = step.querySelector('.nbo-step-dot'); if (dot) dot.textContent = '✓'; const detail = step.querySelector('.nbo-step-detail'); if (detail) detail.textContent = 'Terminé'; const state = step.querySelector('.nbo-step-state'); if (state) state.textContent = 'Terminé'; });
      if ($('nboPrepIcon')) $('nboPrepIcon').innerHTML = '<svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="18"/><path d="m15 24 6 6 13-14"/></svg>';
    } else if (steps?.length === 3 && title === 'Commande non livrée') {
      steps[1].classList.remove('active'); steps[1].classList.add('pending');
      if ($('nboPrepIcon')) $('nboPrepIcon').textContent = '!';
    }
  };

  async function waitForCode(orderId, order) {
    for (let i = 0; i < POLL_MAX; i++) {
      await new Promise(r => setTimeout(r, POLL_MS));
      if (!root.isConnected) return; // page fermée : le code restera dans « Mes Gift Codes »
      let status = '';
      try {
        const r = await api(auth, '/api/orders?limit=20');
        status = (r.data?.items || []).find(o => o.id === orderId)?.status || '';
      } catch { continue; }
      if (DELIVERED.has(status)) return showCode(orderId, order);
      if (FAILED.has(status)) {
        setPrep('Commande non livrée', status === 'refunded' ? 'La carte n’a pas pu être livrée. Ton solde a été recrédité automatiquement.' : 'La commande n’a pas abouti. Consulte « Mes commandes ».');
        try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
        return;
      }
    }
    setPrep('', 'La livraison prend plus de temps que prévu. Pas d’inquiétude : ton code apparaîtra dans « Mes Gift Codes » dès sa livraison.');
  }

  async function showCode(orderId, order) {
    let entries = [], deliveredAt = '';
    try {
      const r = await api(auth, '/api/gift-codes');
      const items = r.data?.items || [];
      const latest = [...items].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
      const mine = items.find(g => g.order_id === orderId) || (items.every(g => !g.order_id) ? latest : null);
      entries = (Array.isArray(mine?.codes) ? mine.codes : []).map(c => String(typeof c === 'string' ? c : (c?.code || c?.pin || JSON.stringify(c))));
      deliveredAt = mine?.created_at || ''; // même date que celle affichée dans « Mes Gift Codes »
    } catch (error) { console.warn('Lecture du code échouée :', error); }
    try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
    if (!$('nboPrep')) return;
    if (!entries.length) { setPrep('Ta carte est livrée', 'Retrouve ton code dans « Mes Gift Codes ».'); return; }
    setPrep('Ta carte est prête', 'Ton code cadeau a été livré avec succès. Tu peux maintenant le récupérer.');
    const codeMarkup = entries.map((c, i) => `<div class="nbo-code-value">${esc(c)}</div><button type="button" class="nbo-copy" data-copy="${i}">▢ &nbsp; COPIER MON CODE</button>`).join('');
    $('nboCodes').innerHTML = `<div class="nbo-gift-ready"><div class="nbo-code-card"><div class="nbo-code-head">${esc(service.name.toUpperCase())} · USA</div><div style="font-size:30px;font-weight:850;text-align:center;padding:12px 0">${esc((curPack()?.label || '').match(/[0-9]+(?:\.[0-9]+)?\s*USD/i)?.[0] || curPack()?.label || '')}</div><div style="height:1px;background:#273449"></div><small style="color:#aeb4c2;font-weight:700">TON CODE CADEAU</small>${codeMarkup}</div><div class="nbo-delivery-row"><span>Service</span><strong>${esc(service.name)}</strong></div><div class="nbo-delivery-row"><span>Montant payé</span><strong>${esc(htg(order.amount))}</strong></div><div class="nbo-delivery-row"><span>Statut</span><strong class="success">Livrée</strong></div><button type="button" class="nbo-finish" id="nboFinish">TERMINER</button><p class="nbo-note">Ton code reste accessible dans « Mes Gift Codes ».</p></div>`;
    $('nboFinish').onclick = close;
    $('nboCodes').onclick = async e => {
      const b = e.target.closest('[data-copy]');
      if (!b) return;
      try { await navigator.clipboard.writeText(entries[Number(b.dataset.copy)]); b.textContent = 'Copié'; }
      catch { b.textContent = 'Copie impossible'; }
    };
  }

  async function pay() {
    if (busy || packs === null) return;
    const target = isGift ? '' : (needsId ? cleanId() : $('nboTarget').value.trim()), n = price(), pk = curPack();
    if (packMode && !pk) return msg('Choisis un pack.');
    if (!Number.isFinite(n) || n <= 0) return msg('Montant invalide (2 décimales maximum).');
    const accountName = needsName ? $('nboName').value.trim() : '';
    if (needsName && !accountName) return msg('Nom sur le compte requis.');
    if (!isGift && !target) return msg(`${cfg.label} requis.`);
    if (needsId && ffState === 'load') return msg('Vérification du compte en cours. Patiente un instant.');
    if (needsId && bsChecked !== target) return msg('Vérifie ton ID joueur avant de payer.');
    const bal = getBalance();
    if (bal != null && n > bal) return msg('Solde insuffisant. Ajoute des fonds dans ton portefeuille.');
    if (!conf) { warn = true; msg(needsId ? '⚠ Coche la case de confirmation avant d’acheter.' : ''); paint(); try { navigator.vibrate?.(60); } catch { /* sans effet */ } $('nboConfBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    busy = true; msg(''); paint();
    try {
      const pre = await ensurePin(auth);
      if (pre !== null) return msg(pre);
      const a = await authorizePurchase(auth, `${pk ? `${service.name} · ${pk.label}` : service.name} · ${htg(n)}`);
      if (a.error !== undefined) return msg(a.error);
      // Même requête rejouée = même request_id (idempotence côté serveur) ; nouvelle saisie = nouvel identifiant.
      const key = `${service.code}|${pk ? `pack:${pk.code}` : amount}|${target}|${accountName}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const body = { request_id: reqId, service_code: service.code, target: isGift ? {} : (needsId ? { player_id: target } : { account: target, ...(needsName ? { account_name: accountName } : {}) }), pin_authorization: a.authorization };
      if (pk) body.pack_code = pk.code; else body.amount_htg = amount;
      const buy = await api(auth, '/api/purchase', { method: 'POST', body });
      if (!buy.data?.ok) {
        // Vérification expirée côté serveur (30 min) → on revérifie l'ID automatiquement.
        if (needsId && buy.data?.status === 'id_not_verified') {
          reqId = null; bsChecked = ''; ffState = ''; conf = false; warn = false; $('nboConf').checked = false;
          ffCheck();
          return msg('Vérification expirée : on revérifie ton ID. Coche la confirmation puis reclique sur Acheter.');
        }
        return msg(msgOf(buy.data?.status));
      }
      reqId = null;
      const done = { amount: n, target, balance: buy.data.balance_usd, pack: pk?.label || '' };
      if (isGift) showPrep(done, buy.data.order_id); else if (needsId) showFFDelivery(done, buy.data.order_id); else showDone(done);
      try { await onPaid(); } catch (e) { console.warn('Rafraîchissement du compte échoué :', e); }
    } catch (error) {
      console.error('Commande Nova Boost :', error);
      msg(messageFor('server_error'));
    } finally {
      busy = false;
      if ($('nboPay')) paint();
    }
  }

  $('nboBack').onclick = close;
  if ($('nboClear')) $('nboClear').onclick = () => { packCode = ''; msg(''); paint(); };
  $('nboAdd').onclick = () => { close(); onAddFunds(); };
  $('nboPacks').onclick = e => {
    const p = e.target.closest('[data-pack]');
    if (p && !p.disabled) { packCode = p.dataset.pack; msg(''); paint(); return; }
    const b = e.target.closest('[data-amt]');
    if (!b) return;
    amount = b.dataset.amt; $('nboAmount').value = amount; msg(''); paint();
  };
  $('nboAmount').addEventListener('input', e => { amount = e.target.value.trim().replace(',', '.'); msg(''); paint(); });
  $('nboConf').addEventListener('change', e => { conf = e.target.checked; warn = false; if (needsId) msg(''); paint(); });
  $('nboName')?.addEventListener('input', () => msg(''));
  if (!isGift) $('nboTarget').addEventListener('input', () => {
    msg('');
    if (needsId) {
      // Nouvelle saisie : annule la vérification précédente et relance automatiquement dès que l'ID est complet.
      clearTimeout(ffTimer); ffSeq++;
      bsChecked = ''; ffState = ''; ffMsg = ''; ffName = ''; ffRetry = false; conf = false; warn = false; $('nboConf').checked = false;
      if ((isFF ? FF_ID_RE : BS_ID_RE).test(cleanId())) ffTimer = setTimeout(ffCheck, 600);
      paint();
    }
  });
  if (needsId) $('nboConfBox').hidden = true;
  $('nboPay').onclick = pay;
  paint();
  loadPacks();
}
