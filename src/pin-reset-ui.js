import './pin-gate.js';
import { askForm, api, messageFor } from './live.js';

// Parcours « PIN oublié » : code à 6 chiffres envoyé par e-mail (Neon Auth), puis nouveau PIN.
// Routes : POST /api/pin/reset/request et POST /api/pin/reset/confirm (voir src/pin-reset.js).
// L'adresse e-mail n'est jamais saisie ici : le serveur utilise celle du compte.
// L'import de pin-gate.js active l'écran de création du PIN à la connexion (src/pin-pad.js).

const PIN_RE = /^\d{4}$/;
const OTP_RE = /^\d{6}$/;

const MESSAGES = {
  invalid_code: 'Code incorrect ou expiré. Vérifie l’e-mail reçu.',
  already_used: 'Ce code a déjà été utilisé. Demande-en un nouveau.',
  pin_not_set: 'Aucun PIN n’est défini. Tu pourras en créer un lors de ta première opération.',
  auth_unavailable: 'L’envoi ou la vérification du code est indisponible. Réessaie plus tard.',
  too_many_attempts: 'Trop de tentatives. Réessaie plus tard.'
};
const messageOf = status => MESSAGES[status] || messageFor(status);

export async function forgotPin(auth, info) {
  const start = await askForm({
    title: 'PIN oublié',
    text: 'Nous allons envoyer un code à 6 chiffres à l’adresse e-mail de ton compte.',
    submit: 'Envoyer le code',
    fields: []
  });
  if (!start) return;

  let sent;
  try { sent = await api(auth, '/api/pin/reset/request', { method: 'POST', body: {} }); }
  catch (error) { console.error('Demande de code PIN :', error); info(messageFor('server_error')); return; }
  if (!sent.data?.ok) { info(messageOf(sent.data?.status)); return; }

  const where = sent.data.masked_email ? `Code envoyé à ${sent.data.masked_email}.` : 'Code envoyé par e-mail.';
  let problem = '';
  for (;;) {
    const v = await askForm({
      title: 'Nouveau PIN',
      text: `${problem ? `${problem} ` : ''}${where} Il peut mettre quelques minutes à arriver.`,
      submit: 'Réinitialiser',
      fields: [
        { name: 'otp', label: 'Code reçu par e-mail (6 chiffres)', inputMode: 'numeric', maxLength: 6, autocomplete: 'one-time-code' },
        { name: 'next', label: 'Nouveau PIN (4 chiffres)', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' },
        { name: 'next2', label: 'Confirme le nouveau PIN', type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'new-password' }
      ],
      validate: x => !OTP_RE.test(x.otp) ? 'Le code doit contenir 6 chiffres.'
        : !PIN_RE.test(x.next) ? 'Le PIN doit contenir exactement 4 chiffres.'
        : x.next !== x.next2 ? 'Les deux PIN ne correspondent pas.' : ''
    });
    if (!v) return;

    let r;
    try { r = await api(auth, '/api/pin/reset/confirm', { method: 'POST', body: { otp: v.otp, new_pin: v.next } }); }
    catch (error) { console.error('Réinitialisation du PIN :', error); info(messageFor('server_error')); return; }

    if (r.data?.ok) { info('PIN réinitialisé. Utilise ton nouveau PIN pour tes prochaines opérations.'); return; }
    if (r.data?.status === 'invalid_code') { problem = messageOf('invalid_code'); continue; }
    info(messageOf(r.data?.status));
    return;
  }
}
