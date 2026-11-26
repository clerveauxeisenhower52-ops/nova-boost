// Mot de passe oublié, par code (OTP) envoyé par e-mail : Neon Auth.
//  1. Lien « Mot de passe oublié ? » sur la fenêtre de connexion.
//  2. Page /forgot-password : saisie de l'e-mail, envoi du code (auth.forgetPassword.emailOtp).
//  3. Saisie du code reçu + nouveau mot de passe (auth.emailOtp.resetPassword).
//  4. Retour à la connexion, e-mail déjà rempli.
// L'e-mail n'est jamais confirmé comme existant ou non : le message reste le même dans les deux cas.
import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';

const PATH = '/forgot-password';
const RESEND_SECONDS = 60;

let client;
const authClient = () => client || (client = createAuthClient(AUTH_BASE_URL));

const CSS = `
#nb-forgot{position:fixed;inset:0;z-index:100;overflow:auto;background:var(--bg,#08090d);color:var(--white,#f8f8fb);display:flex;align-items:flex-start;justify-content:center;padding:max(24px,env(safe-area-inset-top,0px)) 20px 40px}
#nb-forgot .nbf-card{width:min(430px,100%);margin-top:6vh;background:#12121b;border:1px solid #343443;border-radius:24px;padding:25px}
#nb-forgot h1{margin:14px 0 6px;font-size:24px;line-height:1.2}
#nb-forgot .nbf-sub{margin:0 0 14px;color:var(--muted,#aeb4c2);font-size:14px}
#nb-forgot .nbf-back{background:none;border:0;padding:4px 0;color:#9db5d6;font:inherit;font-size:14px;cursor:pointer}
#nb-forgot .nbf-link{display:block;width:100%;margin-top:10px;background:none;border:0;padding:8px;color:var(--cyan,#19c6e6);font:inherit;font-weight:700;text-align:center;text-decoration:underline;cursor:pointer}
#nb-forgot .nbf-link:disabled{color:var(--muted,#aeb4c2);text-decoration:none;cursor:default}
#nb-forgot form[hidden],#nb-forgot .notice[hidden]{display:none}
#nb-forgot .field input{font-size:16px}
#nb-forgot .nbf-code{letter-spacing:.35em;text-align:center;font-size:22px}
.auth-forgot{display:block;margin:-4px 0 10px auto;padding:4px 2px;background:none;border:0;color:var(--cyan,#19c6e6);font:inherit;font-size:13px;font-weight:700;text-decoration:underline;cursor:pointer}
.auth-forgot[hidden]{display:none}
`;

function errorFr(error) {
  const text = `${error?.code || ''} ${error?.message || ''}`;
  if (/too.?many|rate.?limit/i.test(text)) return 'Trop de tentatives. Demande un nouveau code ou réessaie dans quelques minutes.';
  if (/expired/i.test(text)) return 'Ce code a expiré. Demande un nouveau code.';
  if (/invalid.?otp|invalid.?code|incorrect|user.?not.?found/i.test(text)) return 'Code incorrect. Vérifie le code reçu par e-mail.';
  if (/password.*(short|least|minimum)|too.?short/i.test(text)) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if (/password.*long|too.?long/i.test(text)) return 'Le mot de passe est trop long (128 caractères maximum).';
  if (/invalid.?email/i.test(text)) return 'Adresse e-mail invalide.';
  return 'Impossible de continuer pour le moment. Réessaie dans quelques instants.';
}

async function sendCode(email) {
  const auth = authClient();
  const result = auth.forgetPassword && auth.forgetPassword.emailOtp
    ? await auth.forgetPassword.emailOtp({ email })
    : await auth.emailOtp.sendVerificationOtp({ email, type: 'forget-password' });
  if (result && result.error) throw result.error;
}

let view = null;
let timer = null;

function onPath() {
  return location.pathname.replace(/\/+$/, '') === PATH;
}

function stopTimer() {
  if (timer) { clearInterval(timer); timer = null; }
}

function hide() {
  stopTimer();
  if (view) { view.remove(); view = null; }
}

