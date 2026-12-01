// Installer le site comme une application (« Ajouter à l'écran d'accueil »), avec l'icône Cash Boost.
// - Ajoute dans la page le lien vers le manifeste (nom, couleurs, icônes) et l'icône pour iPhone.
// - Android (Chrome, Samsung Internet…) : quand le navigateur propose l'installation, un bandeau « Installer »
//   apparaît une fois (puis il revient au plus tôt 7 jours après une fermeture) et ouvre la vraie fenêtre d'installation.
// - iPhone (Safari) et autres navigateurs : les étapes à suivre s'affichent (Partager › Sur l'écran d'accueil…).
// - Ligne « Installer l'application » dans Mon compte, toujours disponible tant que le site n'est pas installé.
// Les icônes PNG sont celles de l'application Cash Boost (cashboost.site), comme l'image de partage du site.
const ICON = 'https://cashboost.site/icon-512-maskable.png?v=20261113-apple-full';
const DISMISS_KEY = 'nb_install_dismissed';
const WEEK = 7 * 24 * 3600 * 1000;

const CSS = `
.nbi-bar{position:fixed;left:12px;right:12px;top:104px;z-index:62;max-width:520px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:12px 12px 12px 14px;border:1px solid #2b3a55;border-radius:18px;background:#111827f7;color:#f8f8fb;box-shadow:0 12px 32px #000a;font:14px/1.35 Inter,system-ui,-apple-system,sans-serif;animation:nbi-in .35s ease both}
.nbi-bar img{width:44px;height:44px;flex:none;border-radius:12px}
.nbi-bar div{flex:1;min-width:0}.nbi-bar strong{display:block;font-size:14px}.nbi-bar small{display:block;color:#aeb4c2;font-size:12px;margin-top:2px}
.nbi-go{flex:none;border:0;border-radius:12px;padding:10px 14px;background:linear-gradient(100deg,#3986f6,#19c6e6);color:#07101d;font:800 13px Inter,system-ui,sans-serif;cursor:pointer}
.nbi-x{flex:none;width:30px;height:30px;border:0;border-radius:50%;background:#ffffff14;color:#cbd2de;font-size:18px;line-height:1;cursor:pointer}
@keyframes nbi-in{from{opacity:0;transform:translateY(-10px)}to{opacity:1;transform:none}}
.nbi-sheet{position:fixed;inset:0;z-index:2000;display:flex;align-items:flex-end;justify-content:center;background:#000b;padding:12px}
.nbi-card{width:min(440px,100%);margin-bottom:max(12px,env(safe-area-inset-bottom));padding:22px 20px 18px;border:1px solid #2b3a55;border-radius:22px;background:#11131b;color:#f8f8fb;font:15px/1.5 Inter,system-ui,-apple-system,sans-serif}
.nbi-card header{display:flex;align-items:center;gap:12px;margin-bottom:14px}.nbi-card header img{width:52px;height:52px;border-radius:14px}
.nbi-card h2{margin:0;font-size:18px}.nbi-card p{margin:0 0 10px;color:#c9d0dc;font-size:14px}
.nbi-card ol{margin:0 0 16px;padding-left:20px}.nbi-card li{margin:0 0 8px;font-size:14px}.nbi-card li b{color:#fff}
.nbi-card button{width:100%;min-height:48px;border:0;border-radius:14px;background:#1f2a40;color:#fff;font:700 15px Inter,system-ui,sans-serif;cursor:pointer}
@media(prefers-reduced-motion:reduce){.nbi-bar{animation:none}}
`;

const ROW_ICON = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M12 7v7M9 11l3 3 3-3M10.5 18.5h3"/></svg>';

