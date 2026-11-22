import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { api } from './live.js';
import { createPinFlow } from './pin-pad.js';
import './app-notice.js';
import './pin-fields.js';
import './pin-change.js';

// Comme sur Cash Boost : un compte connecté sans PIN doit en créer un tout de suite (écran plein écran).
// Ce module surveille la session de son côté, sans toucher à main.js.

const auth = createAuthClient(AUTH_BASE_URL);
let busy = false;
let doneFor = null;

async function check() {
  if (busy || document.visibilityState !== 'visible') return;
  busy = true;
  try {
    const session = await auth.getSession();
    const uid = session?.data?.user?.id || null;
    if (!uid) { doneFor = null; return; }
    if (doneFor === uid) return;
    const status = await api(auth, '/api/pin/status');
    if (!status.data?.ok) return; // on réessaie au prochain passage
    if (status.data.configured) { doneFor = uid; return; }
    const result = await createPinFlow(auth);
    if (result.logout) {
      doneFor = null;
      try { await auth.signOut(); } catch (error) { console.error('Déconnexion impossible :', error); }
      window.location.reload();
      return;
    }
    doneFor = uid;
  } catch (error) {
    console.warn('Contrôle du PIN indisponible :', error);
  } finally {
    busy = false;
  }
}

check();
window.setInterval(check, 5000);
window.addEventListener('focus', check);
document.addEventListener('visibilitychange', check);
