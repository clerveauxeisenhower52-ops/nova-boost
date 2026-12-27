import test from 'node:test';
import assert from 'node:assert/strict';
import { routePubg } from '../src/route-pubg.js';

const job = { order_id: 'o1', player_id: '5123456789', pack_code: 'pubg-60', pack_label: '60 UC', pack_quantity: '60', fazer_product: '60 UC', fazer_offer_id: '60_uc', cost_usd: 1 };
const env = { FOWGAME_API_KEY: 'essai', FAZERCARDS_API_KEY: 'essai', FOWGAME_FF_ITEMS: '{"pubg-60":"item"}' };
const ok = async () => ({});

function world({ fowPrice = 1.08, fzPrice = 1, fowStock = true, fowDown = false, fzBalance = 100, fzName = '60 UC', route = null } = {}) {
  const bought = [], state = { route, held: null, failed: false };
  const sql = async (strings, ...v) => {
    const name = strings[0].match(/nova_\w+/)[0];
    if (name === 'nova_gc_claim') { if (v[1]) state.route ||= v[1]; return [{ r: state.route }]; }
    if (name === 'nova_ff_hold') state.held = v[1];
    if (name === 'nova_ff_fail') state.failed = true;
    return [{ r: { ok: true } }];
  };
  const res = data => ({ ok: true, status: 200, json: async () => data });
  const fetchImpl = async (url, opt = {}) => {
    const post = opt.method === 'POST';
    if (url.includes('fowgame')) {
      if (fowDown) throw new Error('panne');
      if (post) { bought.push('fow'); return res({ id: 'f1', state: 'processing' }); }
      if (url.includes('clientOrderId')) return res({ orders: [] });
      if (url.includes('/catalog/')) return res({ item: { fields: ['playerId'], priceUsd: fowPrice, inStock: fowStock } });
      return res({ availableUsd: 100 });
    }
    assert.ok(!url.includes('validate-id'), 'la vérification ne doit pas partir chez FazerCards');
    if (post) { bought.push('fzr'); assert.equal(opt.headers['Idempotency-Key'], 'o1'); return res({ ok: true, order: { id: 'z1', status: 'completed' } }); }
    if (url.includes('/topups/offers')) return res({ ok: true, offers: [{ offer_id: '60_uc', name: fzName, price_usd: fzPrice }] });
    if (url.includes('/topups')) return res({ ok: true, items: [{ category_id: 'c', name: 'PUBG Mobile (Global)' }] });
    return res({ ok: true, balance: fzBalance });
  };
  return { bought, state, run: (account = ok, fowCheck = ok) => routePubg(env, sql, fetchImpl, job, account, fowCheck) };
}
const check = async (options, expected) => { const w = world(options); await w.run(); assert.deepEqual(w.bought, expected); return w; };

test('le moins cher gagne', async () => {
  await check({ fowPrice: 1.08, fzPrice: 1 }, ['fzr']);
  await check({ fowPrice: 1, fzPrice: 1.05 }, ['fow']);
});
test('secours', async () => {
  await check({ fzBalance: 0 }, ['fow']);
  await check({ fowStock: false, fowPrice: 0.95 }, ['fzr']);
  await check({ fowDown: true }, ['fzr']);
});
test('offre d’un autre montant : jamais choisie', () => check({ fzName: '325 UC' }, ['fow']));
test('trop cher partout', async () => assert.match((await check({ fowPrice: 1.3, fzPrice: 1.3 }, [])).state.held, /Aucun fournisseur/));
test('compte invalide : remboursé, rien acheté', async () => {
  const w = world();
  await w.run(async () => ({ invalid: 'x' }));
  assert.deepEqual(w.bought, []);
  assert.ok(w.state.failed);
});
test('la commande reste chez son fournisseur', async () => {
  await check({ route: 'fow' }, ['fow']);
  await check({ fowPrice: 1, fzPrice: 1.05, route: 'fzr' }, ['fzr']);
});
