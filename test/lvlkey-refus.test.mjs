import test from 'node:test';
import assert from 'node:assert/strict';
import { sweepLvlkeyTracking } from '../src/lvlkey-suivi.js';
import { isTemporary, retryLater } from '../src/lvlkey-refus.js';

async function track(kind, order) {
  const calls = [];
  const job = { order_id: 'o', token: 't', kind, created_at: new Date().toISOString() };
  const sql = async strings => { const n = strings[0].match(/nova_\w+/)[0]; calls.push(n); return [{ r: n === 'nova_lvl_pending' ? [job] : n === 'nova_lvl_lost' ? [] : { ok: true } }]; };
  await sweepLvlkeyTracking({ LVLKEY_API_KEY: 'essai' }, async () => ({ ok: true, json: async () => ({ ok: true, order }) }), sql);
  return calls.filter(n => n !== 'nova_lvl_lost' && n !== 'nova_lvl_pending');
}

test('remboursée par lvlkey : client remboursé', async () => {
  assert.deepEqual(await track('gc', { status: 'refunded' }), ['nova_gc_fail']);
  assert.deepEqual(await track('bs', { status: 'refunded' }), ['nova_bs_fail']);
  assert.deepEqual(await track('pubg', { status: 'refunded' }), ['nova_ff_fail']);
});
test('remboursée mais code présent : rien de livré', async () => assert.deepEqual(await track('gc', { status: 'refunded', lines: [{ codes: ['X'] }] }), []));
test('seuls 402 et 429 sont passagers', () => assert.deepEqual([400, 402, 409, 429, 502].filter(isTemporary), [402, 429]));
test('sans la migration : ancien comportement', async () => assert.equal(await retryLater(async () => { throw new Error('absente'); }, 'o', 402), false));