function leave() {
  // Quitte la page /forgot-password sans recharger.
  if (onPath()) history.replaceState(null, '', '/');
  hide();
}

function goToLogin(email) {
  leave();
  document.querySelector('.navitem[data-tab="account"]')?.click();
  const modal = document.getElementById('modal');
  if (modal && modal.classList.contains('open')) {
    const field = document.getElementById('email');
    if (field) field.value = email;
    const notice = document.getElementById('authNotice');
    if (notice) {
      notice.textContent = 'Mot de passe modifié. Connecte-toi avec ton nouveau mot de passe.';
      notice.classList.remove('error');
      notice.hidden = false;
    }
    document.getElementById('password')?.focus();
  }
}

function show(prefill) {
  if (view) return;
  const root = document.createElement('div');
  root.id = 'nb-forgot';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'nbf-title');
  root.innerHTML = `<div class="nbf-card">
    <button type="button" class="nbf-back" id="nbf-back">← Retour à la connexion</button>
    <h1 id="nbf-title">Mot de passe oublié</h1>
    <p class="nbf-sub" id="nbf-sub">Saisis l’adresse e-mail de ton compte. Nous t’enverrons un code pour créer un nouveau mot de passe.</p>
    <form id="nbf-email-form" novalidate>
      <label class="field">Adresse e-mail<input id="nbf-email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" required></label>
      <div class="notice error" id="nbf-notice-1" role="alert" hidden></div>
      <button class="wide-btn primary" id="nbf-send" type="submit">Envoyer le code</button>
    </form>
    <form id="nbf-reset-form" novalidate hidden>
      <label class="field">Code reçu par e-mail<input id="nbf-code" class="nbf-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required></label>
      <label class="field">Nouveau mot de passe<input id="nbf-pass" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
      <label class="field">Confirme le mot de passe<input id="nbf-pass2" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
      <div class="notice error" id="nbf-notice-2" role="alert" hidden></div>
      <button class="wide-btn primary" id="nbf-reset" type="submit">Changer le mot de passe</button>
      <button type="button" class="nbf-link" id="nbf-resend">Renvoyer le code</button>
      <button type="button" class="nbf-link" id="nbf-change-email">Changer d’adresse e-mail</button>
    </form>
  </div>`;
  document.body.append(root);
  view = root;

  const $ = id => root.querySelector('#' + id);
  const emailForm = $('nbf-email-form'), resetForm = $('nbf-reset-form');
  const emailInput = $('nbf-email'), codeInput = $('nbf-code');
  const sendBtn = $('nbf-send'), resetBtn = $('nbf-reset'), resendBtn = $('nbf-resend');
  let email = '';

  const note = (id, message, isError = true) => {
    const box = $(id);
    box.textContent = message;
    box.classList.toggle('error', isError);
    box.hidden = !message;
  };

  function startCooldown() {
    stopTimer();
    let left = RESEND_SECONDS;
    resendBtn.disabled = true;
    resendBtn.textContent = `Renvoyer le code (${left} s)`;
    timer = setInterval(() => {
      left -= 1;
      if (left <= 0) { stopTimer(); resendBtn.disabled = false; resendBtn.textContent = 'Renvoyer le code'; }
      else resendBtn.textContent = `Renvoyer le code (${left} s)`;
    }, 1000);
  }

  function toResetStep() {
    emailForm.hidden = true;
    resetForm.hidden = false;
    $('nbf-title').textContent = 'Nouveau mot de passe';
    $('nbf-sub').textContent = `Si un compte existe avec ${email}, un code vient d’être envoyé. Saisis-le avec ton nouveau mot de passe. Pense à vérifier les courriers indésirables.`;
    startCooldown();
    codeInput.focus();
  }

  $('nbf-back').addEventListener('click', () => { leave(); document.querySelector('.navitem[data-tab="account"]')?.click(); });
  $('nbf-change-email').addEventListener('click', () => {
    stopTimer();
    resetForm.hidden = true;
    emailForm.hidden = false;
    $('nbf-title').textContent = 'Mot de passe oublié';
    $('nbf-sub').textContent = 'Saisis l’adresse e-mail de ton compte. Nous t’enverrons un code pour créer un nouveau mot de passe.';
    note('nbf-notice-1', '');
    emailInput.focus();
  });

  emailForm.addEventListener('submit', async e => {
    e.preventDefault();
    const value = emailInput.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { note('nbf-notice-1', 'Adresse e-mail invalide.'); return; }
    sendBtn.disabled = true;
    sendBtn.textContent = 'Envoi en cours…';
    note('nbf-notice-1', '');
    try {
      await sendCode(value);
      email = value;
      toResetStep();
    } catch (error) {
      console.error('Mot de passe oublié (envoi du code) :', error);
      note('nbf-notice-1', errorFr(error));
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Envoyer le code';
    }
  });

  resendBtn.addEventListener('click', async () => {
    if (resendBtn.disabled || !email) return;
    resendBtn.disabled = true;
    note('nbf-notice-2', '');
    try {
      await sendCode(email);
      note('nbf-notice-2', 'Un nouveau code vient d’être envoyé.', false);
      startCooldown();
    } catch (error) {
      console.error('Mot de passe oublié (nouvel envoi) :', error);
      note('nbf-notice-2', errorFr(error));
      resendBtn.disabled = false;
    }
  });

  codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6); });

  resetForm.addEventListener('submit', async e => {
    e.preventDefault();
    const otp = codeInput.value.trim();
    const password = $('nbf-pass').value;
    const confirm = $('nbf-pass2').value;
    if (!/^\d{6}$/.test(otp)) { note('nbf-notice-2', 'Le code contient 6 chiffres.'); return; }
    if (password.length < 8) { note('nbf-notice-2', 'Le mot de passe doit contenir au moins 8 caractères.'); return; }
    if (password.length > 128) { note('nbf-notice-2', 'Le mot de passe est trop long (128 caractères maximum).'); return; }
    if (password !== confirm) { note('nbf-notice-2', 'Les deux mots de passe ne correspondent pas.'); return; }
    resetBtn.disabled = true;
    resetBtn.textContent = 'Veuillez patienter…';
    note('nbf-notice-2', '');
    try {
      const result = await authClient().emailOtp.resetPassword({ email, otp, password });
      if (result && result.error) throw result.error;
      goToLogin(email);
    } catch (error) {
      console.error('Mot de passe oublié (changement) :', error);
      note('nbf-notice-2', errorFr(error));
      resetBtn.disabled = false;
      resetBtn.textContent = 'Changer le mot de passe';
    }
  });

  if (prefill) emailInput.value = prefill;
  emailInput.focus();
}

