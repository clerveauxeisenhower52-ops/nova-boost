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

// Icônes Free Fire : Booyah Pass, abonnement mensuel (M) et hebdomadaire (W).
// Les packs de diamants conservent leur icône diamant.
const FF_PACK_IMAGES = {
  booyah: '/anxx3DL4ZRjk2Ey9UCq4rl7WxnaROmJYp1EILoPvB8zS2cZs.png',
  month: '/anxx3DL4ZRjkWP0muEBVRYVAeKTW64sXHNUkG3JpF2Bgjnq8.png',
  week: '/anxx3DL4ZRjkYnCEOU8H7Z5TRSstwFCKNGv8idOmfWx4A10o.png',
  weekLite: 'data:image/webp;base64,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'
};
const ffLabel = l => {
  const label = String(l ?? '');
  const image = /booyah\s*pass/i.test(label) ? FF_PACK_IMAGES.booyah
    : /abonnement\s*(?:du\s*)?mois|mensuel|monthly|\bmonth\b/i.test(label) ? FF_PACK_IMAGES.month
    : /abonnement\s*(?:de\s*)?semaine.*lite|\bweek\b.*lite/i.test(label) ? FF_PACK_IMAGES.weekLite
    : /abonnement\s*(?:de\s*)?semaine|hebdomadaire|weekly|\bweek\b/i.test(label) ? FF_PACK_IMAGES.week
    : '';
  if (image) {
    const iconClass = /lite/i.test(label) ? ' nbo-ff-pack-icon--lite' : '';
    return `<span class="nbo-ff-pack"><img class="nbo-ff-pack-icon${iconClass}" src="${image}" alt="" aria-hidden="true"><span>${esc(label)}</span></span>`;
  }
  const m = /^\s*(\d+)\s*(?:💎|diamants?)\s*$/iu.exec(label);
  return m ? `<span class="nbo-gem" aria-hidden="true">💎</span>${esc(m[1])}` : esc(label);
};

const CSS = `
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
.nbo-ff-pack{display:inline-flex;align-items:center;gap:7px;white-space:nowrap;min-width:0}.nbo-ff-pack-icon{display:block;width:34px;height:34px;flex:0 0 34px;object-fit:contain;border-radius:5px}.nbo-ff-pack-icon--lite{width:42px;height:28px;flex:0 0 42px;object-fit:contain;border-radius:4px}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon){display:inline-flex;align-items:center;justify-content:flex-start;gap:7px;flex:0 0 auto;width:fit-content;max-width:100%;min-height:44px;padding:4px 10px;text-align:left}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon) > span{display:inline-flex;align-items:center;min-width:0}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon--lite){flex:0 0 auto;width:fit-content;max-width:100%;padding:4px 10px}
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
.nbo .nbo-packs.grid .nbo-pack{padding:5px 12px}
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

  const title = isGift ? esc(service.name) : isEu ? 'Free Fire Europe' : isMena ? 'Free Fire MENA' : isFF ? 'Free Fire Automatique' : `Recharger ${esc(service.name)}`;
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
        ? `<label class="nbo-field"><span>${esc(targetLabel)}</span><div class="nbo-ffin"><input id="nboTarget" type="text" inputmode="numeric" maxlength="${idMax}" autocomplete="off" placeholder="ID"><span class="nbo-ffdot" id="nboFFDot"></span></div><p class="nbo-help">Vérification ID automatique requise pour ${isEu ? 'Free Fire Europe' : isMena ? 'Free Fire MENA' : isFF ? 'Free Fire Automatique' : esc(gameName)}.</p>${isFF ? `<p class="nbo-help">Réservé aux comptes du serveur ${isEu ? 'Europe' : isMena ? 'Moyen-Orient et Afrique du Nord (MENA)' : 'Nord-Amérique (NA)'}.</p>` : ''}${isPUBG ? '<p class="nbo-help">Réservé aux comptes PUBG Mobile version Global.</p>' : ''}</label><div id="nboFFV"></div>`
        : !isGift ? `<label class="nbo-field"><span>${esc(cfg.label)}</span><input id="nboTarget" type="${cfg.mode}" maxlength="120" autocomplete="off" placeholder="${esc(cfg.placeholder)}"><p class="nbo-help">${esc(cfg.help)}</p></label>` : ''}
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
      box.innerHTML = packs.map(p => { const appleLabel = String(p.label).match(/(\d+(?:\.\d+)?\s*USD)/i)?.[1] || p.label; const stockLabel = p.unavailable ? 'Indisponible' : Number.isInteger(p.stock) ? (p.stock < 1 ? 'Rupture de stock' : `${p.stock} en stock`) : 'Stock indisponible'; const blocked = p.unavailable || (stocked && (!Number.isInteger(p.stock) || p.stock < 1)); const labelHtml = isFF ? ffLabel(p.label) : esc(isApple || isNetflix || isNintendo || isPSN || isXbox ? appleLabel : p.label); return `<div class="nbo-pack-wrap"><button type="button" class="nbo-pack${packCode === p.code ? ' sel' : ''}" data-pack="${esc(p.code)}" aria-label="${esc(p.label)}" ${blocked ? 'disabled' : ''}><span>${labelHtml}</span><small>${esc(htg(p.price_htg))}</small></button>${stocked || p.unavailable ? `<span class="nbo-stock">${stockLabel}</span>` : ''}</div>`; }).join('');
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
      const key = `${service.code}|${pk ? `pack:${pk.code}` : amount}|${target}`;
      if (!reqId || reqKey !== key) { reqId = crypto.randomUUID(); reqKey = key; }
      const body = { request_id: reqId, service_code: service.code, target: isGift ? {} : (needsId ? { player_id: target } : { account: target }), pin_authorization: a.authorization };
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
