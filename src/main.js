import { createAuthClient } from '@neon/neon-js/auth';

const auth = createAuthClient('https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth');
const modal = document.getElementById('modal');
const title = document.getElementById('modalTitle');
const description = document.getElementById('modalText');
const form = document.getElementById('authForm');
const notice = document.getElementById('authNotice');
const submit = document.getElementById('authSubmit');
const nameField = document.getElementById('nameField');
let mode = 'login';

function showMessage(message, isError=false) {
  notice.textContent = message;
  notice.classList.toggle('error', isError);
  notice.hidden = false;
}
function setMode(next) {
  mode = next;
  title.textContent = mode === 'signup' ? 'Créer votre compte' : 'Connexion';
  description.textContent = mode === 'signup' ? 'Créez votre espace Nova Boost.' : 'Connectez-vous à votre espace Nova Boost.';
  nameField.hidden = mode !== 'signup';
  document.getElementById('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  submit.textContent = mode === 'signup' ? 'Créer mon compte' : 'Se connecter';
  notice.hidden = true;
}
window.openModal = (next) => { setMode(next); modal.classList.add('open'); };
window.closeModal = () => modal.classList.remove('open');
document.addEventListener('keydown', e => { if (e.key === 'Escape') window.closeModal(); });
modal.addEventListener('click', e => { if (e.target === modal) window.closeModal(); });

form.addEventListener('submit', async e => {
  e.preventDefault();
  submit.disabled = true;
  submit.textContent = 'Veuillez patienter…';
  notice.hidden = true;
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  try {
    const result = mode === 'signup'
      ? await auth.signUp.email({ email, password, name: document.getElementById('fullName').value.trim() })
      : await auth.signIn.email({ email, password });
    if (result.error) throw new Error(result.error.message || 'Authentification impossible.');
    showMessage(mode === 'signup' ? 'Compte créé. Bienvenue sur Nova Boost !' : 'Connexion réussie. Bienvenue !');
    setTimeout(() => window.closeModal(), 1100);
  } catch (err) {
    showMessage(err.message || 'Une erreur est survenue.', true);
  } finally {
    submit.disabled = false;
    submit.textContent = mode === 'signup' ? 'Créer mon compte' : 'Se connecter';
  }
});

(async () => {
  try {
    const { data, error } = await auth.getSession();
    if (!error && data?.user) {
      const buttons = document.querySelectorAll('.actions .btn');
      if (buttons.length >= 2) {
        buttons[0].textContent = 'Mon compte';
        buttons[0].onclick = () => showMessage('Connecté avec ' + data.user.email);
        buttons[1].textContent = 'Déconnexion';
        buttons[1].onclick = async () => {
          const out = await auth.signOut();
          if (!out.error) location.reload();
        };
      }
    }
  } catch { /* Auth availability is checked again when the user submits the form. */ }
})();
