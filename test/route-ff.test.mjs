import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFreeFire, sweepFreeFireFowgame } from '../src/fowgame.js';

const job = { order_id: 'o1', player_id: '123456789', pack_code: 'ff-110', pack_label: '110 💎', pack_kind: 'diamonds', pack_quantity: '110', fazer_product: '110 Diamonds', fazer_offer_id: '110_diamonds', cost_usd: 1 };
const env = { FOWGAME_API_KEY: 'essai', FAZERCARDS_API_KEY: 'essai', FOWGAME_FF_ITEMS: '{"110":"item"}' };
const valid = async () => ({});

function world({ fowPrice = 1, fzPrice = 1.05, fowStock = true, fzBalance = 100, route = null, fzName = '110 Diamonds' } = {}) {
  const bought = [], sqlCalls = [], state = { route, held: null };
  const sql = async (strings, ...v) => {
    const name = strings[0].match(/nova_\w+/)[0];
    sqlCalls.push(name);
    if (name === 'nova_gc_claim') { if (v[1]) state.route ||= v[1]; return [{ r: state.route }]; }
    if (name === 'nova_ff_hold') state.held = v[1];
    return [{ r: { ok: true } }];
  };
  const res = data => ({ ok: true, status: 200, json: async () => data });
  const fetchImpl = async (url, opt = {}) => {
    const post = opt.method === 'POST';
    if (url.includes('fowgame')) {
      if (post) { bought.push('fow'); return res({ id: 'f1', state: 'processing' }); }
      if (url.includes('clientOrderId')) return res({ orders: [] });
      if (url.includes('/catalog/')) return res({ item: { fields: ['userId'], priceUsd: fowPrice, inStock: fowStock } });
      return res({ availableUsd: 100 });
    }
    assert.ok(!url.includes('validate-id'), 'la vérification ne doit pas partir chez FazerCards');
    if (post) { bought.push('fzr'); assert.equal(opt.headers['Idempotency-Key'], 'o1'); return res({ ok: true, order: { id: 'z1', status: 'completed' } }); }
    if (url.includes('/topups/offers')) return res({ ok: true, offers: [{ offer_id: '110_diamonds', name: fzName, price_usd: fzPrice }] });
    if (url.includes('/topups')) return res({ ok: true, items: [{ category_id: 'c', name: 'Free Fire (LATAM)' }] });
    if (url.includes('/orders/')) return res({ ok: true, order: { status: 'completed' } });
    return res({ ok: true, balance: fzBalance });
  };
  return { bought, state, sql, sqlCalls, fetchImpl, run: (v = valid) => routeFreeFire(env, sql, fetchImpl, job, v) };
}
const check = async (options, expected) => { const w = world(options); await w.run(); assert.deepEqual(w.bought, expected); return w; };

test('le moins cher gagne', async () => {
  await check({ fowPrice: 1, fzPrice: 1.05 }, ['fow']);
  await check({ fowPrice: 1.05, fzPrice: 1 }, ['fzr']);
  await check({ fowPrice: 1, fzPrice: 1 }, ['fow']);
});
test('secours', async () => {
  await check({ fowStock: false }, ['fzr']);
  await check({ fowPrice: 1.05, fzPrice: 1, fzBalance: 0 }, ['fow']);
});
test('offre FazerCards d’un autre montant : jamais choisie', async () => {
  const w = await check({ fowPrice: 1.05, fzPrice: 1, fzName: '572 Diamonds' }, ['fow']);
  assert.equal(w.state.route, 'fow');
});
test('trop cher partout', async () => assert.match((await check({ fowPrice: 1.2, fzPrice: 1.2 }, [])).state.held, /Aucun fournisseur/));
test('compte invalide : remboursé, rien acheté', async () => {
  const w = world();
  await w.run(async () => ({ invalid: 'x' }));
  assert.deepEqual(w.bought, []);
  assert.ok(w.sqlCalls.includes('nova_ff_fail'));
});
test('la commande reste chez son fournisseur', async () => {
  await check({ fowPrice: 1.05, fzPrice: 1, route: 'fow' }, ['fow']);
  await check({ fowPrice: 1, fzPrice: 1.05, route: 'fzr' }, ['fzr']);
});
test('suivi d’une commande FazerCards', async () => {
  const w = world();
  const sql = async (strings, ...v) => strings[0].includes('nova_ff_work') ? [{ r: { new: [], track: [{ order_id: 'o1', provider_reference: 'z1' }] } }] : w.sql(strings, ...v);
  await sweepFreeFireFowgame(env, sql, valid, w.fetchImpl);
  assert.ok(w.sqlCalls.includes('nova_ff_complete'));
});
