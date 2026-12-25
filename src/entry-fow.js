// Enveloppe d'entry.js pour livrer Free Fire par Fowgame.
// Activation (wrangler.jsonc) : "main": "src/entry-fow.js", FREEFIRE_PROVIDER = "fowgame", FOWGAME_FF_ITEMS.
// À activer seulement quand aucune commande Free Fire n'est en cours chez FazerCards.
import { neon } from '@neondatabase/serverless';
import entry, { PAYOUT_CRON } from './entry.js';
import { checkPlayerWithProvider } from './freefire.js';
import { sweepFreeFireFowgame } from './fowgame.js';
import { shouldRunSweep } from './wake-gate.js';

async function sweep(env) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!url || !env.FOWGAME_API_KEY) return;
  const validate = async job => {
    const v = await checkPlayerWithProvider(env, job.player_id);
    if (v.status === 'valid') return {};
    if (v.status === 'invalid') return { invalid: 'Player ID introuvable chez Free Fire' };
    if (v.status === 'wrong_region') return { invalid: 'Compte hors serveur NA' };
    return { wait: 'Vérification du compte impossible' };
  };
  const r = await sweepFreeFireFowgame(env, neon(url), validate);
  console.log('Free Fire Fowgame :', JSON.stringify(r));
}

export default {
  ...entry,
  async scheduled(event, env, ctx) {
    if (env.FREEFIRE_PROVIDER !== 'fowgame') return entry.scheduled(event, env, ctx);
    // FREEFIRE_AUTOFULFIL coupé ici : ni livraison FazerCards, ni recharge FazerCards pour Free Fire.
    const off = { ...env, FREEFIRE_AUTOFULFIL: 'false' };
    if (event.cron === PAYOUT_CRON) return entry.scheduled(event, off, ctx);
    if (!(await shouldRunSweep(env, 'main'))) return;
    if (env.FREEFIRE_AUTOFULFIL === 'true' && env.FREEFIRE_AUTOFULFIL_APPROVED === 'true') {
      ctx.waitUntil(sweep(env).catch(e => console.error('Free Fire Fowgame échoué :', e?.message || e)));
    }
    return entry.scheduled(event, { ...off, ECONOMY_MODE: 'false' }, ctx);
  }
};
