def sub(p, a, b):
    s = open(p, encoding='utf-8').read()
    assert s.count(a) == 1, (p, a)
    open(p, 'w', encoding='utf-8').write(s.replace(a, b))
r = 'src/lvlkey-retrouve.js'
sub(r, "import { ntfyTopic } from './alerts.js';\n", "import { ntfyTopic } from './alerts.js';\nimport { offerUcCount } from './pubg.js';\n")
sub(r, "const keyOf = job => job.service_code + ':' + job.pack_code + ':' + (job.service_code === 'blood_strike' ? job.player_id : '');\n",
"""// Free Fire et PUBG : mêmes offres que src/route-lvlkey.js, reconnues aussi par l'ID du joueur.
const plain = name => String(name).replace(/(\\d),(\\d)/g, '$1$2');
export function gameOf(job) {
  const quantity = Number(job.pack_quantity);
  if (!job.player_id || !(quantity > 0)) return null;
  if (job.service_code === 'free_fire' && job.pack_kind === 'diamonds') return {
    category: { test: n => /free\\s*fire/i.test(n) && /latam|latin\\s*america/i.test(n) }, region: /./,
    offer: { test: n => Number(plain(n).match(/^\\s*(\\d+)\\s*diamonds?\\s*$/i)?.[1]) === quantity }
  };
  if (job.service_code === 'pubg_mobile') return {
    category: { test: n => /pubg\\s*mobile/i.test(n) && !/\\b(kr|korea|japan|jp|vietnam|vn|tw|taiwan|bgmi|india)\\b/i.test(n) }, region: /./,
    offer: { test: n => offerUcCount(plain(n)) === quantity }
  };
  return null;
}
const keyOf = job => job.service_code + ':' + job.pack_code + ':' + (job.player_id && (job.service_code === 'blood_strike' || gameOf(job)) ? job.player_id : '');
""")
sub(r, "(cardOf(j) || robloxCard(j) || isPass(j)) &&", "(cardOf(j) || robloxCard(j) || isPass(j) || gameOf(j)) &&")
sub(r, "    const card = pass ? PASS : cardOf(job) || robloxCard(job);\n", "    const game = gameOf(job);\n    const card = pass ? PASS : game || cardOf(job) || robloxCard(job);\n")
sub(r, "if (pass && !samePlayer(line.target, job.player_id)) continue;", "if ((pass || game) && !samePlayer(line.target, job.player_id)) continue;")
sub(r, "${pass ? 'bs' : 'gc'}", "${pass ? 'bs' : game ? 'pubg' : 'gc'}")
