def sub(p, old, new):
    s = open(p, encoding='utf-8').read()
    assert s.count(old) == 1, (p, old)
    open(p, 'w', encoding='utf-8').write(s.replace(old, new))
def after(p, start, new):
    lines = open(p, encoding='utf-8').read().split('\n')
    i = [n for n, l in enumerate(lines) if l.strip().startswith(start)]
    assert len(i) == 1, (p, start)
    lines.insert(i[0] + 1, new)
    open(p, 'w', encoding='utf-8').write('\n'.join(lines))

o = 'src/order.js'
after(o, "const isXbox =", "  const isRoblox = service.code === 'roblox_global';")
sub(o, "isPSN || isXbox || isFF", "isPSN || isXbox || isRoblox || isFF")
after(o, ": isXbox ? 'Je confirme", "    : isRoblox ? 'Je confirme que ce code sera utilisé sur mon compte Roblox.'")
after(o, "${isXbox ? '<div class=\"nbo-disclaimer\">", "    ${isRoblox ? '<div class=\"nbo-disclaimer\">Code Roblox Global. Les codes livrés ne sont pas remboursables.</div>' : ''}")
after(o, "${isXbox ? '<details", "    ${isRoblox ? '<details class=\"nbo-description\"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Connecte-toi à ton compte Roblox, ouvre la page roblox.com/redeem, puis saisis le code.</p></details>' : ''}")
sub('src/main.js', "symbol:'X',style:'gift'}", "symbol:'X',style:'gift'},\n  {code:'roblox_global',isActive:false,name:'Roblox Robux',category:'gift',symbol:'R',style:'gift'}")
sub('src/home.js', "PlayStation, Xbox USA'", "PlayStation, Xbox, Roblox'")

g = 'src/fowgame-giftcards.js'
sub(g, "xbox_usa: /^(?!.*game ?pass).*xbox/i };", "xbox_usa: /^(?!.*game ?pass).*xbox/i, roblox_global: /^(?!.*(xbox|gamepass)).*roblox/i };")
sub(g, "xbox_usa: ['Xbox'] };", "xbox_usa: ['Xbox'], roblox_global: ['Roblox'] };")
sub(g, "export function sameCards(items, job) {\n",
    "// Roblox : montant en Robux et carte mondiale, au lieu d'une valeur en USD et d'une région US.\n"
    "export function robuxValue(label) {\n"
    "  const m = String(label || '').match(/^\\s*(\\d[\\d ,]*?)\\s*Robux\\s*$/i);\n"
    "  return m ? Number(m[1].replace(/[ ,]/g, '')) : null;\n"
    "}\n"
    "const REGION_US = /^\\s*(us|usa|united states)\\s*$/i;\n"
    "const REGION_WORLD = /^\\s*(global|worldwide)\\s*$/i;\n\n"
    "export function sameCards(items, job) {\n"
    "  if (job.service_code === 'roblox_global') {\n"
    "    const robux = robuxValue(job.pack_label);\n"
    "    return items.filter(i => BRANDS.roblox_global.test(i.nameEn || '') && robux && robuxValue(i.labelEn || i.label) === robux);\n"
    "  }\n")
sub(g, "const hits = sameCards(items, job).filter(i => /^\\s*(us|usa|united states)\\s*$/i.test(i.regionEn || '')",
    "const region = job.service_code === 'roblox_global' ? REGION_WORLD : REGION_US;\n  const hits = sameCards(items, job).filter(i => region.test(i.regionEn || '')")
sub(g, "'Carte US FowGame introuvable", "'Carte FowGame introuvable")

l = 'src/lvlkey-netflix.js'
start = "const CARDS = {"
end = "async function call("
s = open(l, encoding='utf-8').read()
a, b = s.index(start), s.index(end)
table = (
    "const usd = value => ({ brand: value === 75 ? 'Netflix' : 'Xbox', category: value === 75 ? /netflix/i : /^(?!.*game ?pass).*xbox/i,\n"
    "  region: /\\((us|usa|united states)\\)/i, offer: new RegExp('^\\\\s*(\\\\$\\\\s*' + value + '|' + value + '\\\\s*(USD|\\\\$))\\\\s*$', 'i'), label: value + ' USD' });\n"
    "const robux = value => ({ brand: 'Roblox', category: /^roblox(?!\\s*robux)/i, region: /\\(global\\)/i,\n"
    "  offer: new RegExp('^\\\\s*' + value + '\\\\s*Robux\\\\s*$', 'i'), label: value + ' Robux' });\n"
    "const CARDS = {\n"
    "  'netflix_card_usd:nf75': usd(75),\n"
    "  'xbox_usa:xbox_1_usd': usd(1),\n"
    "  'roblox_global:robux_100': robux(100),\n"
    "  'roblox_global:robux_300': robux(300),\n"
    "  'roblox_global:robux_800': robux(800),\n"
    "  'roblox_global:robux_1000': robux(1000),\n"
    "  'roblox_global:robux_2500': robux(2500)\n"
    "};\n"
    "const cardOf = job => CARDS[job.service_code + ':' + job.pack_code];\n"
    "export const isLvlCard = (env, job) => !!env.LVLKEY_API_KEY && !!cardOf(job);\n\n")
