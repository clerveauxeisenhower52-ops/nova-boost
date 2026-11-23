import './pin-gate.js';
import { askForm, api, messageFor } from './live.js';
import { askPad, closePinScreen, isWeakPin } from './pin-pad.js';

// Parcours « PIN oublié » : code à 6 chiffres envoyé par e-mail (Neon Auth), puis nouveau PIN sur le clavier plein écran.
// Routes : POST /api/pin/reset/request et POST /api/pin/reset/confirm (voir src/pin-reset.js).
// L'adresse e-mail n'est jamais saisie ici : le serveur utilise celle du compte.
// Le PIN n'est plus tapé dans un champ de formulaire : Chrome ne peut donc plus proposer de l'enregistrer comme mot de passe.
// L'import de pin-gate.js active l'écran de création du PIN à la connexion (src/pin-pad.js).

const OTP_RE = /^\d{6}$/;

const MESSAGES = {
  invalid_code: 'Code incorrect ou expiré. Vérifie l’e-mail reçu.',
  already_used: 'Ce code a déjà été utilisé. Demande-en un nouveau.',
  pin_not_set: 'Aucun PIN n’est défini. Tu pourras en créer un lors de ta première opération.',
  auth_unavailable: 'L’envoi ou la vérification du code est indisponible. Réessaie plus tard.',
  too_many_attempts: 'Trop de tentatives. Réessaie plus tard.'
};
const messageOf = status => MESSAGES[status] || messageFor(status);

// Nouveau PIN : saisie puis confirmation sur le clavier. Renvoie le PIN, ou null si annulé.
// L'écran reste affiché : l'appelant le ferme avec closePinScreen().
async function chooseNewPin() {
  for (;;) {
    const first = await askPad({
      title: 'Nouveau code PIN',
      sub: 'Choisis ton nouveau code à 4 chiffres.',
      links: [['cancel', 'Annuler']],
      check: p => (isWeakPin(p) ? 'Choisis un code moins évident (pas 1234, pas 1111).' : null)
    });
    if (first.link) { closePinScreen(); return null; }
    const second = await askPad({
      title: 'Confirme ton code PIN',
      sub: 'Entre-le une deuxième fois.',
      links: [['back', 'Changer le code']],
      check: p => (p === first.pin ? null : 'Les deux codes ne sont pas identiques.')
    });
    if (second.pin) return first.pin;
  }
}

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
      title: 'Code reçu par e-mail',
      text: `${problem ? `${problem} ` : ''}${where} Il peut mettre quelques minutes à arriver.`,
      submit: 'Continuer',
      fields: [
        { name: 'otp', label: 'Code à 6 chiffres', inputMode: 'numeric', maxLength: 6, autocomplete: 'one-time-code' }
      ],
      validate: x => (OTP_RE.test(x.otp) ? '' : 'Le code doit contenir 6 chiffres.')
    });
    if (!v) return;

    const pin = await chooseNewPin();
    if (!pin) return;

    let r;
    try { r = await api(auth, '/api/pin/reset/confirm', { method: 'POST', body: { otp: v.otp, new_pin: pin } }); }
    catch (error) { closePinScreen(); console.error('Réinitialisation du PIN :', error); info(messageFor('server_error')); return; }
    closePinScreen();

    if (r.data?.ok) { info('PIN réinitialisé. Utilise ton nouveau PIN pour tes prochaines opérations.'); return; }
    if (r.data?.status === 'invalid_code') { problem = messageOf('invalid_code'); continue; }
    info(messageOf(r.data?.status));
    return;
  }
}
