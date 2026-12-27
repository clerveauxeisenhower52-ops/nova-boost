import test from 'node:test';
import assert from 'node:assert/strict';
import { routeRoblox } from '../src/fowgame-giftcards.js';

const job = { order_id: '00000000-0000-0000-0000-000000000001', created_at: new Date().toISOString(), service_code: 'roblox_global', pack_code: 'robux_200', pack_label: '200 Robux', cost_usd: 3 };
const env = { FOWGAME_API_KEY: 'essai', LVLKEY_API_KEY: 'essai' };

function world({ fowPrice = 3, lvlPrice = 3.2, fowStock = true, lvlStock = 5, route = null, steal = null } = {}) {
  const bought = [], state = { route, held: null, refunded: null };
  const sql = async (strings, ...v) => {
    const q = strings[0];
    if (q.includes('nova_gc_claim')) { if (v[1]) state.route ||= steal || v[1]; return [{ r: state.route }]; }
    if (q.includes('nova_gc_hold')) state.held = v[1];
    if (q.includes('nova_gc_fail')) state.refunded = v[1];
    return [{ r: { ok: true } }];
  };
  const res = data => ({ ok: true, status: 200, json: async () => data });
  const fetchImpl = async (url, opt = {}) => {
    const post = opt.method === 'POST';
    if (url.includes('fowgame')) {
      if (post) { bought.push('fow'); return res({ id: 'f1', state: 'processing' }); }
      if (url.includes('clientOrderId')) return res({ orders: [] });
      if (url.includes('/catalog')) return res({ items: [{ id: 'a', nameEn: 'Roblox: Top-Up Card', labelEn: '200 Robux', regionEn: 'Worldwide', priceUsd: fowPrice, method: 'key', fields: [], inStock: fowStock }] });
      return res({ availableUsd: 100 });
    }
    if (post) { bought.push('lvl'); return res({ ok: true, order: { token: 't', lines: [{ codes: ['CODE'] }] } }); }
    if (url.endsWith('/giftcards')) return res({ ok: true, items: [{ category_id: 'c', name: 'Roblox Gift Card (Global)' }] });
    if (url.includes('/giftcards/')) return res({ ok: true, offers: [{ card_id: 'k', name: '200 Robux', price: lvlPrice, stock: lvlStock }] });
    return res({ ok: true, balance: 100 });
  };
  return { bought, state, run: (j = job) => routeRoblox(env, sql, fetchImpl, j) };
}
const check = async (options, expected) => { const w = world(options); await w.run(); assert.deepEqual(w.bought, expected); return w; };

test('le moins cher gagne', async () => {
  await check({ fowPrice: 3, lvlPrice: 3.2 }, ['fow']);
  await check({ fowPrice: 3.2, lvlPrice: 3 }, ['lvl']);
  await check({ fowPrice: 3, lvlPrice: 3 }, ['fow']);
});
test('secours si rupture', async () => {
  await check({ fowStock: false }, ['lvl']);
  await check({ fowPrice: 3.2, lvlPrice: 3, lvlStock: 0 }, ['fow']);
});
test('trop cher partout : rien acheté, commande gardée', async () => {
  const w = await check({ fowPrice: 3.4, lvlPrice: 3.4 }, []);
  assert.match(w.state.held, /Aucun fournisseur/);
});
test('rupture partout après 10 minutes : remboursement', async () => {
  const w = world({ fowStock: false, lvlStock: 0 });
  await w.run({ ...job, created_at: new Date(Date.now() - 11 * 60000).toISOString() });
  assert.deepEqual(w.bought, []);
  assert.ok(w.state.refunded);
});
test('jamais deux fournisseurs pour une commande', async () => {
  await check({ fowPrice: 3.2, lvlPrice: 3, route: 'fow' }, ['fow']);
  await check({ fowPrice: 3, lvlPrice: 3.2, steal: 'lvl' }, []);
  await check({ fowPrice: 3.2, lvlPrice: 3, steal: 'fow' }, []);
});
