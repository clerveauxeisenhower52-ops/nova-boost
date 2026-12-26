import { readFileSync, writeFileSync } from 'node:fs';

const file = 'src/main.js';
let s = readFileSync(file, 'utf8');
if (s.includes("openStars")) process.exit(0);
const after = (anchor, added) => {
  if (s.split(anchor).length !== 2) throw new Error('Repere introuvable ou en double : ' + anchor);
  s = s.replace(anchor, () => anchor + added);
};
after("import { openMeru } from './meru.js';\n", "import { openStars } from './telegram-stars-page.js';\n");
const poppo = s.split('\n').find(l => l.trimStart().startsWith("{code:'poppo_live'"));
if (!poppo) throw new Error('Ligne Poppo introuvable');
after(poppo + '\n', "  {code:'telegram_stars',isActive:false,name:'Telegram Stars',category:'games',symbol:'\u2605',style:'games',auto:true},\n");
after("  if(service.code==='meru'){openMeru(options);return;}\n", "  if(service.code==='telegram_stars'){openStars(options);return;}\n");
writeFileSync(file, s);
