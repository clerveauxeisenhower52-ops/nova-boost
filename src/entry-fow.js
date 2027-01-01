// Enveloppe d'entry.js pour livrer Free Fire, PUBG et Blood Strike par Fowgame.
// Activation (wrangler.jsonc) : "main": "src/entry-fow.js", FREEFIRE_PROVIDER = "fowgame", FOWGAME_FF_ITEMS.
// À activer seulement quand aucune commande Free Fire n'est en cours chez FazerCards.
// Le joueur et son serveur (NA) sont vérifiés par G2Bulk (src/g2-ff.js) ; la livraison est faite par FowGame ou lvlkey.
// Le joueur PUBG est aussi vérifié par G2Bulk (src/g2-pubg.js).
import { neon } from '@neondatabase/serverless';
import entry, { PAYOUT_CRON } from './entry.js';
import { checkPlayerWithProvider, handleFreeFireValidate } from './freefire.js';
import { handlePubgValidate } from './pubg.js';
import { sweepFreeFireRouted, sweepFreeFireMena, sweepFreeFireEu } from './route-lvlkey.js';
import { checkMenaPlayer, handleFreeFireMenaValidate } from './freefire-mena.js';
import { checkEuPlayer, handleFreeFireEuValidate } from './freefire-eu.js';
import { syncFowgameCosts } from './fowgame-costs.js';
import { poppoOnFowgame, sweepPoppoFowgame, refillSqlWithPoppo } from './fowgame-poppo.js';
import { giftOnFowgame, sweepGiftCardsFowgame, refillSqlWithGiftCards } from './fowgame-giftcards.js';
import { payoutCronWithAppleRefill } from './apple-refill.js';
import { lvlSqlWithNetflix75 } from './lvlkey-netflix.js';
import { sweepFowRefill } from './fowgame-refill.js';
import { sweepLvlkeyRefill } from './lvlkey-refill.js';
import { sweepLvlkeyTracking } from './lvlkey-suivi.js';
import { pubgOnFowgame, sweepPubgFowgame, refillSqlWithPubg } from './fowgame-pubg.js';
import { bloodStrikeOnFowgame, sweepBloodStrikeFowgame, refillSqlWithBloodStrike } from './fowgame-bloodstrike.js';
import { g2bulkAsFazer } from './g2-ff.js';
import { g2bulkPubg, pubgViaG2Bulk } from './g2-pubg.js';
import { shouldRunSweep, touchWake } from './wake-gate.js';

// freefire.js exige une clé FazerCards non vide ; elle n'est envoyée nulle part ici.
const viaG2Bulk = env => ({ ...env, FAZERCARDS_API_KEY: 'g2bulk' });

async function sweep(env) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!url || !env.FOWGAME_API_KEY) return;
  const validate = async job => {
    const v = await checkPlayerWithProvider(viaG2Bulk(env), job.player_id, g2bulkAsFazer(env));
    if (v.status === 'valid') return {};
    if (v.status === 'invalid') return { invalid: 'Player ID introuvable chez Free Fire' };
    if (v.status === 'wrong_region' && v.region) return { invalid: 'Compte hors serveur NA (serveur : ' + v.region + ')' };
    return { wait: 'Vérification du compte impossible' };
  };
  const r = await sweepFreeFireRouted(env, neon(url), validate);
  console.log('Free Fire Fowgame :', JSON.stringify(r));
}

async function sweepMena(env) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!url || !env.LVLKEY_API_KEY) return;
  const validate = async job => {
    const v = await checkMenaPlayer(env, job.player_id);
    if (v.status === 'valid') return {};
    if (v.status === 'invalid') return { invalid: 'Player ID introuvable chez Free Fire' };
    if (v.status === 'wrong_region') return { invalid: 'Compte hors serveur Moyen-Orient (serveur : ' + v.region + ')' };
    return { wait: 'Vérification du compte impossible' };
  };
  const r = await sweepFreeFireMena(env, neon(url), validate);
  if (r.processed) console.log('Free Fire MENA :', JSON.stringify(r));
}

