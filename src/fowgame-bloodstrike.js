// Blood Strike livré par FowGame pour les packs listés dans BS_ITEMS.
// Season Pass : lvlkey si LVLKEY_API_KEY existe (src/lvlkey-bloodstrike.js), sinon FazerCards.
// Retour arrière : BLOODSTRIKE_PROVIDER = "fazercards" dans wrangler.jsonc.
import { neon } from '@neondatabase/serverless';
import { sweepBloodStrike, cleanPlayerId, isPlayerId } from './bloodstrike.js';
import { fulfilFowgame, sweepFreeFireFowgame } from './fowgame.js';
import { fulfilLvlkey, LVL_PACK, LVL_REF } from './lvlkey-bloodstrike.js';

const API = 'https://b2b.fowgame.net/api/v1';
const REF = 'fow:';
const MIN_RATIO = 0.9;
const REFILL_MARGIN = 1.08;

export const BS_ITEMS = Object.freeze({
  'bs-51': 'ag0-LwNAqZ8msIZ0',      // 50 + 6 Golds
  'bs-105': 'bgFsUZkHvMnBWpBM',     // 100 + 5
  'bs-320': 'P3JSPzb_oq5mQlxN',     // 300 + 20
  'bs-540': 'CmI6q82K9nXNpRLj',     // 500 + 40
  'bs-1100': 'XBD2BeyC1FAZoaKC',    // 1000 + 100
  'bs-2260': '0ZjhKDPrMM3oOYSz',    // 2000 + 260
  'bs-5800': 'SrBtXRx3uRovSeSk',    // 5000 + 800
  'bs-levelup': 'O1kTHDb1KGqdNXtP',
  'bs-elite': 'H5MACk0JhKS3ws0l',
  'bs-premium': 'qeFEZUuOPDgzkATS',
  'bs-lucky': 'EkzTUI-OHhNGC2-y'    // Ultra Skin Lucky Chest
});

// Prix FowGame attendu quand il diffère nettement du coût enregistré (celui de FazerCards).
const FOW_PRICE = Object.freeze({ 'bs-lucky': 0.40 });

const dbUrl = env => env.BACKEND_DATABASE_URL || env.DATABASE_URL;

export const bloodStrikeOnFowgame = env => env.BLOODSTRIKE_PROVIDER !== 'fazercards' && !!env.FOWGAME_API_KEY
  && env.BLOODSTRIKE_AUTOFULFIL === 'true' && env.BLOODSTRIKE_AUTOFULFIL_APPROVED === 'true';

async function validate(env, fetchImpl, job) {
  if (!isPlayerId(job.player_id)) return { invalid: 'ID joueur Blood Strike invalide' };
  // Un prix nettement plus bas que le prix attendu signale un mauvais article.
  const res = await fetchImpl(API + '/catalog/' + encodeURIComponent(BS_ITEMS[job.pack_code]), {
    headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY }, signal: AbortSignal.timeout(20000)
  });
  const price = Number((await res.json())?.item?.priceUsd);
  const expected = FOW_PRICE[job.pack_code] || Number(job.cost_usd);
  if (!(price >= expected * MIN_RATIO)) return { wait: 'Prix FowGame suspect pour ' + job.pack_label };
  return {};
}

export async function sweepBloodStrikeFowgame(env, fetchImpl = fetch, sqlImpl = null) {
  const sql = sqlImpl || neon(dbUrl(env));
  const work = (await sql`SELECT public.nova_bs_work(5) AS r`)[0]?.r || {};
  const isFow = job => String(job.provider_reference || '').startsWith(REF);
  const isLvl = job => !!env.LVLKEY_API_KEY && job.pack_code === LVL_PACK;
  const fresh = (work.new || []).filter(job => BS_ITEMS[job.pack_code]);
  const lvlNew = (work.new || []).filter(isLvl);
  const track = (work.track || []).filter(isFow);
  const fazerNew = (work.new || []).filter(job => !BS_ITEMS[job.pack_code] && !isLvl(job));
  // Les commandes lvlkey ne sont jamais envoyées au suivi FazerCards.
  const fazerTrack = (work.track || []).filter(job => !isFow(job) && !String(job.provider_reference || '').startsWith(LVL_REF));

  if (fazerNew.length || fazerTrack.length) {
    const fazerOnly = (strings, ...values) => strings[0].includes('nova_bs_work')
      ? Promise.resolve([{ r: { new: fazerNew, track: fazerTrack } }]) : sql(strings, ...values);
    await sweepBloodStrike(env, fetchImpl, fazerOnly);
  }

  const fowEnv = { ...env, FOWGAME_FF_ITEMS: JSON.stringify(BS_ITEMS) };
  const results = [];
  for (const job of lvlNew) {
    try { results.push({ id: job.order_id, ...await fulfilLvlkey(env, sql, fetchImpl, job) }); }
    catch (e) { console.error('Blood Strike lvlkey :', job.order_id, e?.message || e); }
  }
  for (const job of fresh) {
    const clean = { ...job, player_id: cleanPlayerId(job.player_id) };
    results.push({ id: job.order_id, ...await fulfilFowgame(fowEnv, sql, fetchImpl, clean, j => validate(env, fetchImpl, j)) });
  }
  if (track.length) {
    const followOnly = (strings, ...values) => strings[0].includes('nova_ff_work')
      ? Promise.resolve([{ r: { new: [], track } }]) : sql(strings, ...values);
    await sweepFreeFireFowgame(env, followOnly, null, fetchImpl);
  }
  return { ok: true, processed: fresh.length + lvlNew.length + track.length + fazerNew.length + fazerTrack.length, results };
}

// Ajoute les commandes Blood Strike en attente au besoin de recharge du solde FowGame.
export function refillSqlWithBloodStrike(env, base = null) {
  const sql = base || neon(dbUrl(env));
  return (strings, ...values) => {
    if (!strings[0].includes('nova_fow_refill_state')) return sql(strings, ...values);
    return (async () => {
      const db = neon(dbUrl(env));
      const [current, bs, lvl] = await Promise.all([
        sql(strings, ...values),
        db`SELECT public.nova_refill_state(${['blood_strike']}::text[]) AS r`,
        // Les Season Pass livrés par lvlkey ne comptent pas pour FowGame.
        env.LVLKEY_API_KEY ? db`SELECT public.nova_lvl_needed() AS r`.catch(() => []) : []
      ]);
      const state = current[0]?.r || {};
      // nova_lvl_needed inclut une marge de 15 %, retirée ici.
      const bsNeeded = Math.max(0, (Number(bs[0]?.r?.needed_usd) || 0) - (Number(lvl[0]?.r) || 0) / 1.15);
      const needed = (Number(state.needed_usd) || 0) + bsNeeded * REFILL_MARGIN;
      return [{ r: { ...state, needed_usd: needed } }];
    })();
  };
}
