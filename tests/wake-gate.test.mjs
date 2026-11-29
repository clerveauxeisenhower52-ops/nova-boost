import test from 'node:test';
import assert from 'node:assert/strict';
import { economyEnabled, wakesGate, touchWake, shouldRunSweep } from '../src/wake-gate.js';

const MIN = 60000;

function fakeKv({ failGet = false, failPut = false } = {}) {
  const store = new Map();
  const counts = { get: 0, put: 0 };
  return {
    store,
    counts,
    async get(key) { counts.get++; if (failGet) throw new Error('KV en panne'); return store.has(key) ? store.get(key) : null; },
    async put(key, value) { counts.put++; if (failPut) throw new Error('KV en panne'); store.set(key, value); }
  };
}
const envOn = (kv, extra = {}) => ({ ECONOMY_MODE: 'true', WAKE: kv, ...extra });

test('mode éteint ou KV absent : on balaye toujours (comportement actuel)', async () => {
  const kv = fakeKv();
  assert.equal(economyEnabled({ WAKE: kv }), false);
  assert.equal(economyEnabled({ ECONOMY_MODE: 'false', WAKE: kv }), false);
  assert.equal(economyEnabled({ ECONOMY_MODE: 'true' }), false);
  assert.equal(await shouldRunSweep({ WAKE: kv }, 'main', 1000), true);
  assert.equal(await shouldRunSweep({ ECONOMY_MODE: 'true' }, 'payout', 1000), true);
  assert.equal(kv.counts.get + kv.counts.put, 0, 'aucune lecture ni écriture KV quand le mode est éteint');
});

test('quelles requêtes ouvrent la fenêtre', () => {
  assert.equal(wakesGate('POST', '/api/orders'), true);
  assert.equal(wakesGate('PATCH', '/api/admin/orders/1'), true);
  assert.equal(wakesGate('GET', '/api/payout/status'), true);
  assert.equal(wakesGate('GET', '/api/payout/config'), true);
  assert.equal(wakesGate('GET', '/api/services'), false);
  assert.equal(wakesGate('HEAD', '/api/services'), false);
  assert.equal(wakesGate('OPTIONS', '/api/orders'), false);
  assert.equal(wakesGate('POST', '/forgot-password'), false);
  assert.equal(wakesGate('GET', '/'), false);
});

test('rien à faire : un seul balayage de secours, puis on saute jusqu\'au suivant', async () => {
  const kv = fakeKv();
  const env = envOn(kv);
  const t0 = 10_000 * MIN;
  assert.equal(await shouldRunSweep(env, 'main', t0), true);          // secours (premier passage)
  assert.equal(await shouldRunSweep(env, 'main', t0 + 1 * MIN), false);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 19 * MIN), false);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 20 * MIN), true); // secours suivant (20 min)
  assert.equal(await shouldRunSweep(env, 'main', t0 + 21 * MIN), false);
});

test('les secours « main » et « payout » sont indépendants', async () => {
  const env = envOn(fakeKv());
  const t0 = 10_000 * MIN;
  assert.equal(await shouldRunSweep(env, 'main', t0), true);
  assert.equal(await shouldRunSweep(env, 'payout', t0), true);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 2 * MIN), false);
  assert.equal(await shouldRunSweep(env, 'payout', t0 + 2 * MIN), false);
});

test('une action client ouvre une fenêtre de 15 min, puis retour au repos', async () => {
  const env = envOn(fakeKv());
  const t0 = 10_000 * MIN;
  await shouldRunSweep(env, 'main', t0 - 5 * MIN);                      // secours déjà consommé
  assert.equal(await shouldRunSweep(env, 'main', t0), false);
  await touchWake(env, t0);                                             // commande créée
  assert.equal(await shouldRunSweep(env, 'main', t0 + 1 * MIN), true);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 14 * MIN), true);
  // Fenêtre finie à t0 + 15 : le secours (dernier passage à t0 - 5, donc dû dès t0 + 15) passe une fois, puis plus rien.
  assert.equal(await shouldRunSweep(env, 'main', t0 + 16 * MIN), true);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 17 * MIN), false);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 30 * MIN), false);
});

test('la fenêtre est prolongée si l\'activité continue, avec peu d\'écritures KV', async () => {
  const kv = fakeKv();
  const env = envOn(kv);
  const t0 = 10_000 * MIN;
  await touchWake(env, t0);
  const afterFirst = kv.counts.put;
  for (let i = 1; i <= 5; i++) await touchWake(env, t0 + i * MIN);      // 5 actions en 5 minutes
  assert.equal(kv.counts.put, afterFirst, 'pas de réécriture tant que la fenêtre a plus de la moitié de son temps');
  await touchWake(env, t0 + 9 * MIN);                                   // il reste moins de la moitié : on prolonge
  assert.equal(kv.counts.put, afterFirst + 1);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 22 * MIN), true);
});

test('réglages personnalisés', async () => {
  const env = envOn(fakeKv(), { ECONOMY_WAKE_MINUTES: '5', ECONOMY_BACKUP_MINUTES: '60' });
  const t0 = 10_000 * MIN;
  await shouldRunSweep(env, 'main', t0 - 1 * MIN);
  await touchWake(env, t0);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 4 * MIN), true);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 6 * MIN), false);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 58 * MIN), false);
  assert.equal(await shouldRunSweep(env, 'main', t0 + 60 * MIN), true);   // secours dû 60 min après t0 - 1
  const bad = envOn(fakeKv(), { ECONOMY_WAKE_MINUTES: 'abc', ECONOMY_BACKUP_MINUTES: '-3' });
  await touchWake(bad, t0);
  assert.equal(await shouldRunSweep(bad, 'main', t0 + 14 * MIN), true, 'valeurs invalides : retour aux valeurs par défaut');
});

test('KV en panne : on balaye comme avant, sans planter', async () => {
  const env = envOn(fakeKv({ failGet: true, failPut: true }));
  assert.equal(await shouldRunSweep(env, 'main', 1000), true);
  await assert.doesNotReject(() => touchWake(env, 1000));
});