async function sweepEu(env) {
  const url = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!url || !env.LVLKEY_API_KEY) return;
  const validate = async job => {
    const v = await checkEuPlayer(env, job.player_id);
    if (v.status === 'valid') return {};
    if (v.status === 'invalid') return { invalid: 'Player ID introuvable chez Free Fire' };
    if (v.status === 'wrong_region') return { invalid: 'Compte hors serveur Europe (serveur : ' + v.region + ')' };
    return { wait: 'Vérification du compte impossible' };
  };
  const r = await sweepFreeFireEu(env, neon(url), validate);
  if (r.processed) console.log('Free Fire Europe :', JSON.stringify(r));
}

export default {
  ...entry,
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (env.FREEFIRE_PROVIDER === 'fowgame' && path === '/api/freefire/validate') {
      ctx.waitUntil(touchWake(env));
      try { return await handleFreeFireValidate(request, viaG2Bulk(env), g2bulkAsFazer(env)); }
      catch (error) {
        console.error('Free Fire vérification échouée :', error?.message || error);
        return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (path === '/api/freefire-mena/validate') {
      ctx.waitUntil(touchWake(env));
      try { return await handleFreeFireMenaValidate(request, env); }
      catch (error) {
        console.error('Free Fire MENA vérification échouée :', error?.message || error);
        return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (path === '/api/freefire-eu/validate') {
      ctx.waitUntil(touchWake(env));
      try { return await handleFreeFireEuValidate(request, env); }
      catch (error) {
        console.error('Free Fire Europe vérification échouée :', error?.message || error);
        return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (path === '/api/pubg/validate') {
      ctx.waitUntil(touchWake(env));
      try { return await handlePubgValidate(request, pubgViaG2Bulk(env), g2bulkPubg(env)); }
      catch (error) {
        console.error('PUBG vérification échouée :', error?.message || error);
        return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    return entry.fetch(request, env, ctx);
  },
  async scheduled(event, env, ctx) {
    if (env.FREEFIRE_PROVIDER !== 'fowgame') return entry.scheduled(event, env, ctx);
    // FREEFIRE_AUTOFULFIL coupé ici : ni livraison FazerCards, ni recharge FazerCards pour Free Fire.
    // Même chose pour PUBG et Blood Strike quand ils passent par FowGame.
    const pubgFow = pubgOnFowgame(env);
    const bsFow = bloodStrikeOnFowgame(env);
    const poppoFow = poppoOnFowgame(env);
    const giftFow = giftOnFowgame(env);
    const off = { ...env, FREEFIRE_AUTOFULFIL: 'false', ...(pubgFow ? { PUBG_AUTOFULFIL: 'false' } : {}), ...(bsFow ? { BLOODSTRIKE_AUTOFULFIL: 'false' } : {}), ...(poppoFow ? { POPPO_AUTOFULFIL: 'false' } : {}), ...(giftFow ? { GIFTCARDS_AUTOFULFIL: 'false' } : {}) };
    if (event.cron === PAYOUT_CRON) {
      if (!giftFow) return entry.scheduled(event, off, ctx);
      // Apple reste chez FazerCards : sa recharge automatique doit continuer (src/apple-refill.js).
      ctx.waitUntil(payoutCronWithAppleRefill({ ...off, GIFTCARDS_AUTOFULFIL: env.GIFTCARDS_AUTOFULFIL }));
      return;
    }
    const autoFF = env.FREEFIRE_AUTOFULFIL === 'true' && env.FREEFIRE_AUTOFULFIL_APPROVED === 'true';
    const mainDue = await shouldRunSweep(env, 'main');
    // Coûts FowGame : un service à la fois, au plus toutes les 15 min. Suit le mode économie pour ne pas réveiller
    // la base à part.
    if (mainDue) ctx.waitUntil(syncFowgameCosts(env)
      .then(r => { if (!r.skipped) console.log('Coûts FowGame :', JSON.stringify(r)); })
      .catch(e => console.error('Coûts FowGame échoué :', e?.message || e)));
    // Recharge lvlkey en cours : vérifiée chaque minute, avant les livraisons. Aucun envoi d'USDT ici.
    if (mainDue && (bsFow || giftFow)) {
      await sweepLvlkeyRefill(env, { confirmOnly: true })
        .then(r => { if (r && !r.skipped && !r.idle) console.log('Recharge lvlkey (vérification) :', JSON.stringify(r)); })
        .catch(e => console.error('Recharge lvlkey (vérification) échouée :', String(e?.message || e).replace(/https?:\/\/\S+/g, '[url masquée]')));
    }
    // Recharge FowGame aux minutes impaires seulement, pour ne pas signer en même temps que le cron USDT.
    // La parité est testée avant le mode économie, qui garde pour elle son propre balayage de secours.
    if ((autoFF || pubgFow || bsFow || poppoFow || giftFow) && new Date(event.scheduledTime).getUTCMinutes() % 2 === 1 && await shouldRunSweep(env, 'fowrefill')) {
      let refillSql = pubgFow ? refillSqlWithPubg(env) : null;
      if (bsFow) refillSql = refillSqlWithBloodStrike(env, refillSql);
      if (poppoFow) refillSql = refillSqlWithPoppo(env, refillSql);
      if (giftFow) refillSql = refillSqlWithGiftCards(env, refillSql);
      // La recharge lvlkey passe après celle de FowGame (même wallet).
      ctx.waitUntil(sweepFowRefill(env, refillSql ? { sql: refillSql } : {})
        .then(r => { if (!r.skipped && !r.idle) console.log('Recharge FowGame :', JSON.stringify(r)); })
        .catch(e => console.error('Recharge FowGame échouée :', String(e?.message || e).replace(/https?:\/\/\S+/g, '[url masquée]')))
        .then(() => bsFow || giftFow ? sweepLvlkeyRefill(env, giftFow ? { sql: lvlSqlWithNetflix75(env) } : {}) : null)
        .then(r => { if (r && !r.skipped && !r.enough) console.log('Recharge lvlkey :', JSON.stringify(r)); })
        .catch(e => console.error('Recharge lvlkey échouée :', String(e?.message || e).replace(/https?:\/\/\S+/g, '[url masquée]'))));
    }
    if (!mainDue) return;
    ctx.waitUntil(sweepLvlkeyTracking(env).catch(e => console.error('lvlkey suivi échoué :', e?.message || e)));
    // Sans commande (service inactif), ce balayage ne fait rien. Muet tant que la migration 0069 n'est pas appliquée.
    ctx.waitUntil(sweepMena(env).catch(e => { if (e?.code !== '42883') console.error('Free Fire MENA échoué :', e?.message || e); }));
    ctx.waitUntil(sweepEu(env).catch(e => { if (e?.code !== '42883') console.error('Free Fire Europe échoué :', e?.message || e); }));
    if (autoFF) {
      ctx.waitUntil(sweep(env).catch(e => console.error('Free Fire Fowgame échoué :', e?.message || e)));
    }
    if (pubgFow) {
      ctx.waitUntil(sweepPubgFowgame(env)
        .then(r => { if (r.processed) console.log('PUBG Fowgame :', JSON.stringify(r)); })
        .catch(e => console.error('PUBG Fowgame échoué :', e?.message || e)));
    }
    if (bsFow) {
      ctx.waitUntil(sweepBloodStrikeFowgame(env)
        .then(r => { if (r.processed) console.log('Blood Strike Fowgame :', JSON.stringify(r)); })
        .catch(e => console.error('Blood Strike Fowgame échoué :', e?.message || e)));
    }
    if (poppoFow) {
      ctx.waitUntil(sweepPoppoFowgame(env)
        .then(r => { if (r.processed) console.log('Poppo Fowgame :', JSON.stringify(r)); })
        .catch(e => console.error('Poppo Fowgame échoué :', e?.message || e)));
    }
    if (giftFow) {
      // Les résultats ne sont pas journalisés en détail : jamais de code cadeau dans les logs.
      ctx.waitUntil(sweepGiftCardsFowgame(env)
        .then(r => { if (r.processed) console.log('Cartes FowGame :', r.processed); })
        .catch(e => console.error('Cartes FowGame échoué :', e?.message || e)));
    }
    return entry.scheduled(event, { ...off, ECONOMY_MODE: 'false' }, ctx);
  }
};
