import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFreeFire, sweepFreeFireRouted } from '../src/route-lvlkey.js';

const job = { order_id: 'o1', player_id: '123456789', pack_code: 'ff-1166', pack_label: '1166 💎', pack_kind: 'diamonds', pack_quantity: '1166', cost_usd: 7.3 };
const env = { FOWGAME_API_KEY: 'essai', LVLKEY_API_KEY: 'essai', FOWGAME_FF_ITEMS: '{"1166":"item"}' };
const ok = async () => ({});

function world({ fowPrice = 7.3, lvPrice = 7.17, name = '1,166 Diamonds', category = 'Free Fire (Latin America)' } = {}) {
  const bought = [], state = { route: null, held: null };
  const sql = async (strings, ...v) => {
    const fn = strings[0].match(/nova_\w+/)[0];
    if (fn === 'nova_gc_claim') { if (v[1]) state.route ||= v[1]; return [{ r: state.route }]; }
    if (fn === 'nova_ff_hold') state.held = v[1];
    return [{ r: { ok: true } }];
  };
  const res = data => ({ ok: true, status: 200, json: async () => data });
  const fetchImpl = async (url, opt = {}) => {
    const post = opt.method === 'POST';
    if (url.includes('fowgame')) {
      if (post) { bought.push('fow'); return res({ id: 'f1', state: 'processing' }); }
      if (url.includes('clientOrderId')) return res({ orders: [] });
      if (url.includes('/catalog/')) return res({ item: { fields: ['userId'], priceUsd: fowPrice, inStock: true } });
      return res({ availableUsd: 100 });
    }
    if (post) { bought.push('lvl'); return res({ ok: true, order: { token: 't1', status: 'delivered' } }); }
    if (url.endsWith('/topups')) return res({ ok: true, items: [{ category_id: 'bd', name: 'Free Fire (Bangladesh)' }, { category_id: 'la', name: category }] });
    if (url.includes('/topups/bd')) assert.fail('jamais le Bangladesh');
    if (url.includes('/topups/')) return res({ ok: true, fields: [{ key: 'player_id' }], offers: [{ offer_id: 'a', name, price: lvPrice }] });
    return res({ ok: true, balance: 100 });
  };
  return { bought, state, sql, fetchImpl, run: () => routeFreeFire(env, sql, fetchImpl, job, ok) };
}
const check = async (options, expected) => { const w = world(options); await w.run(); assert.deepEqual(w.bought, expected); return w; };

test('LATAM moins cher : lvlkey', () => check({}, ['lvl']));
test('FowGame moins cher', () => check({ fowPrice: 7, lvPrice: 7.17 }, ['fow']));
test('autre montant : FowGame', () => check({ name: '1,080 Diamonds' }, ['fow']));
test('pas d’édition LATAM : FowGame', () => check({ category: 'Free Fire (Brazil)' }, ['fow']));
test('balayage : nouvelle commande routée', async () => {
  const w = world();
  const sql = async (strings, ...v) => strings[0].includes('nova_ff_work') ? [{ r: { new: [job], track: [{ order_id: 'x', provider_reference: 'lvl:x' }] } }] : w.sql(strings, ...v);
  await sweepFreeFireRouted(env, sql, ok, w.fetchImpl);
  assert.deepEqual(w.bought, ['lvl']);
});
