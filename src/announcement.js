// Annonces du site : bannière sous l'en-tête tant qu'une annonce n'est pas lue, et pastille de notifications non lues
// sur la cloche.
//
// Une annonce est une ligne de user_notifications dont kind = 'announcement' (une ligne par compte, voir docs/annonces.md).
// Les autres notifications (commande terminée, dépôt, USDT envoyés…) ne font apparaître que la pastille de la cloche,
// jamais la bannière.
//
// Module autonome (comme legal-links.js), chargé par settings.js. Il lit GET /api/notifications avec le dernier client
// d'authentification utilisé par le site (apiAuto, voir live.js) ; sans session il n'affiche rien. Il n'écrit qu'au toucher
// de « Fermer » : POST /api/notifications/read avec l'id de l'annonce.
// Le texte vient de la base : il est inséré avec textContent, jamais avec innerHTML.
import { apiAuto } from './live.js';

const KIND = 'announcement';
const POLL_MS = 120000;      // relecture toutes les 2 min tant que la page est visible
const THROTTLE_MS = 15000;   // au plus une relecture automatique toutes les 15 s
const MAX_BADGE = 9;
const MAX_CLOSE = 10;        // annonces marquées lues d'un coup à la fermeture

let wrap = null, titleEl = null, textEl = null;
let shownIds = [], shownKey = '';
let busy = false, again = false, lastOk = 0, timer = 0;

function injectStyle() {
  if (document.getElementById('nb-ann-style')) return;
  const st = document.createElement('style');
  st.id = 'nb-ann-style';
  st.textContent = `
.nb-ann-wrap{width:min(100%,900px);margin:0 auto;padding:14px 22px 0;box-sizing:border-box}
@media(max-width:520px){.nb-ann-wrap{padding:14px 23px 0}}
.nb-ann-wrap[hidden],html.nbo-open .nb-ann-wrap,body.nbo-open .nb-ann-wrap{display:none}
.nb-ann{display:grid;gap:6px;padding:16px 18px;border-radius:20px;border:1px solid #2b426d;background:linear-gradient(145deg,#12203d,#0f172b);box-shadow:0 8px 24px rgba(0,0,0,.35);animation:nbAnnIn .25s ease-out}
.nb-ann-title{font-size:17px;line-height:1.3;color:#f8f8fb}
.nb-ann-text{margin:0;font-size:14px;line-height:1.5;color:#aeb4c2}
.nb-ann-close{justify-self:end;margin-top:6px;padding:9px 18px;border-radius:14px;border:1px solid #2d4a79;background:#17284a;color:#f8f8fb;font-weight:700;font-size:14px}
@keyframes nbAnnIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.nb-ann{animation:none}}
#notificationBtn{position:relative}
.nb-ann-badge{position:absolute;top:-3px;right:-3px;min-width:19px;height:19px;padding:0 5px;box-sizing:border-box;border-radius:10px;border:2px solid #08090d;background:#ed718e;color:#fff;font:800 11px/15px Inter,system-ui,sans-serif;text-align:center}
`;
  document.head.append(st);
}

function buildBanner() {
  const app = document.getElementById('app');
  if (!app || document.getElementById('nbAnnouncement')) return;
  wrap = document.createElement('div');
  wrap.id = 'nbAnnouncement';
  wrap.className = 'nb-ann-wrap';
  wrap.hidden = true;
  const card = document.createElement('section');
  card.className = 'nb-ann';
  card.setAttribute('aria-label', 'Annonce');
  titleEl = document.createElement('strong');
  titleEl.className = 'nb-ann-title';
  textEl = document.createElement('p');
  textEl.className = 'nb-ann-text';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'nb-ann-close';
  close.textContent = 'Fermer';
  close.addEventListener('click', dismiss);
  card.append(titleEl, textEl, close);
  wrap.append(card);
  app.before(wrap); // hors de #app : la page n'est pas redessinée quand on change d'onglet
}

function setBadge(count) {
  const btn = document.getElementById('notificationBtn');
  if (!btn) return;
  let badge = btn.querySelector('.nb-ann-badge');
  if (!count) {
    badge?.remove();
    btn.setAttribute('aria-label', 'Notifications');
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'nb-ann-badge';
    badge.setAttribute('aria-hidden', 'true');
    btn.append(badge);
  }
  badge.textContent = count > MAX_BADGE ? `${MAX_BADGE}+` : String(count);
  btn.setAttribute('aria-label', `Notifications, ${count} non lue${count > 1 ? 's' : ''}`);
}

// list : annonces non lues, la plus récente d'abord. La plus récente s'affiche ; toutes sont marquées lues à la fermeture.
function showAnnouncements(list) {
  if (!wrap) return;
  if (!list.length) {
    wrap.hidden = true;
    shownIds = [];
    shownKey = '';
    return;
  }
  shownIds = list.map(n => n.id);
  const key = `${list[0].id}|${list[0].title}|${list[0].body}`;
  if (key !== shownKey) {
    titleEl.textContent = list[0].title || '';
    textEl.textContent = list[0].body || '';
    textEl.hidden = !list[0].body;
    shownKey = key;
  }
  wrap.hidden = false;
}

async function refresh(force = false) {
  if (!wrap) return;
  if (busy) { again = true; return; }
  if (!force && Date.now() - lastOk < THROTTLE_MS) return;
  busy = true;
  try {
    const r = await apiAuto('/api/notifications');
    if (r.status === 200 && r.data?.ok && Array.isArray(r.data.items)) {
      lastOk = Date.now();
      const unread = r.data.items.filter(n => !n.read_at);
      setBadge(unread.length);
      showAnnouncements(unread.filter(n => n.kind === KIND));
    } else if (r.status === 401) { // pas de session (déconnecté) : rien à afficher
      setBadge(0);
      showAnnouncements([]);
    }
  } catch { /* réseau indisponible : on garde l'affichage actuel, nouvel essai au prochain passage */ }
  finally {
    busy = false;
    if (again) { again = false; schedule(300, true); }
  }
}

function schedule(ms = 600, force = false) {
  clearTimeout(timer);
  timer = setTimeout(() => refresh(force), ms);
}

async function dismiss() {
  const ids = shownIds.slice(0, MAX_CLOSE);
  shownIds = [];
  shownKey = '';
  wrap.hidden = true;
  await Promise.all(ids.map(id => apiAuto('/api/notifications/read', { method: 'POST', body: { id } }).catch(() => null)));
  schedule(200, true);
}

function init() {
  injectStyle();
  buildBanner();
  if (!wrap) return;
  // Connexion, déconnexion, solde relu : main.js réécrit le solde de l'en-tête, ce qui sert de signal pour relire les annonces.
  const balance = document.getElementById('headerBalance');
  if (balance) new MutationObserver(() => schedule(600)).observe(balance, { childList: true, characterData: true, subtree: true });
  // Cloche ou ligne « Notifications » touchée : la liste marque tout comme lu, on met la pastille et la bannière à jour.
  document.addEventListener('click', e => {
    if (e.target?.closest?.('#notificationBtn, #notifBtn')) {
      schedule(1800, true);
      setTimeout(() => refresh(true), 5000);
    }
  }, true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(500); });
  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
  schedule(2500);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
}