function open(prefill) {
  if (!onPath()) history.pushState({ nbForgot: 1 }, '', PATH);
  show(prefill);
}

// Lien « Mot de passe oublié ? » sous le champ du mot de passe (connexion seulement, pas à la création de compte).
function injectLink() {
  const form = document.getElementById('authForm');
  if (!form || document.getElementById('authForgot')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'authForgot';
  button.className = 'auth-forgot';
  button.textContent = 'Mot de passe oublié ?';
  const notice = document.getElementById('authNotice');
  if (notice && notice.parentNode === form) form.insertBefore(button, notice); else form.append(button);
  button.addEventListener('click', () => {
    const typed = (document.getElementById('email')?.value || '').trim();
    document.getElementById('closeModal')?.click();
    open(typed);
  });
  const nameField = document.getElementById('nameField');
  if (nameField) {
    const sync = () => { button.hidden = !nameField.hidden; };
    sync();
    new MutationObserver(sync).observe(nameField, { attributes: true, attributeFilter: ['hidden'] });
  }
}

function init() {
  if (document.getElementById('nb-forgot-style')) return;
  const style = document.createElement('style');
  style.id = 'nb-forgot-style';
  style.textContent = CSS;
  document.head.append(style);
  injectLink();
  window.addEventListener('popstate', () => { if (onPath()) show(''); else hide(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && view) leave(); });
  // Adresse ouverte directement (/forgot-password) : la page s'affiche tout de suite.
  if (onPath()) show('');
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
