// Poppo Live livré par FowGame. Inactif tant que POPPO_PROVIDER !== 'fowgame' (FazerCards par défaut).
import { neon } from '@neondatabase/serverless';
import { sweepPoppo } from './poppo.js';
import { fulfilFowgame, sweepFreeFireFowgame, REF } from './fowgame.js';

const API = 'https://b2b.fowgame.net/api/v1';
const MIN_RATIO = 0.9; // prix trop bas = probablement le mauvais article
const REFILL_MARGIN = 1.08;

export const poppoOnFowgame = env => env.POPPO_PROVIDER === 'fowgame' && !!env.FOWGAME_API_KEY
  && env.POPPO_AUTOFULFIL === 'true' && env.POPPO_AUTOFULFIL_APPROVED === 'true';

const dbUrl = env => env.BACKEND_DATABASE_URL || env.DATABASE_URL;

// Seuls les libellés « N Coins » sont acceptés.
export function coinCount(label) {
  const m = String(label || '').match(/^\s*(\d[\d\s.,]*)\s*(coins?|монет[а-я]*)\s*$/i);
  return m ? Number(m[1].replace(/\D/g, '')) : null;
}

// Un seul article Poppo doit correspondre au nombre de coins, sinon null (commande mise en attente).
export function findPoppoItem(items, coins) {
  const hits = items.filter(i => /poppo/i.test(i.nameEn || i.name || '') && coinCount(i.labelEn || i.label) === coins);
  return hits.length === 1 ? hits[0] : null;
}

async function catalog(env, fetchImpl) {
  try {
    const res = await fetchImpl(API + '/catalog?q=Poppo&limit=200', {
      headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY }, signal: AbortSignal.timeout(20000)
    });
    return res.ok ? (await res.json())?.items || [] : [];
  } catch { return []; }
}

export async function sweepPoppoFowgame(env, fetchImpl = fetch, sqlImpl = null) {
  const sql = sqlImpl || neon(dbUrl(env));
  const work = (await sql`SELECT public.nova_poppo_work(5) AS r`)[0]?.r || {};
  const isFow = j => String(j.provider_reference || '').startsWith(REF);
  // Commandes encore en cours chez FazerCards : suivies par src/poppo.js, sans nouvel achat.
  const old = (work.track || []).filter(j => !isFow(j));
  if (old.length) {
    const trackOnly = (strings, ...values) => strings[0].includes('nova_poppo_work')
      ? Promise.resolve([{ r: { new: [], track: old } }]) : sql(strings, ...values);
    await sweepPoppo(env, fetchImpl, trackOnly);
  }
  const jobs = work.new || [];
  const items = jobs.length ? await catalog(env, fetchImpl) : [];
  const out = [];
  for (const job of jobs) {
    const item = findPoppoItem(items, Number(job.pack_quantity));
    const jobEnv = { ...env, FOWGAME_FF_ITEMS: JSON.stringify(item ? { [job.pack_code]: item.id } : {}) };
    out.push({ id: job.order_id, ...(await fulfilFowgame(jobEnv, sql, fetchImpl, job,
      async () => Number(item.priceUsd) >= Number(job.cost_usd) * MIN_RATIO ? {} : { wait: 'Prix FowGame suspect pour ' + job.pack_label })) });
  }
  const track = (work.track || []).filter(isFow);
  if (track.length) {
    const followOnly = (strings, ...values) => strings[0].includes('nova_ff_work')
      ? Promise.resolve([{ r: { new: [], track } }]) : sql(strings, ...values);
    await sweepFreeFireFowgame(env, followOnly, null, fetchImpl);
  }
  return { ok: true, processed: out.length + track.length + old.length, results: out };
}

// La recharge FowGame doit aussi compter les commandes Poppo en attente.
export function refillSqlWithPoppo(env, base = null) {
  const sql = base || neon(dbUrl(env));
  return (strings, ...values) => {
    if (!strings[0].includes('nova_fow_refill_state')) return sql(strings, ...values);
    return (async () => {
      const db = base ? neon(dbUrl(env)) : sql;
      const [current, poppo] = await Promise.all([
        sql(strings, ...values),
        db`SELECT public.nova_refill_state(${['poppo_live']}::text[]) AS r`
      ]);
      const state = current[0]?.r || {};
      const needed = (Number(state.needed_usd) || 0) + (Number(poppo[0]?.r?.needed_usd) || 0) * REFILL_MARGIN;
      return [{ r: { ...state, needed_usd: needed } }];
    })();
  };
}
