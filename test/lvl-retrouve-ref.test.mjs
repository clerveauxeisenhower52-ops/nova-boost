import test from 'node:test';
import assert from 'node:assert/strict';
import { retrieveLostLvlOrders } from '../src/lvlkey-retrouve.js';

const since = new Date(Date.now() - 5 * 60000).toISOString();
const job = id => ({ order_id: id, service_code: 'free_fire', pack_code: 'p', pack_kind: 'diamonds', pack_quantity: '110', player_id: '123456', since });

async function run(lost, known) {
  const saved = [];
  const sql = async (strings, ...values) => {
    const name = strings[0].match(/nova_\w+/)[0];
    if (name === 'nova_lvl_save') saved.push(values.join(' '));
    return [{ r: name === 'nova_lvl_lost' ? lost : true }];
  };
  const fetchImpl = async url => {
    const ref = url.split('client_ref=')[1], token = url.split('/orders/')[1];
    if (ref && !known[ref]) return { ok: false, status: 404, json: async () => ({ ok: false }) };
    const data = ref ? { order: { token: known[ref], created_at: since } }
      : token ? { order: { lines: [{ qty: 1, category_name: 'Free Fire (LATAM)', offer_name: '110 Diamonds', target: '123456' }] } }
        : { orders: [] };
    return { ok: true, status: 200, json: async () => ({ ok: true, ...data }) };
  };
  await retrieveLostLvlOrders({ LVLKEY_API_KEY: 'essai' }, sql, fetchImpl);
  return saved;
}

test('deux commandes identiques : chacune retrouve la sienne', async () =>
  assert.deepEqual(await run([job('a'), job('b')], { a: 'ta', b: 'tb' }), ['a ta pubg', 'b tb pubg']));
test('référence inconnue : rien de rattaché au hasard', async () =>
  assert.deepEqual(await run([job('a'), job('b')], {}), []));
