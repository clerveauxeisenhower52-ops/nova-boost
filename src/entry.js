// Point d'entrée du Worker : worker.js tel quel + balayages (cron chaque minute) :
// livraisons (cartes cadeaux Apple, Netflix, Nintendo, Free Fire, PUBG Mobile, Poppo Live), alertes admin sur téléphone,
// notifications push des clients + routes de vérification de l'ID joueur et clé publique des notifications.
// Poppo Live : pseudo du joueur affiché pendant la saisie de l'ID (essai GamesDrop, ne bloque pas l'achat), route
// /api/poppo/validate (src/poppo-validate.js).
// Plasma One : envoi automatique des USDT sur un cron à part (toutes les 2 minutes), pour que la signature
// de la transaction ait sa propre limite de temps de calcul ; routes de taux et de suivi (/api/payout/…).
// Même cron : recharge automatique du compte FazerCards (src/fazer-refill.js, port de fazercards-refill de Cash Boost).
// Photos des cartes de services : lecture publique et envoi depuis l'espace admin (src/service-images.js).
// Mode économie (src/wake-gate.js, éteint par défaut : ECONOMY_MODE) : les balayages ne réveillent plus la base Neon
// quand rien ne se passe ; une écriture de client ouvre une fenêtre pendant laquelle tout tourne comme avant.
import worker from './worker.js';
import { sweepGiftCards } from './giftcards.js';
import { sweepFreeFire, handleFreeFireValidate } from './freefire.js';
import { sweepPubg, handlePubgValidate } from './pubg.js';
import { sweepPoppo } from './poppo.js';
import { handlePoppoValidate } from './poppo-validate.js';
import { sweepAdminAlerts } from './alerts.js';
import { sweepPush, vapidKey } from './webpush.js';
import { sweepPayouts } from './payout.js';
import { handlePayoutApi } from './payout-api.js';
import { sweepRefill } from './fazer-refill.js';
import { handleServiceImages } from './service-images.js';
import { shouldRunSweep, touchWake, wakesGate } from './wake-gate.js';
import { handleAppIcon } from './app-icons.js';
import { handleWalletBalance } from './wallet-balance.js';
import { handlePricingApi } from './pricing-api.js';
import { handleCodmApi } from './codm-api.js';

export const PAYOUT_CRON = '*/2 * * * *';

const validationError = () => Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });

