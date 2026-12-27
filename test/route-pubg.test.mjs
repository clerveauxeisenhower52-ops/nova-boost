import test from 'node:test';
import assert from 'node:assert/strict';
import { routePubg } from '../src/route-lvlkey.js';

const job = { order_id: 'o1', player_id: '5123456789', pack_code: 'pubg-60', pack_label: '60 UC', pack_quantity: '60', fazer_product: '60 UC', fazer_offer_id: '60_uc', cost_usd: 1 };
const env = { FOWGAME_API_KEY: 'essai', LVLKEY_API_KEY: 'essai', FOWGAME_FF_ITEMS: '{"pubg-60":"item"}' };
const ok = async () => ({});

function world({ fowPrice = 1.08, lvPrice = 1, fowStock = true, fowDown = false, lvBalance = 100, lvName = '60 UC', route = null, lvError = 0 } = {}) {
  const bought = [], state = { route, held: null, failed: false };
  const sql = async (strings, ...v) => {
    const name = strings[0].match(/nova_\w+/)[0];
    if (name === 'nova_gc_claim') { if (v[1]) state.route ||= v[1]; return [{ r: state.route }]; }
    if (name === 'nova_ff_hold') state.held = v[1];
    if (name === 'nova_ff_fail') state.failed = true;
    if (name === 'nova_ff_set_ref') state.marked = true;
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
    if (post) {
      bought.push('lvl');
      assert.ok(state.marked, 'la commande doit être marquée avant l’achat');
      if (lvError) return { ok: false, status: lvError, json: async () => ({ ok: false, error: 'x' }) };
      return res({ ok: true, order: { token: 't1', status: 'delivered' } });
    }
    if (url.endsWith('/topups')) return res({ ok: true, items: [{ category_id: 'pubg_mobile_auto', name: 'PUBG Mobile' }] });
    if (url.includes('/topups/')) return res({ ok: true, fields: [{ key: 'player_id' }], offers: [{ offer_id: 'a', name: lvName, price: lvPrice }] });
    return res({ ok: true, balance: lvBalance });
  };
  return { bought, state, run: (account = ok, fowCheck = ok) => routePubg(env, sql, fetchImpl, job, account, fowCheck) };
}
const check = async (options, expected) => { const w = world(options); await w.run(); assert.deepEqual(w.bought, expected); return w; };

test('le moins cher gagne', async () => {
  await check({ fowPrice: 1.08, lvPrice: 1 }, ['lvl']);
  await check({ fowPrice: 1, lvPrice: 1.05 }, ['fow']);
});
test('secours', async () => {
  await check({ lvBalance: 0 }, ['fow']);
  await check({ fowStock: false, fowPrice: 0.95 }, ['lvl']);
  await check({ fowDown: true }, ['lvl']);
});
test('offre d’un autre montant : jamais choisie', () => check({ lvName: '325 UC' }, ['fow']));
test('trop cher partout', async () => assert.match((await check({ fowPrice: 1.3, lvPrice: 1.3 }, [])).state.held, /Aucun fournisseur/));
test('compte invalide : remboursé, rien acheté', async () => {
  const w = world();
  await w.run(async () => ({ invalid: 'x' }));
  assert.deepEqual(w.bought, []);
  assert.ok(w.state.failed);
});
test('la commande reste chez son fournisseur', async () => {
  await check({ route: 'fow' }, ['fow']);
  await check({ fowPrice: 1, lvPrice: 1.05, route: 'lvl' }, ['lvl']);
});
test('refus lvlkey : remboursé ; panne 5xx : ni remboursé ni racheté', async () => {
  assert.ok((await check({ lvError: 400 }, ['lvl'])).state.failed);
  assert.ok(!(await check({ lvError: 502 }, ['lvl'])).state.failed);
});
