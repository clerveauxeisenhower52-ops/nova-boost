import test from 'node:test';
import assert from 'node:assert/strict';
import { fulfilStars, checkTelegramUser, refillSqlWithStars } from '../src/telegram-stars.js';

const job = { order_id: '11111111-1111-1111-1111-111111111111', username: '@durov', quantity: '50' };
function run({ state = 'done', balance = 100, unit = 0.01545, existing = null } = {}) {
  const calls = [], posts = [];
  const sql = async (s, ...v) => { calls.push(s[0].match(/nova_\w+/)[0]); return [{ r: {} }]; };
  const fetchImpl = async (url, o) => {
    let body;
    if (url.includes('/orders?')) body = { orders: existing ? [existing] : [] };
    else if (url.includes('/catalog/')) body = { item: { fields: ['username'], inStock: true, purchasable: true, topUp: { min: 50, max: 100000, unitPriceUsd: unit } } };
    else if (url.endsWith('/balance')) body = { availableUsd: balance, paused: false };
    else { posts.push(JSON.parse(o.body)); body = { id: 'abc', state }; }
    return { ok: true, status: 200, json: async () => body };
  };
  return fulfilStars({ FOWGAME_API_KEY: 'test' }, sql, fetchImpl, job).then(r => ({ r, calls, posts }));
}

test('livre et termine', async () => {
  const { r, calls, posts } = await run();
  assert.equal(r.done, true);
  assert.deepEqual(posts[0], { itemId: '3uKe7Buyod9uyMdg', amount: 50, fields: { username: 'durov' }, clientOrderId: job.order_id, expectedPriceUsd: 0.78 });
  assert.deepEqual(calls, ['nova_ff_set_ref', 'nova_ff_complete']);
});
test('échec FowGame : remboursement', async () => assert.equal((await run({ state: 'failed' })).r.refunded, true));
test('solde insuffisant : attente sans achat', async () => { const x = await run({ balance: 0 }); assert.equal(x.r.held, true); assert.equal(x.posts.length, 0); });
test('prix anormal : attente sans achat', async () => { const x = await run({ unit: 0.03 }); assert.equal(x.r.held, true); assert.equal(x.posts.length, 0); });
test('commande déjà créée : pas de second achat', async () => assert.equal((await run({ existing: { id: 'z', state: 'done' } })).posts.length, 0));
test('page t.me', async () => {
  const page = h => async () => ({ ok: true, text: async () => h });
  assert.equal((await checkTelegramUser('@durov', page('<div class="tgme_page"><div class="tgme_page_title" dir="auto"><span dir="auto">Pavel</span></div>'))).name, 'Pavel');
  assert.equal((await checkTelegramUser('nobody_here', page('<div class="tgme_page">'))).status, 'not_found');
  assert.equal((await checkTelegramUser('a b', page(''))).status, 'invalid');
});
test('recharge : ajoute les Stars en attente', async () => {
  const sql = async s => s[0].includes('stars') ? [{ r: 1000 }] : [{ r: { needed_usd: 1 } }];
  const [row] = await refillSqlWithStars(sql)`SELECT public.nova_fow_refill_state() AS r`;
  assert.ok(Math.abs(row.r.needed_usd - (1 + 1000 * 0.01545 * 1.08)) < 1e-9);
});