open(l, 'w', encoding='utf-8').write(s[:a] + table + s[b:])
sub(l, "const { brand, match, value } = CARDS[job.service_code];", "const card = cardOf(job);\n  const { brand } = card;")
sub(l, "filter(c => match.test(c.name));", "filter(c => card.category.test(c.name));")
sub(l, "const us = seen.filter(c => /\\((us|usa|united states)\\)/i.test(c.name));", "const us = seen.filter(c => card.region.test(c.name));")
sub(l, "brand + ' US lvlkey introuvable", "brand + ' lvlkey introuvable")
s = open(l, encoding='utf-8').read()
a = s.index("    const wanted = new RegExp(")
b = s.index("    offer = offers[0];")
open(l, 'w', encoding='utf-8').write(s[:a]
    + "    const offers = (d.offers || []).filter(o => card.offer.test(o.name));\n"
    + "    if (offers.length !== 1) return hold('Carte ' + card.label + ' lvlkey introuvable ou ambiguë');\n" + s[b:])
sub(l, "// Cartes achetées chez lvlkey : Netflix 75 USD et Xbox 1 USD (FowGame ne les vend pas).", "// Cartes achetées chez lvlkey : Netflix 75 USD, Xbox 1 USD et les montants Roblox où il est moins cher.")

# pack, Robux, coût USD, prix HTG, fournisseur
rows = [(50,0.58,150,'fow'),(100,1.08,300,'lvl'),(200,3.01,485,'fow'),(300,3.40,625,'lvl'),(500,4.93,825,'fow'),(800,9.24,1600,'lvl'),
        (1000,9.77,1950,'lvl'),(2000,19.26,3750,'fow'),(2500,24.49,4750,'lvl'),(3000,32.65,5750,'fow'),(5250,48.14,9000,'fow'),(11000,96.28,18500,'fow')]
svc = "INSERT INTO public.services (code,name,category,is_active,description,display_order) VALUES ('roblox_global','Roblox Robux','gift',false,'Carte Roblox Global',113) ON CONFLICT (code) DO NOTHING"
packs = "INSERT INTO public.service_packs (service_code,code,label,kind,quantity,price_htg,sort,active) VALUES " + ",".join(f"('roblox_global','robux_{v}','{v} Robux','gift_card',{v},{p},{i+1},true)" for i,(v,c,p,f) in enumerate(rows)) + " ON CONFLICT DO NOTHING"
costs = "INSERT INTO public.gift_pack_costs (service_code,pack_code,cost_usd,provider_category,provider_offer_id) VALUES " + ",".join(f"('roblox_global','robux_{v}',{c},'roblox_global','{v}_robux')" for v,c,p,f in rows) + " ON CONFLICT DO NOTHING"
work = "DO $m$ DECLARE d text; BEGIN SELECT pg_get_functiondef('public.nova_gc_work(integer)'::regprocedure) INTO d; IF d NOT LIKE '%roblox_global%' THEN EXECUTE replace(d, '''xbox_usa'')', '''xbox_usa'',''roblox_global'')'); END IF; END $m$"
pairs = "".join(f", ('roblox_global','robux_{v}')" for v,c,p,f in rows if f == 'lvl')
needed = "DO $m$ DECLARE d text; BEGIN SELECT pg_get_functiondef('public.nova_lvl_netflix_needed()'::regprocedure) INTO d; IF d NOT LIKE '%roblox_global%' THEN EXECUTE replace(d, '(''xbox_usa'',''xbox_1_usd''))', '(''xbox_usa'',''xbox_1_usd'')" + pairs.replace("'", "''") + ")'); END IF; END $m$"
open('db/migrations/0058_roblox.sql','w',encoding='utf-8').write("-- Cartes Roblox (FowGame et lvlkey). Activer après la mise en ligne : UPDATE public.services SET is_active = true WHERE code = 'roblox_global';\n" + ";\n".join([svc,packs,costs,work,needed]) + ";\n")
