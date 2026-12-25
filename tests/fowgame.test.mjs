import test from 'node:test';
import assert from 'node:assert/strict';
import { fulfilFowgame } from '../src/fowgame.js';

const job = { order_id: '11111111-1111-4111-8111-111111111111', pack_kind: 'diamonds', pack_quantity: 110, pack_label: '110', cost_usd: 0.75, player_id: '123456789' };
const env = { FOWGAME_API_KEY: 'x', FOWGAME_FF_ITEMS: '{"110":"abc"}' };
const ok = async () => ({});
function fake({ existing = [], price = 0.75, balance = 5, state = 'done' } = {}) {
  const posts = [], calls = [];
  const sql = async s => { calls.push(s.join('?').match(/nova_ff_\w+/)[0]); return []; };
  const fetchImpl = async (url, o) => {
    let d;
    if (url.includes('clientOrderId=')) d = { orders: existing };
    else if (url.includes('/catalog/')) d = { item: { fields: ['userId'], priceUsd: price, inStock: true, purchasable: true } };
    else if (url.endsWith('/balance')) d = { availableUsd: balance, paused: false };
    else { posts.push(JSON.parse(o.body)); d = { id: 'o1', state }; }
    return { ok: true, status: 200, json: async () => d };
  };
  return { posts, calls, run: (e = env, v = ok) => fulfilFowgame(e, sql, fetchImpl, job, v) };
}

test('achète une seule fois et termine', async () => {
  const f = fake(); assert.equal((await f.run()).done, true);
  assert.equal(f.posts[0].clientOrderId, job.order_id);
  assert.deepEqual(f.calls, ['nova_ff_set_ref', 'nova_ff_complete']);
});
test('reprend une commande existante sans racheter', async () => {
  const f = fake({ existing: [{ id: 'o1', state: 'done' }] }); await f.run();
  assert.equal(f.posts.length, 0);
});
test('ne commande pas : article absent, prix trop haut, solde vide, compte invalide', async () => {
  for (const [f, e, v] of [[fake(), { ...env, FOWGAME_FF_ITEMS: '' }], [fake({ price: 2 })], [fake({ balance: 0 })], [fake(), env, async () => ({ invalid: 'hors NA' })]]) {
    await f.run(e, v); assert.equal(f.posts.length, 0);
  }
});
test('échec fournisseur : remboursement', async () => {
  assert.equal((await fake({ state: 'failed' }).run()).refunded, true);
});
