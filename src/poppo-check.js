import { apiAuto } from './live.js';

// Poppo Live (essai) : quand les deux ID saisis sont identiques et valides, le site demande le pseudo du joueur à
// /api/poppo/validate (GamesDrop, voir src/poppo-validate.js) et l'affiche sous le deuxième champ.
// Informatif seulement : l'achat n'est jamais bloqué. Si la vérification est indisponible, un court message de
// diagnostic (raison + code) est affiché au lieu de disparaître en silence (à retirer une fois la cause réglée).
// Le contrôle « les deux ID sont identiques » (src/order.js et serveur) reste en place.
// Module autonome : il observe la page de commande (div.nbo) et s'y accroche quand c'est celle de Poppo Live.
// Il est chargé par src/pin-reset-ui.js, comme avatar.js et noel.js.

const ID_RE = /^\d{5,20}$/;
const DEBOUNCE_MS = 700;
const clean = v => String(v ?? '').replace(/\s/g, '');

function attach(root) {
  if (root.dataset.poppoCheck) return;
  const first = root.querySelector('#nboTarget');
  const second = root.querySelector('#nboTarget2');
  const label = second?.closest('label');
  if (!first || !second || !label || !root.querySelector('#nboPoppoHelp')) return;
  root.dataset.poppoCheck = '1';

  const card = document.createElement('div');
  card.id = 'nboPoppoName';
  card.setAttribute('role', 'status');
  card.hidden = true;
  label.after(card);

  let timer = 0;
  let seq = 0;

  // ID à vérifier : les deux saisies identiques et au bon format, sinon chaîne vide.
  const ids = () => {
    const a = clean(first.value);
    return ID_RE.test(a) && a === clean(second.value) ? a : '';
  };
  const hide = () => { card.hidden = true; card.replaceChildren(); };
  const show = (cls, title, detail) => {
    card.className = 'nbo-ffcard ' + cls;
    card.replaceChildren();
    const b = document.createElement('b');
    b.textContent = title; // le pseudo vient d'un tiers : jamais d'innerHTML
    card.append(b);
    if (detail) {
      const s = document.createElement('small');
      s.textContent = detail;
      card.append(s);
    }
    card.hidden = false;
  };

  async function lookup(id) {
    const my = ++seq;
    show('load', 'Recherche du pseudo…');
    let d = {};
    try { d = (await apiAuto('/api/poppo/validate', { method: 'POST', body: { player_id: id } })).data || {}; }
    catch (e) { d = { ok: false, status: 'unavailable', reason: 'requete_echouee', http: e?.status, detail: String(e?.message || e?.code || '').slice(0, 80) }; }
    if (my !== seq || !root.isConnected || ids() !== id) return; // la saisie a changé entre-temps
    if (d.ok && d.status === 'valid' && d.player_name) show('ok', '✓ Joueur trouvé : ' + d.player_name, 'Vérifie que c’est bien ton pseudo avant d’acheter.');
    else if (d.status === 'player_not_found') show('err', 'ID non reconnu', 'Nous n’avons pas trouvé ce compte. Vérifie ton ID dans ton profil Poppo Live avant d’acheter.');
    else if (d.status === 'rate_limited') show('err', 'Trop de vérifications', 'Réessaie dans quelques minutes. Tu peux quand même commander.');
    else {
      // Diagnostic temporaire : raison + code HTTP + détail court, sans aucun secret.
      const parts = [d.reason || d.status || 'inconnu', d.http ? 'HTTP ' + d.http : '', d.detail || ''].filter(Boolean);
      show('err', 'Vérification du pseudo indisponible', parts.join(' · '));
    }
  }

  const onInput = () => {
    clearTimeout(timer);
    seq++;
    hide();
    const id = ids();
    if (id) timer = setTimeout(() => lookup(id), DEBOUNCE_MS);
  };
  first.addEventListener('input', onInput);
  second.addEventListener('input', onInput);
}

if (typeof document !== 'undefined' && document.body) {
  const scan = () => document.querySelectorAll('body > .nbo').forEach(attach);
  // order.js ajoute la page à <body> puis remplit son contenu dans la même tâche : l'observateur passe après.
  new MutationObserver(scan).observe(document.body, { childList: true });
  scan();
}
