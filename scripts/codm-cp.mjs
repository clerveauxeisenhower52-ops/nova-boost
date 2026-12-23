// Ajoute Call of Duty Mobile (src/codm.js) à src/main.js au moment de la construction. Rejouable.
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'src/main.js';
let text = readFileSync(file, 'utf8');
if (!text.includes("from './codm.js'")) {
  const add = (anchor, value) => {
    if (text.split(anchor).length !== 2) throw new Error(`codm-cp : repère introuvable dans ${file} : ${anchor}`);
    text = text.replace(anchor, () => value);
  };
  const imp = "import { openMeru } from './meru.js';";
  add(imp, `${imp}\nimport { openCodm } from './codm.js';`);
  const bs = "  {code:'blood_strike',";
  add(bs, `  {code:'codm_cp',isActive:false,name:'Call of Duty Mobile',category:'games',symbol:'COD',style:'games'},\n${bs}`);
  const meru = "if(service.code==='meru'){openMeru(options);return;}";
  add(meru, `${meru}\n  if(service.code==='codm_cp'){openCodm(options);return;}`);
  writeFileSync(file, text);
}
