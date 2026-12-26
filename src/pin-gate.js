import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { api, messageFor } from './live.js';
import { askPad, closePinScreen, createPinFlow } from './pin-pad.js';
import './app-notice.js';
import './pin-fields.js';
import './pin-change.js';

// Comme sur Cash Boost (pin.js) :
// - un compte connecté sans PIN doit en créer un tout de suite ;
// - un compte avec PIN doit le saisir à l'ouverture de l'app, et de nouveau après 5 minutes d'absence.
// Un simple rafraîchissement de la page ne redemande pas le code (sessionStorage, propre à l'onglet).
// La vérification se fait côté serveur (/api/pin/verify, action « unlock » : aucune autorisation d'achat n'est créée).
// Ce module surveille la session de son côté, sans toucher à main.js.

const IDLE_LOCK_MS = 5 * 60 * 1000;
const RETRY_MS = 30000;
const UK = 'nova_pin_unlocked';
const HK = 'nova_pin_hidden_at';

const auth = createAuthClient(AUTH_BASE_URL);
let busy = false;
let unlockedFor = null;
let failUntil = 0;
let hiddenAt = 0;

const notify = message => {
  const box = document.getElementById('appNotice');
  if (box) { box.textContent = message; box.hidden = false; }
};

function markUnlocked(uid) {
  unlockedFor = uid;
  try { sessionStorage.setItem(UK, uid); sessionStorage.removeItem(HK); } catch { /* stockage indisponible */ }
}
function clearUnlocked() {
  unlockedFor = null;
  try { sessionStorage.removeItem(UK); sessionStorage.removeItem(HK); } catch { /* stockage indisponible */ }
}
function isUnlocked(uid) {
  try {
    if (sessionStorage.getItem(UK) !== uid) return false;
    const hidden = Number(sessionStorage.getItem(HK)) || 0;
    if (hidden && Date.now() - hidden > IDLE_LOCK_MS) { clearUnlocked(); return false; }
    sessionStorage.removeItem(HK);
    return true;
  } catch { return false; }
}

// Cache l'appli pendant la vérification, pour ne pas laisser voir les données du compte avant le clavier.
function cover(on) {
  let c = document.getElementById('nbPinCover');
  if (!on) { c?.remove(); return; }
  if (c) return;
  c = document.createElement('div');
  c.id = 'nbPinCover';
  c.style.cssText = 'position:fixed;inset:0;z-index:1999;background:#08090d';
  document.body.append(c);
}

async function logout() {
  clearUnlocked();
  try { await auth.signOut(); } catch (error) { console.error('Déconnexion impossible :', error); }
  window.location.reload();
}

const verifyPin = async p => {
  const r = await api(auth, '/api/pin/verify', { method: 'POST', body: { pin: p, action: 'unlock' } });
  if (r.data?.ok) return null;
  const status = r.data?.status;
  if (status === 'invalid_pin') return 'Code incorrect.';
  if (status === 'locked') return 'Trop d’essais. Réessaie dans 15 minutes.';
  return messageFor(status);
};

// Clavier de déverrouillage. Renvoie 'ok' ou 'logout'.
async function unlockFlow(uid) {
  for (;;) {
    const r = await askPad({
      title: 'Entre ton code PIN',
      sub: 'Entre ton code PIN pour ouvrir Nova Boost.',
      links: [['forgot', 'Code PIN oublié ?'], ['logout', 'Se déconnecter']],
      check: verifyPin
    });
    if (r.pin) { markUnlocked(uid); closePinScreen(); return 'ok'; }
    if (r.link === 'logout') return 'logout';
    if (r.link === 'forgot') {
      // Les fenêtres du parcours « PIN oublié » s'affichent sous le clavier : on le ferme le temps du parcours.
      closePinScreen();
      cover(false);
      const { forgotPin } = await import('./pin-reset-ui.js');
      await forgotPin(auth, notify);
      cover(true);
    }
  }
}

async function check() {
  if (busy || document.visibilityState !== 'visible' || Date.now() < failUntil) return;
  busy = true;
  let covered = false;
  try {
    const session = await auth.getSession();
    const uid = session?.data?.user?.id || null;
    if (!uid) { clearUnlocked(); return; }
    if (unlockedFor === uid) return;
    if (isUnlocked(uid)) { unlockedFor = uid; return; }

    cover(true); covered = true;
    const status = await api(auth, '/api/pin/status');
    if (!status.data?.ok) { failUntil = Date.now() + RETRY_MS; return; } // le serveur protège de toute façon les opérations

    if (!status.data.configured) {
      const created = await createPinFlow(auth);
      if (created.logout) { await logout(); return; }
      markUnlocked(uid);
      return;
    }
    if ((await unlockFlow(uid)) === 'logout') await logout();
  } catch (error) {
    failUntil = Date.now() + RETRY_MS;
    console.warn('Contrôle du PIN indisponible :', error);
  } finally {
    if (covered) cover(false);
    busy = false;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    try { sessionStorage.setItem(HK, String(hiddenAt)); } catch { /* stockage indisponible */ }
    return;
  }
  if (unlockedFor && hiddenAt && Date.now() - hiddenAt > IDLE_LOCK_MS) clearUnlocked();
  else { try { sessionStorage.removeItem(HK); } catch { /* stockage indisponible */ } }
  hiddenAt = 0;
  check();
});
window.addEventListener('online', () => { failUntil = 0; });
window.addEventListener('focus', check);

check();
window.setInterval(check, 5000);
