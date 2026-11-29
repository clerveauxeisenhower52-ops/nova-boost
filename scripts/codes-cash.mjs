// Codes de parrainage : les nouveaux commencent par CASH, les anciens codes NOVA restent acceptés.
// Appliqué avant la construction (comme rename-brand.mjs). La construction s'arrête si une ligne attendue a changé.
import { readFileSync, writeFileSync } from 'node:fs';

const RE_AVANT = 'NOVA[A-HJ-NP-Z2-9]{6}';
const RE_APRES = '(?:NOVA|CASH)[A-HJ-NP-Z2-9]{6}';
const changes = {
  'src/api.js': [[RE_AVANT, RE_APRES, 1]],
  'src/growth.js': [
    [RE_AVANT, RE_APRES, 2],
    ['format NOVA suivi de 6 caractères', 'CASH, ou ancien code NOVA, suivi de 6 caractères', 1],
    ['placeholder="NOVA······"', 'placeholder="CASH······"', 1]
  ]
};

for (const [file, rules] of Object.entries(changes)) {
  let text = readFileSync(file, 'utf8');
  for (const [from, to, expected] of rules) {
    const before = text.split(from).length - 1;
    if (before === 0 && text.split(to).length - 1 === expected) continue; // déjà appliqué
    if (before !== expected) throw new Error(`codes-cash : ${file} — « ${from} » trouvé ${before} fois au lieu de ${expected}.`);
    text = text.split(from).join(to);
  }
  writeFileSync(file, text);
}
console.log('codes-cash : formats de parrainage mis à jour.');
