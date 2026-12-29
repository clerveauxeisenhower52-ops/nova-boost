import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFreeFireMena, sweepFreeFireEu } from '../src/route-lvlkey.js';
import { gameOf } from '../src/lvlkey-retrouve.js';
import { checkEuPlayer } from '../src/freefire-eu.js';

const job = { order_id: 'o1', service_code: 'free_fire_eu', player_id: '123456789', pack_code: 'ffe-100', pack_kind: 'diamonds', pack_quantity: '100', cost_usd: 0.92, created_at: new Date().toISOString() };
const env = { LVLKEY_API_KEY: 'essai' };
const ok = async () => ({});

function world({ category = 'Free Fire (Europe)', name = '100 Diamonds', price = 0.92, balance = 100, account = ok, patch = {} } = {}) {
  const bought = [], calls = {};
  const sql = async (strings, ...v) => {
    const fn = strings[0].match(/nova_\w+/)[0];
    calls[fn] = v;
    return [{ r: { ok: true } }];
  };
  const res = data => ({ ok: true, status: 200, json: async () => data });
  const fetchImpl = async (url, opt = {}) => {
    assert.ok(url.startsWith('https://lvlkey.com/'), 'lvlkey seul');
    if (opt.method === 'POST') { bought.push(JSON.parse(opt.body)); return res({ ok: true, order: { token: 't1', status: 'delivered' } }); }
    if (url.endsWith('/topups')) return res({ ok: true, items: [{ category_id: 'la', name: 'Free Fire (Latin America)' }, { category_id: 'me', name: category }] });
    if (url.includes('/topups/la')) assert.fail('jamais le serveur LATAM');
    if (url.includes('/topups/')) return res({ ok: true, fields: [{ key: 'player_id' }], offers: [{ offer_id: 'a', name, price }] });
    return res({ ok: true, balance });
  };
  const j = { ...job, ...patch };
  return { bought, calls, sql, fetchImpl, run: () => routeFreeFireMena(env, sql, fetchImpl, j, account) };
}

test('diamants : achat lvlkey avec référence anti-doublon', async () => {
  const w = world(); await w.run();
  assert.equal(w.bought.length, 1);
  assert.equal(w.bought[0].client_ref, 'o1');
  assert.ok(w.calls.nova_ff_complete);
});
for (const [code, name] of [['ffe-lite', 'Weekly Lite'], ['ffe-weekly', 'Weekly Membership'], ['ffe-monthly', 'Monthly Membership'], ['ffe-evo3', 'Evo Access 3D'], ['ffe-evo7', 'Evo Access 7D'], ['ffe-evo30', 'Evo Access 30D']]) {
  test(code + ' reconnu', async () => {
    const w = world({ name, price: 2, patch: { pack_code: code, pack_kind: 'subscription', pack_quantity: null, cost_usd: 2 } });
    await w.run(); assert.equal(w.bought.length, 1);
  });
}
test('autre montant : rien acheté, commande en attente', async () => {
  const w = world({ name: '231 Diamonds' }); await w.run();
  assert.deepEqual(w.bought, []); assert.ok(w.calls.nova_ff_hold); assert.ok(!w.calls.nova_ff_fail);
});
test('offre disparue depuis plus de 10 minutes : remboursement', async () => {
  const w = world({ name: '231 Diamonds', patch: { created_at: new Date(Date.now() - 11 * 60000).toISOString() } }); await w.run();
  assert.ok(w.calls.nova_ff_fail);
});
test('prix trop élevé : rien acheté', async () => {
  const w = world({ price: 1.5 }); await w.run(); assert.deepEqual(w.bought, []);
});
test('solde insuffisant : noté pour la recharge', async () => {
  const w = world({ balance: 0.2 }); await w.run();
  assert.deepEqual(w.bought, []); assert.equal(w.calls.nova_lvl_missed[1], 0.92);
});
test('compte invalide : remboursé sans achat', async () => {
  const w = world({ account: async () => ({ invalid: 'x' }) }); await w.run();
  assert.deepEqual(w.bought, []); assert.ok(w.calls.nova_ff_fail);
});
test('balayage', async () => {
  const w = world();
  const sql = async (s, ...v) => s[0].includes('nova_ffe_work') ? [{ r: { new: [job] } }] : w.sql(s, ...v);
  const r = await sweepFreeFireEu(env, sql, ok, w.fetchImpl);
  assert.equal(r.processed, 1); assert.equal(w.bought.length, 1);
});
test('achat perdu retrouvable', () => {
  assert.ok(gameOf(job).category.test('Free Fire Europe'));
  assert.ok(!gameOf(job).category.test('Free Fire (Latin America)'));
  assert.ok(gameOf({ ...job, pack_code: 'ffe-evo7', pack_kind: 'pass', pack_quantity: null }).offer.test('Evo Access 7D'));
});
test('vérification du joueur : région EU seulement', async () => {
  const g2 = region => async (url, opt) => {
    assert.equal(JSON.parse(opt.body).game, 'freefire_eu');
    return { ok: true, status: 200, json: async () => ({ valid: 'valid', name: 'Ali', region }) };
  };
  assert.equal((await checkEuPlayer({}, '123456789', g2('EU'))).status, 'valid');
  assert.equal((await checkEuPlayer({}, '123456789', g2('NA'))).status, 'wrong_region');
  assert.equal((await checkEuPlayer({}, '123456789', g2(''))).status, 'unavailable');
});