let deferred = null;
const ua = () => navigator.userAgent || '';
const isStandalone = () => { try { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { return false; } };
const isIOS = () => /iphone|ipad|ipod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inAppBrowser = () => /FBAN|FBAV|FB_IAB|Instagram|Messenger|Line\/|WhatsApp|TikTok/i.test(ua());

function addHead() {
  const add = (tag, attrs) => {
    const sel = `${tag}[${attrs.rel ? `rel="${attrs.rel}"` : `name="${attrs.name}"`}]`;
    if (document.head.querySelector(sel)) return;
    const el = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.append(el);
  };
  add('link', { rel: 'manifest', href: '/manifest.webmanifest' });
  add('link', { rel: 'apple-touch-icon', href: ICON });
  add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' });
  add('meta', { name: 'mobile-web-app-capable', content: 'yes' });
  add('meta', { name: 'apple-mobile-web-app-title', content: 'Cash Boost' });
  add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' });
}

function steps() {
  if (inAppBrowser()) return ['Touche <b>⋮</b> (ou <b>···</b>) en haut de l’écran.', 'Choisis <b>Ouvrir dans le navigateur</b> (Chrome ou Safari).', 'Reviens dans <b>Mon compte</b> et touche <b>Installer l’application</b>.'];
  if (isIOS()) return ['Ouvre le site dans <b>Safari</b>.', 'Touche le bouton <b>Partager</b> (le carré avec une flèche vers le haut).', 'Choisis <b>Sur l’écran d’accueil</b>, puis <b>Ajouter</b>.'];
  return ['Touche <b>⋮</b> en haut à droite de Chrome.', 'Choisis <b>Installer l’application</b> ou <b>Ajouter à l’écran d’accueil</b>.', 'Confirme : l’icône Cash Boost apparaît sur ton écran d’accueil.'];
}

function sheet(title, html) {
  document.querySelector('.nbi-sheet')?.remove();
  const s = document.createElement('div');
  s.className = 'nbi-sheet';
  s.setAttribute('role', 'dialog');
  s.setAttribute('aria-modal', 'true');
  s.innerHTML = `<div class="nbi-card"><header><img src="${ICON}" alt=""><h2>${title}</h2></header>${html}<button type="button">Compris</button></div>`;
  const close = () => s.remove();
  s.querySelector('button').onclick = close;
  s.addEventListener('click', e => { if (e.target === s) close(); });
  document.body.append(s);
}

async function install() {
  hideBar();
  if (isStandalone()) { sheet('Déjà installée', '<p>Tu utilises déjà l’application Cash Boost. Retrouve-la sur ton écran d’accueil.</p>'); return; }
  if (deferred) {
    const e = deferred; deferred = null;
    try { await e.prompt(); await e.userChoice; } catch { /* sans effet */ }
    refreshRow();
    return;
  }
  sheet('Installer Cash Boost', `<p>Ajoute Cash Boost sur ton écran d’accueil pour l’ouvrir en un geste, comme une application.</p><ol>${steps().map(s => `<li>${s}</li>`).join('')}</ol>`);
}

function hideBar() { document.querySelector('.nbi-bar')?.remove(); }
function dismissedRecently() { try { return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < WEEK; } catch { return false; } }

let barTimer = 0;
function scheduleBar() {
  // Après l'écran de démarrage et la bannière de fêtes, et seulement si l'installation est vraiment possible.
  clearTimeout(barTimer);
  barTimer = setTimeout(() => {
    if (isStandalone() || dismissedRecently() || document.querySelector('.nbi-bar')) return;
    if (!deferred && !(isIOS() && !inAppBrowser())) return;
    const bar = document.createElement('div');
    bar.className = 'nbi-bar';
    bar.setAttribute('role', 'status');
    bar.innerHTML = `<img src="${ICON}" alt=""><div><strong>Installe Cash Boost</strong><small>Sur ton écran d’accueil, comme une appli.</small></div><button type="button" class="nbi-go">Installer</button><button type="button" class="nbi-x" aria-label="Fermer">×</button>`;
    bar.querySelector('.nbi-go').onclick = install;
    bar.querySelector('.nbi-x').onclick = () => { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* sans effet */ } hideBar(); };
    document.body.append(bar);
  }, 9000);
}

// Ligne « Installer l'application » dans Mon compte (la page est redessinée à chaque ouverture).
function refreshRow() {
  const page = document.querySelector('.account-page');
  const old = document.getElementById('nbInstallRow');
  if (!page || isStandalone()) { old?.remove(); return; }
  if (old) return;
  const ref = page.querySelector('.account-row[data-go="referral"]') || page.querySelector('#notifBtn');
  if (!ref) return;
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'account-row';
  row.id = 'nbInstallRow';
  row.innerHTML = `<span class="account-row-icon blue">${ROW_ICON}</span><span class="account-row-copy"><strong>Installer l’application</strong><small>Ajouter Cash Boost à l’écran d’accueil</small></span><span class="account-row-arrow" aria-hidden="true">›</span>`;
  row.addEventListener('click', install);
  ref.before(row);
}

function start() {
  if (document.getElementById('nbi-style')) return;
  const st = document.createElement('style');
  st.id = 'nbi-style';
  st.textContent = CSS;
  document.head.append(st);
  addHead();
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; scheduleBar(); });
  window.addEventListener('appinstalled', () => { deferred = null; hideBar(); refreshRow(); });
  scheduleBar();
  new MutationObserver(refreshRow).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
  refreshRow();
}

if (typeof document !== 'undefined') {
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
}
