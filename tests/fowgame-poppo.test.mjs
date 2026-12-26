import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coinCount, findPoppoItem, poppoOnFowgame } from '../src/fowgame-poppo.js';

test('libellés Coins', () => {
  assert.equal(coinCount('7,000 Coins'), 7000);
  assert.equal(coinCount('7 000 монет'), 7000);
  assert.equal(coinCount('7,000 Coins bonus'), null);
});
test('article unique, sinon rien', () => {
  const a = { id: 'a', nameEn: 'Poppo Live', labelEn: '7,000 Coins' };
  assert.equal(findPoppoItem([a], 7000), a);
  assert.equal(findPoppoItem([a, { ...a, id: 'b' }], 7000), null);
  assert.equal(findPoppoItem([a], 1000), null);
});
test('désactivé par défaut', () => {
  const env = { FOWGAME_API_KEY: 'k', POPPO_AUTOFULFIL: 'true', POPPO_AUTOFULFIL_APPROVED: 'true' };
  assert.equal(poppoOnFowgame(env), false);
  assert.equal(poppoOnFowgame({ ...env, POPPO_PROVIDER: 'fowgame' }), true);
});
