import test from 'node:test';
import assert from 'node:assert/strict';
import { sweepLvlkeyRefill } from '../src/lvlkey-refill.js';

function setup(active, release = async () => [{ r: 1 }]) {
  const calls = [];
  const sql = async strings => {
    const q = strings.join('?');
    if (q.includes('SELECT * FROM public.lvlkey_refills')) return active ? [active] : [];
    if (q.includes('nova_lvl_release')) { calls.push('release'); return release(); }
    if (q.includes('UPDATE public.lvlkey_refills')) { calls.push('end'); return []; }
    calls.push('autre'); return [{ r: 0 }];
  };
  const fetch = async url => ({ ok: true, json: async () => String(url).includes('binance') ? { result: { status: '0x1' } }
    : String(url).endsWith('/balance') ? { ok: true, balance: 4.86 } : { ok: true, orders: [] } });
  return { calls, run: () => sweepLvlkeyRefill({ LVLKEY_API_KEY: 'essai' }, { sql, fetch, confirmOnly: true }) };
}
const row = { id: 'r', status: 'sent', tx_hash: '0x1', amount: '4.78', balance_before: '0.08', created_at: new Date().toISOString() };

test('recharge créditée : commandes relancées', async () => {
  const s = setup(row);
  assert.deepEqual(await s.run(), { status: 'completed' });
  assert.deepEqual(s.calls, ['end', 'release']);
});
test('sans la migration : la recharge se termine quand même', async () => {
  const s = setup(row, async () => { throw Object.assign(new Error('absente'), { code: '42883' }); });
  assert.deepEqual(await s.run(), { status: 'completed' });
});
test('vérification seule : jamais de nouvel envoi', async () => {
  const s = setup(null);
  assert.deepEqual(await s.run(), { idle: true });
  assert.deepEqual(s.calls, []);
});
