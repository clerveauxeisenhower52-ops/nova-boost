import { apiAuto } from './live.js';

// Poppo Live : quand les deux ID saisis sont identiques et valides, le site demande le pseudo du joueur à
// /api/poppo/validate (G2Bulk, voir src/poppo-validate.js) et l'affiche sous le deuxième champ.
// Comme sur Free Fire : le bouton « Acheter maintenant » reste grisé pendant la vérification et quand G2Bulk répond
// que l'ID n'existe pas (le serveur refuse aussi l'achat, nova_wallet_purchase_pack). Si la vérification est
// indisponible ou limitée, l'achat reste possible (une panne de G2Bulk ne doit pas faire perdre de ventes) et un court
// message de diagnostic (raison + code) est affiché.
// Le contrôle « les deux ID sont identiques » (src/order.js et serveur) reste en place.
// Module autonome : il observe la page de commande (div.nbo) et s'y accroche quand c'est celle de Poppo Live.
// Il est chargé par src/pin-reset-ui.js, comme avatar.js et noel.js.
// Sans toucher à order.js : l'état du bouton est maintenu ici (observateur sur l'attribut disabled), et un événement
// « change » inoffensif sur la case de confirmation fait recalculer l'état normal du bouton à la fin du blocage.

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

  // Blocage du bouton d'achat : '' (aucun), 'load' (vérification en cours) ou 'invalid' (ID non reconnu).
  const pay = root.querySelector('#nboPay');
  let block = '';
  const hold = () => { if (block && pay && !pay.disabled) pay.disabled = true; };
  if (pay) new MutationObserver(hold).observe(pay, { attributes: true, attributeFilter: ['disabled'] });
  const setBlock = v => {
    if (block === v) return;
    block = v;
    if (v) hold();
    else root.querySelector('#nboConf')?.dispatchEvent(new Event('change')); // order.js recalcule le bouton
  };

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
    if (my !== seq || !root.isConnected || ids() !== id) return; // la saisie a changé entre-temps (onInput a déjà réglé le blocage)
    if (d.ok && d.status === 'valid' && d.player_name) { setBlock(''); show('ok', '✓ Joueur trouvé : ' + d.player_name, 'Vérifie que c’est bien ton pseudo avant d’acheter.'); }
    else if (d.status === 'player_not_found') { setBlock('invalid'); show('err', 'ID non reconnu', 'Nous n’avons pas trouvé ce compte. Vérifie ton ID dans ton profil Poppo Live : l’achat est bloqué tant que l’ID n’est pas reconnu.'); }
    else if (d.status === 'rate_limited') { setBlock(''); show('err', 'Trop de vérifications', 'Réessaie dans quelques minutes. Tu peux quand même commander.'); }
    else {
      setBlock('');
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
    setBlock(id ? 'load' : '');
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
