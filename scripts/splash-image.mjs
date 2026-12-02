// Image de l'écran de démarrage (version Noël du logo Cash Boost).
// L'image est rangée en texte (base64) dans scripts/splash-noel.webp.b64, car le dépôt est mis à jour sans git ;
// ce script la remet en fichier WebP dans public/ avant la compilation. Si le texte est abîmé (empreinte différente),
// la compilation s'arrête : le site en ligne reste alors tel quel.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const SHA256 = 'f0645e946545140979abfda877a0f9ff20153c07119e89a2680cce97329738f2';
const src = new URL('./splash-noel.webp.b64', import.meta.url);
const out = new URL('../public/cash-boost-splash-noel.webp', import.meta.url);

const bytes = Buffer.from(readFileSync(src, 'utf8').replace(/\s+/g, ''), 'base64');
const sum = createHash('sha256').update(bytes).digest('hex');
if (sum !== SHA256) throw new Error(`Image de démarrage abîmée (empreinte ${sum}).`);
writeFileSync(out, bytes);
console.log(`Image de démarrage écrite : public/cash-boost-splash-noel.webp (${bytes.length} octets)`);

// L'écran de démarrage d'index.html pointe vers cette image, en plus grand (280 px de large au lieu de 200).
// Pour revenir au logo habituel après les fêtes, il suffit de retirer ce script de package.json.
const page = new URL('../index.html', import.meta.url);
let html = readFileSync(page, 'utf8');
const swaps = [
  ['src="/cash-boost-splash-light.svg" alt="Cash Boost" width="200" height="114"',
   'src="/cash-boost-splash-noel.webp" alt="Cash Boost" width="280" height="158"'],
  ['.splash-lockup{display:block;width:200px;height:auto;max-height:150px;',
   '.splash-lockup{display:block;width:280px;max-width:80vw;height:auto;max-height:170px;'],
];
for (const [from, to] of swaps) {
  if (html.includes(to)) continue;
  if (!html.includes(from)) throw new Error(`index.html : texte introuvable pour l'écran de démarrage (${from.slice(0, 40)}…)`);
  html = html.replace(from, to);
}
writeFileSync(page, html);
console.log("Écran de démarrage : image de Noël activée dans index.html");
