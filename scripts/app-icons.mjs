// Crée les icônes PNG de l'application (public/app-icon-192.png et public/app-icon-512.png) à partir du logo
// public/icon.svg, avant la construction du site. Bords très lissés (16 sous-lignes par pixel) : icônes nettes.
import { readFileSync, writeFileSync } from 'node:fs';
import { drawIcon } from '../src/app-icons.js';

const svg = readFileSync('public/icon.svg', 'utf8');
for (const size of [192, 512]) {
  const png = await drawIcon(size, svg, 16);
  writeFileSync(`public/app-icon-${size}.png`, png);
  console.log(`app-icons : public/app-icon-${size}.png (${png.length} octets)`);
}
