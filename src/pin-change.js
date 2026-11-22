import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { api, messageFor } from './live.js';
import { askPad, closePinScreen, isWeakPin } from './pin-pad.js';

// « Code PIN du portefeuille » (changer le PIN) sur le clavier plein écran, comme sur Cash Boost.
// Le PIN n'est plus tapé dans un champ de formulaire : Chrome ne propose plus de l'enregistrer comme mot de passe.
// main.js branche son ancien formulaire sur #changePinBtn ; on intercepte le clic avant lui (phase de capture)
// pour lancer ce parcours à la place, sans modifier main.js. Hors connexion, le clic est rendu à main.js.

const auth = createAuthClient(AUTH_BASE_URL);
let running = false;
let passthrough = false;

function notify(message) {
  const box = document.getElementById('appNotice');
  if (box) { box.textContent = message; box.hidden = false; }
  else window.alert(message);
}

// Nouveau PIN : saisie puis confirmation. Renvoie le PIN, ou null si annulé.
async function chooseNewPin(currentPin) {
  for (;;) {
    const first = await askPad({
      title: 'Nouveau code PIN',
      sub: 'Choisis ton nouveau code à 4 chiffres.',
      links: [['cancel', 'Annuler']],
      check: p => (isWeakPin(p) ? 'Choisis un code moins évident (pas 1234, pas 1111).'
        : p === currentPin ? 'Choisis un code différent de l’actuel.' : null)
    });
    if (first.link) return null;
    const second = await askPad({
      title: 'Confirme ton code PIN',
      sub: 'Entre-le une deuxième fois.',
      links: [['back', 'Changer le code']],
      check: p => (p === first.pin ? null : 'Les deux codes ne sont pas identiques.')
    });
    if (second.pin) return first.pin;
  }
}

async function changeFlow() {
  let sub = 'Entre ton code actuel pour le modifier.';
  for (;;) {
    const current = await askPad({
      title: 'Code PIN actuel',
      sub,
      links: [['cancel', 'Annuler'], ['forgot', 'PIN oublié ?']]
    });
    if (current.link === 'forgot') {
      closePinScreen();
      const { forgotPin } = await import('./pin-reset-ui.js');
      await forgotPin(auth, notify);
      return;
    }
    if (current.link) { closePinScreen(); return; }

    const next = await chooseNewPin(current.pin);
    if (!next) { closePinScreen(); return; }

    const r = await api(auth, '/api/pin/change', { method: 'POST', body: { old_pin: current.pin, new_pin: next } });
    if (r.data?.ok) { closePinScreen(); notify('PIN modifié.'); return; }
    if (r.data?.status === 'invalid_pin') { sub = 'Code actuel incorrect. Réessaie.'; continue; }
    closePinScreen();
    notify(messageFor(r.data?.status));
    return;
  }
}

document.addEventListener('click', e => {
  const btn = e.target.closest?.('#changePinBtn');
  if (!btn || passthrough) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  if (running) return;
  running = true;
  (async () => {
    try {
      const session = await auth.getSession();
      if (!session?.data?.user) { passthrough = true; btn.click(); passthrough = false; return; }
      await changeFlow();
    } catch (error) {
      console.error('Changement de PIN :', error);
      closePinScreen();
      notify(messageFor('server_error'));
    } finally {
      running = false;
    }
  })();
}, true);
