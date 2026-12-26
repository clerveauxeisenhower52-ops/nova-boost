// Cron des versements quand Netflix et Nintendo passent par FowGame : même déroulé que src/entry.js,
// mais la recharge FazerCards ne compte plus ces deux services. Apple reste rechargé automatiquement.
import { neon } from '@neondatabase/serverless';
import { sweepPayouts } from './payout.js';
import { sweepRefill } from './fazer-refill.js';
import { shouldRunSweep } from './wake-gate.js';

const ON_FOWGAME = ['netflix_card_usd', 'nintendo_eshop_usa'];

export const sqlWithoutFowgameCards = sql => (strings, ...values) =>
  strings[0].includes('nova_refill_state')
    ? sql(strings, ...values.map(v => Array.isArray(v) ? v.filter(s => !ON_FOWGAME.includes(s)) : v))
    : sql(strings, ...values);

export async function payoutCronWithAppleRefill(env, deps = {}) {
  if (!(await (deps.shouldRun || shouldRunSweep)(env, 'payout'))) return;
  let signed = false;
  try {
    const r = await (deps.payouts || sweepPayouts)(env);
    if (r && !r.skipped) console.log('Envoi USDT :', JSON.stringify(r));
    signed = Object.keys(r?.sent || {}).some(k => k !== 'held' && k !== 'refunded');
  } catch (e) { console.error('Envoi USDT échoué :', e?.message || e); }
  if (signed) return;
  try {
    const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
    const sql = deps.sql || (url ? neon(url) : null);
    const r = await (deps.refill || sweepRefill)(env, sql ? { sql: sqlWithoutFowgameCards(sql) } : {});
    if (r && !r.skipped && !r.idle) console.log('Recharge FazerCards :', JSON.stringify(r));
  } catch (e) { console.error('Recharge FazerCards échouée :', String(e?.message || e).replace(/https?:\/\/\S+/g, '[url masquée]')); }
}
