// Page « Mes Gift Codes » : code masqué, boutons Voir et Copier, mode d'emploi.
const HELP = [
  [/netflix/i, 'Pour les comptes facturés en USD.', 'https://netflix.com/redeem', 'Utiliser sur netflix.com/redeem'],
  [/robux|roblox/i, '', 'https://roblox.com/redeem', 'Utiliser sur roblox.com/redeem'],
  // Cartes Xbox liées à la région du compte (nos cartes sont US).
  [/xbox/i, 'Compte Microsoft région États-Unis seulement.', 'https://redeem.microsoft.com', 'Utiliser sur redeem.microsoft.com'],
  // PlayStation : pas de lien, le code se saisit dans le PlayStation Store.
  [/playstation|psn/i, 'Compte PSN région États-Unis seulement. Dans PlayStation Store, choisis « Utiliser un code ».'],
  [/nintendo/i, 'Compte Nintendo région États-Unis seulement.', 'https://ec.nintendo.com/redeem', 'Utiliser sur ec.nintendo.com/redeem']
];
const mask = code => '••••••••' + (code.length > 8 ? code.slice(-4) : '');

function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'chip';
  b.textContent = label;
  b.style.marginRight = '8px';
  b.addEventListener('click', () => onClick(b));
  return b;
}

function enhance(card) {
  const name = card.querySelector('strong')?.textContent || '';
  const codes = card.querySelectorAll('code:not([data-nb])');
  if (!codes.length) return;
  codes.forEach(el => {
    el.dataset.nb = '1';
    const code = el.textContent;
    el.textContent = mask(code);
    const actions = document.createElement('span');
    actions.style.cssText = 'display:block;margin-top:8px';
    actions.append(
      button('Voir', b => {
        const hidden = b.textContent === 'Voir';
        el.textContent = hidden ? code : mask(code);
        b.textContent = hidden ? 'Masquer' : 'Voir';
      }),
      button('Copier', async b => {
        try { await navigator.clipboard.writeText(code); b.textContent = 'Copié ✓'; }
        catch { el.textContent = code; b.textContent = 'Copie impossible'; }
        setTimeout(() => { b.textContent = 'Copier'; }, 2000);
      })
    );
    el.after(actions);
  });
  const help = HELP.find(h => h[0].test(name));
  if (!help) return;
  const [, note, url, label] = help;
  const info = document.createElement('small');
  info.style.cssText = 'display:block;margin-top:8px';
  if (note) info.append(note + ' ');
  if (url) info.append(Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener', textContent: label }));
  card.querySelector('.detail')?.append(info);
}

const app = typeof document !== 'undefined' && document.getElementById('app');
if (app) {
  const run = () => app.querySelectorAll('.nb-setting').forEach(enhance);
  // main.js remplace le contenu de #app à chaque affichage.
  new MutationObserver(run).observe(app, { childList: true });
  run();
}
