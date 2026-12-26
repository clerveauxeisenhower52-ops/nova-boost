import test from 'node:test';
import assert from 'node:assert/strict';
import { findCard, robuxValue } from '../src/fowgame-giftcards.js';
import { isLvlCard } from '../src/lvlkey-netflix.js';

const job = { service_code: 'roblox_global', pack_code: 'robux_50', pack_label: '50 Robux', cost_usd: 0.58 };
const item = extra => ({ id: 'a', nameEn: 'Roblox: Top-Up Card', labelEn: '50 Robux', regionEn: 'Worldwide', priceUsd: 0.58, method: 'key', fields: [], ...extra });

test('montant en Robux exact', () => {
  assert.equal(robuxValue('11 000 Robux'), 11000);
  assert.equal(robuxValue('50 Robux'), 50);
  assert.equal(robuxValue('50 USD'), null);
});

test('FowGame : seule la carte mondiale au bon montant et au bon prix', () => {
  assert.equal(findCard([item()], job)?.id, 'a');
  assert.equal(findCard([item({ regionEn: 'Turkey' })], job), null);
  assert.equal(findCard([item({ labelEn: '500 Robux' })], job), null);
  assert.equal(findCard([item({ priceUsd: 3 })], job), null);
  assert.equal(findCard([item(), item({ id: 'b' })], job), null);
});

test('lvlkey seulement pour les montants où il est moins cher', () => {
  const env = { LVLKEY_API_KEY: 'essai' };
  assert.equal(isLvlCard(env, { service_code: 'roblox_global', pack_code: 'robux_100' }), true);
  assert.equal(isLvlCard(env, { service_code: 'roblox_global', pack_code: 'robux_200' }), false);
  assert.equal(isLvlCard(env, { service_code: 'xbox_usa', pack_code: 'xbox_1_usd' }), true);
  assert.equal(isLvlCard(env, { service_code: 'netflix_card_usd', pack_code: 'nf75' }), true);
});
