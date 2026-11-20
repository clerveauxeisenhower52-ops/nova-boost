import { createAuthClient } from '@neon/neon-js/auth';

const auth = createAuthClient('https://ep-wild-cloud-bbwlwj1l.neonauth.c-15.us-east-1.aws.neon.tech/nova_boost/auth');
const modal = document.getElementById('modal');
const title = document.getElementById('modalTitle');
const description = document.getElementById('modalText');
const form = document.getElementById('authForm');
const notice = document.getElementById('authNotice');
const submit = document.getElementById('authSubmit');
const nameField = document.getElementById('nameField');
const staticNotice = document.querySelector('.dialog > .notice');
const actionButtons = document.querySelectorAll('.actions .btn');

let mode = 'login';
let currentUser = null;

function showMessage(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle('error', isError);
  notice.hidden = false;
}

function setMode(next) {
  mode = next;
  const isAccount = mode === 'account';
  title.textContent = isAccount ? 'Mon compte' : mode === 'signup' ? 'Créer votre compte' : 'Connexion';
  description.textContent = isAccount
    ? `Session active : ${currentUser?.email || 'compte connecté'}`
    : mode === 'signup'
      ? 'Créez votre espace Nova Boost.'
      : 'Connectez-vous à votre espace Nova Boost.';
  nameField.hidden = mode !== 'signup';
  form.hidden = isAccount;
  staticNotice.hidden = isAccount;
  notice.hidden = true;

  if (!isAccount) {
    document.getElementById('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    submit.textContent = mode === 'signup' ? 'Créer mon compte' : 'Se connecter';
  }
}

function openModal(next) {
  setMode(next);
  modal.classList.add('open');
}

function closeModal() {
  modal.classList.remove('open');
}

function renderAuthState(user) {
  currentUser = user || null;

  if (actionButtons.length < 2) return;

  if (currentUser) {
    actionButtons[0].textContent = 'Mon compte';
    actionButtons[0].onclick = () => openModal('account');
    actionButtons[1].textContent = 'Déconnexion';
    actionButtons[1].onclick = signOut;
  } else {
    actionButtons[0].textContent = 'Connexion';
    actionButtons[0].onclick = () => openModal('login');
    actionButtons[1].textContent = 'Créer un compte';
    actionButtons[1].onclick = () => openModal('signup');
  }
}

async function signOut() {
  const button = actionButtons[1];
  button.disabled = true;
  try {
    const { error } = await auth.signOut();
    if (error) throw new Error(error.message || 'Déconnexion impossible.');
    renderAuthState(null);
    closeModal();
  } catch (err) {
    openModal('account');
    showMessage(err.message || 'Une erreur est survenue.', true);
  } finally {
    button.disabled = false;
  }
}

window.openModal = openModal;
window.closeModal = closeModal;

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeModal();
});

modal.addEventListener('click', event => {
  if (event.target === modal) closeModal();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  submit.textContent = 'Veuillez patienter…';
  notice.hidden = true;

  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;

  try {
    const result = mode === 'signup'
      ? await auth.signUp.email({
          email,
          password,
          name: document.getElementById('fullName').value.trim()
        })
      : await auth.signIn.email({ email, password });

    if (result.error) throw new Error(result.error.message || 'Authentification impossible.');

    let user = result.data?.user || null;
    if (!user) {
      const sessionResult = await auth.getSession();
      if (!sessionResult.error) user = sessionResult.data?.user || null;
    }

    if (user) renderAuthState(user);

    showMessage(mode === 'signup'
      ? 'Compte créé. Bienvenue sur Nova Boost !'
      : 'Connexion réussie. Bienvenue !');

    window.setTimeout(closeModal, 1100);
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
    if (error) throw error;
    renderAuthState(data?.user || null);
  } catch (err) {
    console.error('Impossible de restaurer la session Nova Boost :', err);
    renderAuthState(null);
  }
})();
