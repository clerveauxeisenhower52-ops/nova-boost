import test from 'node:test';
import assert from 'node:assert/strict';
import { syncPoppoCosts } from '../src/fowgame-costs.js';

const items = [
  { id: 'a', nameEn: 'Poppo Live', labelEn: '7,000 Coins', priceUsd: 0.75 },
  { id: 'b', nameEn: 'Poppo Live', labelEn: '21,000 Coins', priceUsd: 2.23, inStock: false }
];
const packs = [{ code: 'poppo-7000', quantity: 7000 }, { code: 'poppo-21000', quantity: 21000 }];
const env = { POPPO_PROVIDER: 'fowgame', FOWGAME_API_KEY: 'k' };

test('Poppo : coûts envoyés en une seule requête, packs sans stock ignorés', async () => {
  const calls = [];
  const sql = async (strings, ...values) => {
    calls.push(values);
    return calls.length === 1 ? [{ r: packs }] : [{ code: 'poppo-7000', cost: '0.75', r: { status: 'updated' } }];
  };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ items, total: 2 }) });
  const out = await syncPoppoCosts(env, fetchImpl, sql);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1][0]), [{ code: 'poppo-7000', cost: 0.75 }]);
  assert.equal(out['poppo-7000'], 'updated');
  assert.equal(out['poppo-21000'], 'no_price');
});

test('Poppo : rien si FowGame n’est pas le fournisseur', async () => {
  const sql = async () => { throw new Error('ne doit pas être appelé'); };
  assert.deepEqual(await syncPoppoCosts({}, sql, sql), { service: 'poppo_live' });
});
