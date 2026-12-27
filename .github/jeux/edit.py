def sub(p, a, b):
    s = open(p, encoding='utf-8').read()
    assert s.count(a) == 1, (p, a)
    open(p, 'w', encoding='utf-8').write(s.replace(a, b))
r = 'src/route-lvlkey.js'
sub(r, "if (!(balance >= price)) return { reason: 'solde insuffisant' };\n  return { price, category, offer };",
       "if (!(balance >= price)) return { reason: 'solde insuffisant', short: price };\n  return { price, category, offer };")
sub(r, ": { reason: q.reason || 'prix trop élevé ou anormal (' + q.price + ')' };",
       ": { reason: q.reason || 'prix trop élevé ou anormal (' + q.price + ')', short: q.short };")
sub(r, "  // À prix égal, FowGame : sa clé anti-doublon est plus sûre.\n",
       """  // lvlkey serait choisi mais son solde manque : on le note pour la recharge, sans faire attendre le client.
  if (l.short >= cost * FOW_MIN && l.short <= cost * MAX && !(f.price <= l.short)) {
    try { await sql`SELECT public.nova_lvl_missed(${job.order_id}::uuid, ${l.short}) AS r`; }
    catch (e) { console.error('lvlkey manque non noté :', e?.message || e); }
  }
  // À prix égal, FowGame : sa clé anti-doublon est plus sûre.
""")
n = 'src/lvlkey-netflix.js'
sub(n, "const [bs, nf] = await Promise.all([sql(strings, ...values), sql`SELECT public.nova_lvl_netflix_needed() AS r`]);",
"""const [bs, nf, games] = await Promise.all([
        sql(strings, ...values),
        sql`SELECT public.nova_lvl_netflix_needed() AS r`,
        // Free Fire et PUBG ; 0 si la fonction n'existe pas encore.
        Promise.resolve(sql`SELECT public.nova_lvl_jeux_needed() AS r`).catch(() => [])
      ]);""")
sub(n, "return [{ r: (Number(bs[0]?.r) || 0) + (Number(nf[0]?.r) || 0) }];",
       "return [{ r: (Number(bs[0]?.r) || 0) + (Number(nf[0]?.r) || 0) + (Number(games[0]?.r) || 0) }];")
