import test from 'node:test';
import assert from 'node:assert/strict';
import { sweepLvlkeyTracking, saveLvlToken } from '../src/lvlkey-suivi.js';

async function run(job, order) {
  const calls = [];
  const sql = async strings => { const n = strings[0].match(/nova_\w+/)[0]; calls.push(n); return [{ r: n === 'nova_lvl_pending' ? [job] : n === 'nova_lvl_lost' ? [] : { ok: true } }]; };
  const fetchImpl = async (url, o) => { assert.equal(o.method, undefined); return { ok: true, json: async () => ({ ok: true, order }) }; };
  await sweepLvlkeyTracking({ LVLKEY_API_KEY: 'essai' }, fetchImpl, sql);
  return calls.filter(n => n !== 'nova_lvl_lost' && n !== 'nova_lvl_pending');
}
const job = kind => ({ order_id: 'o', token: 't', kind, created_at: new Date().toISOString() });

test('carte livrée plus tard', async () => assert.deepEqual(await run(job('gc'), { status: 'delivered', lines: [{ codes: ['X'] }] }), ['nova_gc_complete']));
test('Season Pass livré plus tard', async () => assert.deepEqual(await run(job('bs'), { status: 'delivered' }), ['nova_bs_complete']));
test('PUBG livré plus tard', async () => assert.deepEqual(await run(job('pubg'), { status: 'delivered' }), ['nova_ff_complete']));
test('encore payé : on attend', async () => assert.deepEqual(await run(job('bs'), { status: 'paid' }), []));
test('action demandée : alerte', async () => assert.deepEqual(await run(job('gc'), { status: 'action_required' }), ['nova_gc_flag']));
test('sans migration : numéro non gardé', async () => assert.equal(await saveLvlToken(async () => { throw new Error('absent'); }, 'o', 't', 'gc'), false));
