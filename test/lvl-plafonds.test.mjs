import test from 'node:test';
import assert from 'node:assert/strict';
import { sweepLvlkeyRefill } from '../src/lvlkey-refill.js';

// Mode essai (DRY_RUN) : aucun envoi.
async function run(needed, spent) {
  const sql = async strings => {
    const q = strings.join(' ');
    if (q.includes('nova_lvl_needed')) return [{ r: needed }];
    if (q.includes('AS spent')) return [{ spent, cooldown: false }];
    if (q.includes('nova_fow_refill_state')) return [{ r: {} }];
    return [];
  };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, balance: 0 }) });
  return sweepLvlkeyRefill({ LVLKEY_API_KEY: 'essai' }, { sql, fetch: fetchImpl });
}

test('120 $ au plus par envoi', async () => assert.equal((await run(500, 0)).would_refill_usd, 120));
test('reste du plafond du jour', async () => assert.equal((await run(500, 150)).would_refill_usd, 50));
test('plafond du jour atteint', async () => assert.equal((await run(500, 200)).error, 'plafond_journalier'));
