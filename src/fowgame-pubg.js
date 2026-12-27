// PUBG Mobile livré par FowGame ou lvlkey, le moins cher (src/route-lvlkey.js). L'ID joueur est vérifié par G2Bulk (src/g2-pubg.js).
// Retour à FazerCards pour la livraison : PUBG_PROVIDER = "fazercards" dans wrangler.jsonc.
import { neon } from '@neondatabase/serverless';
import { checkPlayerWithProvider, sweepPubg } from './pubg.js';
import { sweepFreeFireFowgame, REF } from './fowgame.js';
import { routePubg } from './route-lvlkey.js';
import { g2bulkPubg, pubgViaG2Bulk } from './g2-pubg.js';

const API = 'https://b2b.fowgame.net/api/v1';
const MIN_RATIO = 0.9; // prix trop bas = probablement le mauvais article
const REFILL_MARGIN = 1.08; // FowGame coûte un peu plus que les coûts enregistrés

export const PUBG_ITEMS = Object.freeze({
  'pubg-60': 'lSwWxbY5D-slR-og', // 60 UC
  'pubg-325': 'jqDveilcpJtp1Ys-', // 300 + 25 UC
  'pubg-660': '30aDLQTYmHhmHoI7', // 600 + 60 UC
  'pubg-1800': '06n_lkDCUcpP6Ytj', // 1800 UC
  'pubg-3850': 'gfa6KjewdorVTvT1', // 3000 + 850 UC
  'pubg-8100': 'KN5KdRMaPSMrbMDO' // 6000 + 2100 UC
});

export const pubgOnFowgame = env => env.PUBG_PROVIDER !== 'fazercards' && !!env.FOWGAME_API_KEY
  && env.PUBG_AUTOFULFIL === 'true' && env.PUBG_AUTOFULFIL_APPROVED === 'true';

const dbUrl = env => env.BACKEND_DATABASE_URL || env.DATABASE_URL;

async function checkAccount(env, fetchImpl, job) {
  const v = await checkPlayerWithProvider(pubgViaG2Bulk(env), job.player_id, g2bulkPubg(env, fetchImpl));
  if (v.status === 'invalid') return { invalid: 'ID joueur introuvable chez PUBG Mobile' };
  if (v.status === 'wrong_region') return { invalid: 'Compte PUBG hors version Global' };
  if (v.status !== 'valid') return { wait: 'Vérification du compte impossible' };
  return {};
}

async function validate(env, fetchImpl, job) {
  const account = await checkAccount(env, fetchImpl, job);
  if (account.invalid || account.wait) return account;
  const res = await fetchImpl(API + '/catalog/' + encodeURIComponent(PUBG_ITEMS[job.pack_code]), {
    headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY }, signal: AbortSignal.timeout(20000)
  });
  const price = Number((await res.json())?.item?.priceUsd);
  if (!(price >= Number(job.cost_usd) * MIN_RATIO)) return { wait: 'Prix FowGame suspect pour ' + job.pack_label };
  return {};
}

export async function sweepPubgFowgame(env, fetchImpl = fetch, sqlImpl = null) {
  const sql = sqlImpl || neon(dbUrl(env));
  const work = (await sql`SELECT public.nova_pubg_work(5) AS r`)[0]?.r || {};
  // Commandes encore en cours chez FazerCards : suivies par src/pubg.js, sans nouvel achat.
  // Celles de lvlkey (« lvl: ») sont suivies par src/lvlkey-suivi.js.
  const old = (work.track || []).filter(j => !/^(fow|lvl):/.test(String(j.provider_reference || '')));
  if (old.length) {
    const trackOnly = (strings, ...values) => strings[0].includes('nova_pubg_work')
      ? Promise.resolve([{ r: { new: [], track: old } }]) : sql(strings, ...values);
    await sweepPubg(env, fetchImpl, trackOnly);
  }
  const fowEnv = { ...env, FOWGAME_FF_ITEMS: JSON.stringify(PUBG_ITEMS) };
  const out = [];
  for (const job of work.new || []) {
    out.push({ id: job.order_id, ...(await routePubg(fowEnv, sql, fetchImpl, job, j => checkAccount(env, fetchImpl, j), j => validate(env, fetchImpl, j))) });
  }
  // Suivi des commandes FowGame : même logique que Free Fire.
  const track = (work.track || []).filter(j => String(j.provider_reference || '').startsWith(REF));
  if (track.length) {
    const followOnly = (strings, ...values) => strings[0].includes('nova_ff_work')
      ? Promise.resolve([{ r: { new: [], track } }]) : sql(strings, ...values);
    await sweepFreeFireFowgame(env, followOnly, null, fetchImpl);
  }
  return { ok: true, processed: out.length + track.length + old.length, results: out };
}

// La recharge FowGame doit aussi compter les commandes PUBG en attente.
export function refillSqlWithPubg(env, sqlImpl = null) {
  const sql = sqlImpl || neon(dbUrl(env));
  return (strings, ...values) => {
    if (!strings[0].includes('nova_fow_refill_state')) return sql(strings, ...values);
    return (async () => {
      const [ff, pubg] = await Promise.all([
        sql(strings, ...values),
        sql`SELECT public.nova_refill_state(${['pubg_mobile']}::text[]) AS r`
      ]);
      const state = ff[0]?.r || {};
      const needed = (Number(state.needed_usd) || 0) + (Number(pubg[0]?.r?.needed_usd) || 0) * REFILL_MARGIN;
      return [{ r: { ...state, needed_usd: needed } }];
    })();
  };
}
