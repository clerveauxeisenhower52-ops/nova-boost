import test from 'node:test';
import assert from 'node:assert/strict';
import { shop2topupAsFazer } from '../src/s2t-ff.js';

const env = { SHOP2TOPUP_API_KEY: 'x', SHOP2TOPUP_FF_SUB_CATEGORY_ID: '5' };
const ask = async reply => {
  const f = shop2topupAsFazer(env, async () => ({ json: async () => reply }));
  const r = await f('https://x/topups/validate-id', { method: 'POST', body: JSON.stringify({ fields: { player_id: '123456' } }) });
  return { status: r.status, ...(await r.json()) };
};

test('pseudo et région', async () => {
  const r = await ask({ success: true, data: { player_name: 'Bob', region: 'na' } });
  assert.equal(r.valid, true); assert.equal(r.region, 'NA');
});
test('joueur introuvable', async () => {
  assert.equal((await ask({ success: false, error: { code: 'PLAYER_NOT_FOUND' } })).valid, false);
});
test('sans région : refusé', async () => {
  assert.equal((await ask({ success: true, data: { player_name: 'Bob' } })).status, 503);
});
