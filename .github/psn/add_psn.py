def sub(path, old, new, count=1):
    s = open(path, encoding='utf-8').read()
    assert s.count(old) >= 1, (path, old)
    open(path, 'w', encoding='utf-8').write(s.replace(old, new, count))

def line_after(path, start, make):
    s = open(path, encoding='utf-8').read()
    lines = s.split('\n')
    i = [n for n, l in enumerate(lines) if l.strip().startswith(start)]
    assert len(i) == 1, (path, start)
    lines.insert(i[0] + 1, make)
    open(path, 'w', encoding='utf-8').write('\n'.join(lines))

o = 'src/order.js'
line_after(o, "const isNintendo =", "  const isPSN = service.code === 'playstation_usa';")
sub(o, "isApple || isNetflix || isNintendo || isFF", "isApple || isNetflix || isNintendo || isPSN || isFF")
sub(o, "isApple || isNetflix || isNintendo ? appleLabel", "isApple || isNetflix || isNintendo || isPSN ? appleLabel")
line_after(o, ": isNintendo ? 'Je confirme", "    : isPSN ? 'Je confirme que mon compte PlayStation (PSN) est un compte des États-Unis.'")
line_after(o, "${isNintendo ? '<div class=\"nbo-disclaimer\">", "    ${isPSN ? '<div class=\"nbo-disclaimer\">Carte en USD : utilisable uniquement avec un compte PlayStation (PSN) des <strong>États-Unis</strong>. Vérifie la région de ton compte avant l’achat. Les codes livrés ne sont pas remboursables.</div>' : ''}")
line_after(o, "${isNintendo ? '<details", "    ${isPSN ? '<details class=\"nbo-description\"><summary>Description – comment utiliser ta carte ?</summary><p>Après livraison, récupère ton code dans « Mes Gift Codes ». Ouvre le PlayStation Store avec ton compte PSN des États-Unis, choisis « Utiliser des codes », puis saisis le code.</p></details>' : ''}")

sub('src/main.js', "name:'Nintendo eShop USA',category:'gift',symbol:'N',style:'gift'}", "name:'Nintendo eShop USA',category:'gift',symbol:'N',style:'gift'},\n  {code:'playstation_usa',isActive:false,name:'PlayStation USA',category:'gift',symbol:'PS',style:'gift'}")
sub('src/home.js', "'Netflix, Apple, Nintendo eShop USA'", "'Netflix, Apple, Nintendo, PlayStation USA'")

g = 'src/fowgame-giftcards.js'
sub(g, "nintendo_eshop_usa: /nintendo/i };", "nintendo_eshop_usa: /nintendo/i, playstation_usa: /playstation|psn/i };\nconst SEARCH = { netflix_card_usd: ['Netflix'], nintendo_eshop_usa: ['Nintendo'], playstation_usa: ['PSN', 'PlayStation'] };")
# Le libellé peut être « 15 USD », « $15 Netflix gift card » ou « USD 30 PlayStation®Store Wallet gift card ».
sub(g, r"const m = String(label || '').match(/^\s*(?:\$\s*(\d+)|(\d+)\s*(?:USD|\$))\s*$/i);",
       r"const m = String(label || '').match(/^\s*(?:(?:\$|USD)\s*(\d+)|(\d+)\s*(?:USD|\$))(?:\s+\D*gift\s*card)?\s*$/i);")
sub(g, "// Valeur faciale : « 15 USD », « $15 » ou « 15$ » uniquement.", "// Valeur faciale : « 15 USD », « $15 », « 15$ », suivie au plus d'un nom « … gift card ».")
s = open(g, encoding='utf-8').read()
a = s.index("    const brand = job.service_code === 'netflix_card_usd'")
b = s.index("    const item = findCard(items, job);")
s = s[:a] + """    let items = [];
    for (const q of SEARCH[job.service_code]) {
      items = (await fow(env, fetchImpl, 'GET', '/catalog?q=' + q + '&limit=200')).items || [];
      if (sameCards(items, job).length) break;
    }
""" + s[b:]
open(g, 'w', encoding='utf-8').write(s)
