// Les champs PIN de src/live.js (askForm) sont créés en type="password" : Chrome propose alors d'enregistrer le PIN
// comme un mot de passe. On les convertit dès leur apparition en champ numérique masqué (points) sans gestionnaire de mots
// de passe. Le formulaire de connexion (#authForm) n'est pas touché.

function harden(input) {
  if (input.dataset.nbPin || input.closest('#authForm')) return;
  input.dataset.nbPin = '1';
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('data-lpignore', 'true');
  input.setAttribute('data-1p-ignore', 'true');
  input.style.webkitTextSecurity = 'disc';
  input.style.textSecurity = 'disc';
}

function scan(node) {
  if (node.nodeType !== 1) return;
  if (node.matches?.('input[type="password"]')) harden(node);
  node.querySelectorAll?.('input[type="password"]').forEach(harden);
}

new MutationObserver(mutations => {
  for (const m of mutations) m.addedNodes.forEach(scan);
}).observe(document.documentElement, { childList: true, subtree: true });
