def sub(p, a, b):
    s = open(p, encoding='utf-8').read()
    assert s.count(a) == 1, (p, a)
    open(p, 'w', encoding='utf-8').write(s.replace(a, b))
c = 'src/lvlkey-netflix.js'
sub(c, "import { neon } from '@neondatabase/serverless';\n", "import { neon } from '@neondatabase/serverless';\nimport { saveLvlToken } from './lvlkey-suivi.js';\n")
sub(c, "  let token = '';\n", "  let token = '', saved = false;\n")
sub(c, "    token = order?.token || '';\n", "    token = order?.token || '';\n    saved = await saveLvlToken(sql, id, token, 'gc');\n")
sub(c, "    if (!codes.length) return flag(", "    if (!codes.length && saved) return { done: false, status: 'en_attente' };\n    if (!codes.length) return flag(")
sub(c, "    return flag('Résultat lvlkey incertain", "    if (saved) return { done: false, status: 'en_attente' };\n    return flag('Résultat lvlkey incertain")
b = 'src/lvlkey-bloodstrike.js'
sub(b, "const API = 'https://lvlkey.com/api/v1';", "import { saveLvlToken } from './lvlkey-suivi.js';\n\nconst API = 'https://lvlkey.com/api/v1';")
sub(b, "    if (order?.status === 'delivered') {\n", "    await saveLvlToken(sql, id, order?.token, 'bs');\n    if (order?.status === 'delivered') {\n")
e = 'src/entry-fow.js'
sub(e, "import { sweepLvlkeyRefill } from './lvlkey-refill.js';\n", "import { sweepLvlkeyRefill } from './lvlkey-refill.js';\nimport { sweepLvlkeyTracking } from './lvlkey-suivi.js';\n")
sub(e, "    if (!(await shouldRunSweep(env, 'main'))) return;\n", "    if (!(await shouldRunSweep(env, 'main'))) return;\n    ctx.waitUntil(sweepLvlkeyTracking(env).catch(e => console.error('lvlkey suivi échoué :', e?.message || e)));\n")
