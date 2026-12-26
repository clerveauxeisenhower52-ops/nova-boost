// Changer le mot de passe depuis Mon compte (Neon Auth : auth.changePassword).
// La ligne « Changer le mot de passe » affichait seulement un message provisoire (attribut data-info).
// On intercepte son clic avant l'ancien gestionnaire et on ouvre un vrai formulaire.
import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { askForm } from './live.js';

// Neon Auth ne gère pas encore le changement d'adresse e-mail : on masque la ligne « Modifier l'e-mail »
// de Mon compte (son texte provisoire contient « adresse e-mail »).
if (typeof document !== 'undefined' && !document.getElementById('nb-hide-email-row')) {
  const st = document.createElement('style');
  st.id = 'nb-hide-email-row';
  st.textContent = '.account-row[data-info*="adresse e"]{display:none!important}';
  document.head.append(st);
}

let client;
const authClient = () => client || (client = createAuthClient(AUTH_BASE_URL));

function tell(message) {
  const box = document.getElementById('appNotice');
  if (box) { box.textContent = message; box.hidden = false; } else window.alert(message);
}

function errorFr(error) {
  const text = String(error?.message || error?.code || '');
  if (/invalid password|incorrect|wrong/i.test(text)) return 'Mot de passe actuel incorrect.';
  if (/credential account|no password|not found/i.test(text)) return 'Ce compte utilise la connexion Google : il n’a pas de mot de passe à changer.';
  if (/too short|at least|minimum/i.test(text)) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if (/too long/i.test(text)) return 'Le mot de passe est trop long (128 caractères maximum).';
  if (/too many|rate limit/i.test(text)) return 'Trop de tentatives. Réessaie dans quelques minutes.';
  if (/session|unauthorized|401/i.test(text)) return 'Session expirée. Reconnecte-toi puis réessaie.';
  return 'Impossible de changer le mot de passe pour le moment.';
}

async function changePassword() {
  const auth = authClient();
  let user = null;
  try { user = (await auth.getSession())?.data?.user || null; } catch (_) { /* sans effet */ }
  if (!user) { tell('Connecte-toi pour changer ton mot de passe.'); return; }
  const field = (name, label, autocomplete) => ({ name, label, type: 'password', maxLength: 128, autocomplete });
  const values = await askForm({
    title: 'Changer le mot de passe',
    submit: 'Changer',
    fields: [
      field('old', 'Mot de passe actuel', 'current-password'),
      field('next', 'Nouveau mot de passe', 'new-password'),
      field('next2', 'Confirme le nouveau mot de passe', 'new-password')
    ],
    validate: x => !x.old ? 'Saisis ton mot de passe actuel.'
      : x.next.length < 8 ? 'Le nouveau mot de passe doit contenir au moins 8 caractères.'
      : x.next.length > 128 ? 'Le nouveau mot de passe est trop long (128 caractères maximum).'
      : x.next !== x.next2 ? 'Les deux nouveaux mots de passe ne correspondent pas.'
      : x.next === x.old ? 'Le nouveau mot de passe doit être différent de l’actuel.'
      : ''
  });
  if (!values) return;
  try {
    const result = await auth.changePassword({ currentPassword: values.old, newPassword: values.next });
    if (result?.error) throw result.error;
    tell('Mot de passe modifié.');
  } catch (error) {
    console.error('Changement de mot de passe Cash Boost :', error);
    tell(errorFr(error));
  }
}

if (typeof document !== 'undefined' && !window.__nbPasswordChange) {
  window.__nbPasswordChange = true;
  document.addEventListener('click', e => {
    const row = e.target && e.target.closest ? e.target.closest('.account-row[data-info]') : null;
    if (!row || !/mot de passe/i.test(row.getAttribute('data-info') || '')) return;
    e.preventDefault();
    e.stopPropagation();
    changePassword();
  }, true);
}