export default {
  ...worker,
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    // Icônes de l'application (écran d'accueil du téléphone) : /app-icon-192.png et /app-icon-512.png (src/app-icons.js).
    if (path.startsWith('/app-icon-')) {
      const icon = await handleAppIcon(request, env);
      if (icon) return icon;
    }
    // Mode économie : une écriture de client (ou le suivi d'un envoi USDT) signale qu'il peut y avoir du travail.
    // Sans effet, et sans toucher à KV, tant que ECONOMY_MODE n'est pas "true".
    if (wakesGate(request.method, path)) ctx.waitUntil(touchWake(env));
    // Page « Mot de passe oublié » : le site est une seule page, donc cette adresse renvoie l'accueil
    // (l'écran de réinitialisation s'ouvre ensuite tout seul, voir src/forgot-password.js).
    if ((path === '/forgot-password' || path === '/forgot-password/') && (request.method === 'GET' || request.method === 'HEAD')) {
      return env.ASSETS.fetch(new Request(new URL('/', request.url), request));
    }
    if (path.startsWith('/api/service-image') || path.startsWith('/api/admin/service-image/')) {
      const r = await handleServiceImages(request, env, ctx);
      if (r) return r;
    }
    if (path === '/api/freefire/validate') {
      try { return await handleFreeFireValidate(request, env); }
      catch (error) { console.error('Free Fire vérification échouée :', error?.message || error); return validationError(); }
    }
    if (path === '/api/pubg/validate') {
      try { return await handlePubgValidate(request, env); }
      catch (error) { console.error('PUBG vérification échouée :', error?.message || error); return validationError(); }
    }
    // Pseudo du joueur Poppo Live (GamesDrop, essai) : informatif, jamais bloquant.
    if (path === '/api/poppo/validate') {
      try { return await handlePoppoValidate(request, env); }
      catch (error) { console.error('Poppo pseudo échoué :', error?.message || error); return validationError(); }
    }
    // Clé publique VAPID (pas secrète) : le navigateur en a besoin pour s'abonner aux notifications.
    if (path === '/api/push/key' && request.method === 'GET') {
      const vapid = await vapidKey(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
      return Response.json({ ok: !!vapid, key: vapid ? vapid.pub : '' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (path === '/api/payout/config' || path === '/api/payout/status') {
      try { return await handlePayoutApi(request, env); }
      catch (error) { console.error('Plasma One route échouée :', error?.message || error); return validationError(); }
    }
    // Solde du portefeuille d'envoi USDT (espace admin, lecture seule), comme check-wallet sur Cash Boost.
    if (path === '/api/admin/wallet') {
      try { return await handleWalletBalance(request, env); }
      catch (error) { console.error('Solde wallet échoué :', error?.message || error); return validationError(); }
    }
    // Prix des services USDT et des packs modifiables depuis l'espace admin (src/pricing-api.js, migrations 0049 et 0050).
    if (path === '/api/admin/pricing' || path.startsWith('/api/admin/pricing/') || path === '/api/admin/packs' || path.startsWith('/api/admin/packs/')) {
      try { return await handlePricingApi(request, env); }
      catch (error) { console.error('Prix USDT échoué :', error?.message || error); return validationError(); }
    }
    // Call of Duty Mobile : commande (identifiants chiffrés) et lecture par l'administrateur (src/codm-api.js).
    if (path === '/api/codm/order' || path.startsWith('/api/admin/codm/')) {
      try { return await handleCodmApi(request, env); }
      catch (error) { console.error('COD Mobile route échouée :', error?.message || error); return validationError(); }
    }
    return worker.fetch(request, env, ctx);
  },
  async scheduled(event, env, ctx) {
    // Mode économie : si rien ne s'est passé récemment, ce passage est sauté sans réveiller la base.
    if (!(await shouldRunSweep(env, event.cron === PAYOUT_CRON ? 'payout' : 'main'))) return;
    if (event.cron === PAYOUT_CRON) {
      // Envoi des USDT (Plasma One, Pocket Option), puis recharge automatique de FazerCards. La recharge ne passe
      // qu'après un passage d'envoi sans signature, pour rester dans la limite de temps de calcul.
      ctx.waitUntil((async () => {
        let signed = false;
        try {
          const r = await sweepPayouts(env);
          if (r && !r.skipped) console.log('Envoi USDT :', JSON.stringify(r));
          signed = Object.keys(r?.sent || {}).some(k => k !== 'held' && k !== 'refunded');
        } catch (e) { console.error('Envoi USDT échoué :', e?.message || e); }
        if (signed) return;
        try {
          const r = await sweepRefill(env);
          if (r && !r.skipped && !r.idle) console.log('Recharge FazerCards :', JSON.stringify(r));
        } catch (e) { console.error('Recharge FazerCards échouée :', String(e?.message || e).replace(/https?:\/\/\S+/g, '[url masquée]')); }
      })());
      return;
    }
    ctx.waitUntil(sweepGiftCards(env).then(
      r => { if (r && !r.skipped) console.log('Cartes cadeaux balayage :', JSON.stringify(r)); },
      e => console.error('Cartes cadeaux balayage échoué :', e?.message || e)
    ));
    ctx.waitUntil(sweepFreeFire(env).then(
      r => { if (r && !r.skipped) console.log('Free Fire balayage :', JSON.stringify(r)); },
      e => console.error('Free Fire balayage échoué :', e?.message || e)
    ));
    ctx.waitUntil(sweepPubg(env).then(
      r => { if (r && !r.skipped) console.log('PUBG balayage :', JSON.stringify(r)); },
      e => console.error('PUBG balayage échoué :', e?.message || e)
    ));
    ctx.waitUntil(sweepPoppo(env).then(
      r => { if (r && !r.skipped) console.log('Poppo balayage :', JSON.stringify(r)); },
      e => console.error('Poppo balayage échoué :', e?.message || e)
    ));
    ctx.waitUntil(sweepAdminAlerts(env).then(
      r => { if (r && !r.skipped) console.log('Alertes admin :', JSON.stringify(r)); },
      e => console.error('Alertes admin échouées :', e?.message || e)
    ));
    ctx.waitUntil(sweepPush(env).then(
      r => { if (r && !r.skipped) console.log('Notifications push :', JSON.stringify(r)); },
      e => console.error('Notifications push échouées :', e?.message || e)
    ));
    return worker.scheduled(event, env, ctx);
  }
};
