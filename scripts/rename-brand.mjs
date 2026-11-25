// Affiche « Cash Boost » à la place de « Nova Boost » dans le site construit.
// Lancé avant la construction : réécrit la copie de travail (src, public, index.html).
// Les noms techniques (nova-boost, nova_boost) ne changent pas.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.webmanifest', '.svg', '.txt']);
// Nom écrit avec une espace, une espace insécable ou des balises entre les deux mots.
const BRAND = /(Nova|NOVA)((?:\s| |&nbsp;|\\u00a0|<[^<>]*>)+)(Boost|BOOST|boost)/g;
const CASH = { Nova: 'Cash', NOVA: 'CASH' };

let total = 0;
function rename(path) {
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path)) rename(join(path, name));
    return;
  }
  if (!TEXT.has(extname(path))) return;
  let count = 0;
  const out = readFileSync(path, 'utf8').replace(BRAND, (_, a, gap, b) => { count++; return CASH[a] + gap + b; });
  if (count) {
    writeFileSync(path, out);
    total += count;
    console.log(`${path} : ${count}`);
  }
}

for (const path of ['src', 'public', 'index.html']) if (existsSync(path)) rename(path);
console.log(`Cash Boost : ${total} remplacement(s)`);
