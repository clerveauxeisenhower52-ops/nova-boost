import test from 'node:test';
import assert from 'node:assert/strict';
import { retrieveLostLvlOrders } from '../src/lvlkey-retrouve.js';

const since = new Date(Date.now() - 5 * 60000).toISOString();
const job = (service_code, pack_kind, pack_quantity) => ({ order_id: 'o', service_code, pack_code: 'p', pack_kind, pack_quantity, player_id: '123456', since });

async function run(lost, category, offer, targets = ['123456']) {
  const saved = [];
  const sql = async (strings, ...values) => {
    const name = strings[0].match(/nova_\w+/)[0];
    if (name === 'nova_lvl_save') saved.push(values.join(' '));
    return [{ r: name === 'nova_lvl_lost' ? [lost] : true }];
  };
  const fetchImpl = async (url, options) => {
    assert.equal(options.method, undefined);
    const token = url.split('/orders/')[1];
    const data = token
      ? { order: { lines: [{ qty: 1, category_name: category, offer_name: offer, target: targets[Number(token)] }] } }
      : { orders: targets.map((_, i) => ({ token: String(i), created_at: since })) };
    return { ok: true, json: async () => ({ ok: true, ...data }) };
  };
  await retrieveLostLvlOrders({ LVLKEY_API_KEY: 'essai' }, sql, fetchImpl);
  return saved;
}

const ff = job('free_fire', 'diamonds', '110');
test('Free Fire retrouvé', async () => assert.deepEqual(await run(ff, 'Free Fire (Latin America)', '110 Diamonds'), ['o 0 pubg']));
test('PUBG retrouvé', async () => assert.deepEqual(await run(job('pubg_mobile', 'uc', '60'), 'PUBG Mobile', '60 UC'), ['o 0 pubg']));
test('autre joueur : rien', async () => assert.deepEqual(await run(ff, 'Free Fire (Latin America)', '110 Diamonds', ['999999']), []));
test('deux achats possibles : rien', async () => assert.deepEqual(await run(ff, 'Free Fire (Latin America)', '110 Diamonds', ['123456', '123456']), []));
test('Season Pass retrouvé', async () => assert.deepEqual(await run({ ...job('blood_strike', 'pass', '1'), pack_code: 'bs-season' }, 'Blood Strike', 'Season Pass'), ['o 0 bs']));
