// Point d'entrée du Worker : worker.js tel quel + balayages (cron chaque minute) :
// livraisons (cartes cadeaux Apple, Netflix, Nintendo, Free Fire, PUBG Mobile, Poppo Live), alertes admin sur téléphone,
// notifications push des clients + routes de vérification de l'ID joueur et clé publique des notifications.
import worker from './worker.js';
import { sweepGiftCards } from './giftcards.js';
import { sweepFreeFire, handleFreeFireValidate } from './freefire.js';
import { sweepPubg, handlePubgValidate } from './pubg.js';
import { sweepPoppo } from './poppo.js';
import { sweepAdminAlerts } from './alerts.js';
import { sweepPush, vapidKey } from './webpush.js';

const validationError = () => Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });

export default {
  ...worker,
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/api/freefire/validate') {
      try { return await handleFreeFireValidate(request, env); }
      catch (error) { console.error('Free Fire vérification échouée :', error?.message || error); return validationError(); }
    }
    if (path === '/api/pubg/validate') {
      try { return await handlePubgValidate(request, env); }
      catch (error) { console.error('PUBG vérification échouée :', error?.message || error); return validationError(); }
    }
    // Clé publique VAPID (pas secrète) : le navigateur en a besoin pour s'abonner aux notifications.
    if (path === '/api/push/key' && request.method === 'GET') {
      const vapid = await vapidKey(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
      return Response.json({ ok: !!vapid, key: vapid ? vapid.pub : '' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return worker.fetch(request, env, ctx);
  },
  async scheduled(event, env, ctx) {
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
