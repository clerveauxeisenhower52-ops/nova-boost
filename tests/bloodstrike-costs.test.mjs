import test from 'node:test';
import assert from 'node:assert/strict';
import { syncBloodStrikeStock } from '../src/fowgame-costs.js';
import { BS_ITEMS } from '../src/fowgame-bloodstrike.js';

test('Blood Strike : stock puis coûts FowGame et Season Pass lvlkey en une requête', async () => {
  let batch;
  const sql = async (strings, ...values) => {
    if (!strings[0].includes("e->>'code'")) return [];
    batch = JSON.parse(values[1]);
    return batch.map(e => ({ code: e.code, cost: String(e.cost), r: { status: 'updated' } }));
  };
  const fetchImpl = async url => {
    const u = String(url);
    const body = u.includes('/catalog/') ? { item: { priceUsd: 1.5, inStock: !u.endsWith(BS_ITEMS['bs-105']) } }
      : u.endsWith('/topups') ? { items: [{ category_id: 'g', name: 'Blood Strike Global' }] }
      : { offers: [{ name: 'Season Pass', price: 0.8 }] };
    return { ok: true, json: async () => body };
  };
  const out = await syncBloodStrikeStock({ FOWGAME_API_KEY: 'k', LVLKEY_API_KEY: 'l' }, fetchImpl, sql);
  assert.equal(batch.length, Object.keys(BS_ITEMS).length);
  assert.ok(!batch.some(e => e.code === 'bs-105'));
  assert.deepEqual(batch.find(e => e.code === 'bs-season'), { code: 'bs-season', cost: 0.8 });
  assert.equal(out['bs-105'], false);
  assert.equal(out.costs['bs-season'], 'updated');
});
