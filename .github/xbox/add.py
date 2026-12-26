def sub(p, old, new):
    s = open(p, encoding='utf-8').read()
    assert old in s, (p, old)
    open(p, 'w', encoding='utf-8').write(s.replace(old, new, 1))
def after(p, start, new):
    lines = open(p, encoding='utf-8').read().split('\n')
    i = [n for n, l in enumerate(lines) if l.strip().startswith(start)]
    assert len(i) == 1, (p, start)
    lines.insert(i[0] + 1, new)
    open(p, 'w', encoding='utf-8').write('\n'.join(lines))
o = 'src/order.js'
after(o, "const isPSN =", "  const isXbox = service.code === 'xbox_usa';")
sub(o, "isNintendo || isPSN || isFF", "isNintendo || isPSN || isXbox || isFF")
sub(o, "isPSN ? appleLabel", "isPSN || isXbox ? appleLabel")
after(o, ": isPSN ? 'Je confirme", "    : isXbox ? 'Je confirme que mon compte Microsoft (Xbox) est un compte des États-Unis.'")
after(o, "${isPSN ? '<div class=\"nbo-disclaimer\">", "    ${isXbox ? '<div class=\"nbo-disclaimer\">Carte en USD : utilisable uniquement avec un compte Microsoft (Xbox) des <strong>États-Unis</strong>. Vérifie la région de ton compte avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}")
after(o, "${isPSN ? '<details", "    ${isXbox ? '<details class=\"nbo-description\"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Connecte-toi à ton compte Microsoft des États-Unis, ouvre la page redeem.microsoft.com, puis saisis le code.</p></details>' : ''}")
sub('src/main.js', "symbol:'PS',style:'gift'}", "symbol:'PS',style:'gift'},\n  {code:'xbox_usa',isActive:false,name:'Xbox USA',category:'gift',symbol:'X',style:'gift'}")
sub('src/home.js', "PlayStation USA'", "PlayStation, Xbox USA'")
g = 'src/fowgame-giftcards.js'
sub(g, "playstation_usa: /playstation|psn/i };", "playstation_usa: /playstation|psn/i, xbox_usa: /^(?!.*game ?pass).*xbox/i };")
sub(g, "playstation_usa: ['PSN', 'PlayStation'] };", "playstation_usa: ['PSN', 'PlayStation'], xbox_usa: ['Xbox'] };")

rows = [(5,4.77,850),(10,9.22,1650),(15,13.82,2365),(20,18.64,3295),(25,23.30,4050),(50,46.59,8100),(100,92.40,16200)]
svc = "INSERT INTO public.services (code,name,category,is_active,description,display_order) VALUES ('xbox_usa','Xbox USA','gift',false,'Carte cadeau Xbox USA',112) ON CONFLICT (code) DO NOTHING"
packs = "INSERT INTO public.service_packs (service_code,code,label,kind,quantity,price_htg,sort,active) VALUES " + ",".join(f"('xbox_usa','xbox_{v}_usd','Xbox {v} USD','gift_card',{v},{p},{i+1},true)" for i,(v,c,p) in enumerate(rows)) + " ON CONFLICT DO NOTHING"
costs = "INSERT INTO public.gift_pack_costs (service_code,pack_code,cost_usd,provider_category,provider_offer_id) VALUES " + ",".join(f"('xbox_usa','xbox_{v}_usd',{c},'xbox_us','{v}_usd')" for v,c,p in rows) + " ON CONFLICT DO NOTHING"
work = "DO $m$ DECLARE d text; BEGIN SELECT pg_get_functiondef('public.nova_gc_work(integer)'::regprocedure) INTO d; IF d NOT LIKE '%xbox_usa%' THEN EXECUTE replace(d, '''playstation_usa'')', '''playstation_usa'',''xbox_usa'')'); END IF; END $m$"
open('db/migrations/0056_xbox.sql','w',encoding='utf-8').write("-- Cartes Xbox USA (FowGame). Activer après la mise en ligne : UPDATE public.services SET is_active = true WHERE code = 'xbox_usa';\n" + ";\n".join([svc,packs,costs,work]) + ";\n")
