def sub(p, a, b):
    s = open(p, encoding='utf-8').read()
    assert s.count(a) == 1, (p, a)
    open(p, 'w', encoding='utf-8').write(s.replace(a, b))
r = 'src/lvlkey-refill.js'
sub(r, "const MAX_ONE = 90, DAILY_MAX = 200;\n", "")
sub(r, "  if (amount > MAX_ONE) { await alert('plafond', `Il manque ${amount} $, plafond ${MAX_ONE} $.`); return { error: 'plafond' }; }\n", "")
sub(r, "    coalesce(sum(amount) FILTER (WHERE tx_hash IS NOT NULL AND created_at > now() - interval '24 hours'), 0) AS spent,\n", "")
sub(r, "  if (Number(recent.spent) + amount > DAILY_MAX) { await alert('jour', `Plafond de ${DAILY_MAX} $ par 24 h atteint.`); return { error: 'plafond_journalier' }; }\n", "")
m = 'db/migrations/0063_lvl_jeux.sql'
sub(m, "SELECT least(coalesce(sum((o.metadata->>'lvl_manque')::numeric), 0), 60) FROM", "SELECT coalesce(sum((o.metadata->>'lvl_manque')::numeric), 0) FROM")
sub(m, "(24 h au plus, 60 $ au plus)", "(24 h au plus)")
