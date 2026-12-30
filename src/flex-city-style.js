// Flex City : packs rangés en grille comme Free Fire, pack choisi entouré. Apparence seulement.
// Repère : les codes de pack « fc- ». Diamants et Gold : 3 par ligne ; Bucks et Flex Pass : 2 par ligne.
// Images (dans public/) : mallette d'or devant les packs Gold, pile de billets devant les packs Bucks.
const GRID = '.nbo .nbo-packs.grid:has([data-pack^="fc-"])';
const wrap = code => `${GRID} .nbo-pack-wrap:has([data-pack${code}])`;
const icon = (prefix, file) => `${GRID} .nbo-pack[data-pack^="${prefix}"]::before{content:"";flex:0 0 34px;height:34px;margin-right:4px;background:url("${file}") center/contain no-repeat}`;

const CSS = `
${GRID}{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;align-items:stretch;margin:6px 0 2px}
${GRID} .nbo-pack-wrap{display:block;min-width:0;grid-column:span 2}
${wrap('^="fc-b"')},${wrap('="fc-pass"')},${wrap('="fc-plus"')}{grid-column:span 3}
${wrap('="fc-g143k"')}{grid-column:span 4}
${wrap('="fc-b107m"')}{grid-column:1 / -1}
${GRID} .nbo-pack{display:flex;align-items:center;justify-content:center;width:100%;min-width:0;min-height:48px;padding:8px 4px;border:1px solid #282b34;border-radius:12px;background:#090b10;color:#f8f8fb;font-size:14px;font-weight:700;white-space:normal}
${GRID} .nbo-pack.sel{border-color:#3986f6;background:#172a4b;color:#fff;box-shadow:0 0 0 2px #3986f6,0 0 14px rgba(57,134,246,.4)}
${icon('fc-g', '/anxx3DL4ZRjkpiKlYpwZUklxj9O10ts3cdhbL72fV6FP854N.png')}
${icon('fc-b', '/anxx3DL4ZRjkJ4m0WdDjhaOCz8cn6eFmDvkTuXsZIHg1qNwr.png')}
`;

if (typeof document !== 'undefined' && !document.getElementById('nb-flex-style')) {
  const style = document.createElement('style');
  style.id = 'nb-flex-style';
  style.textContent = CSS;
  document.head.append(style);
}
