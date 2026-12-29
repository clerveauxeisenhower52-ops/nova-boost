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
.nbo-ff-pack{display:inline-flex;align-items:center;gap:7px;white-space:nowrap;min-width:0}.nbo-ff-pack-icon{display:block;width:34px;height:34px;flex:0 0 34px;object-fit:contain;border-radius:5px}.nbo-ff-pack-icon--lite{width:32px;height:32px;flex-basis:32px}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon){display:inline-flex;align-items:center;justify-content:flex-start;gap:7px;flex:0 0 auto;width:fit-content;max-width:100%;min-height:44px;padding:4px 10px;text-align:left}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon) > span{display:inline-flex;align-items:center;min-width:0}.nbo-packs.grid .nbo-pack:has(.nbo-ff-pack-icon--lite){flex:0 0 auto;width:fit-content;max-width:100%;padding:4px 10px}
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
