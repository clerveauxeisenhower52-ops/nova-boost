import test from 'node:test';
import assert from 'node:assert/strict';
import { lvlSqlWithNetflix75 } from '../src/lvlkey-netflix.js';

const base = missing => async strings => {
  const name = strings[0].match(/nova_\w+/)[0];
  if (name === 'nova_lvl_jeux_needed' && missing) throw new Error('absente');
  return [{ r: { nova_lvl_needed: 1, nova_lvl_netflix_needed: 2, nova_lvl_jeux_needed: 4 }[name] }];
};
const needed = async missing => (await lvlSqlWithNetflix75({}, base(missing))`SELECT public.nova_lvl_needed() AS r`)[0].r;

test('la recharge compte Free Fire et PUBG', async () => assert.equal(await needed(false), 7));
test('sans la migration, le reste est compté', async () => assert.equal(await needed(true), 3));
