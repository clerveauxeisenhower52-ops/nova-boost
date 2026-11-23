// Point d'entrée du Worker : worker.js tel quel + balayages de livraison (cron chaque minute) :
// cartes cadeaux (Apple, Netflix, Nintendo) et Free Fire + route de vérification de l'ID joueur Free Fire.
import worker from './worker.js';
import { sweepGiftCards } from './giftcards.js';
import { sweepFreeFire, handleFreeFireValidate } from './freefire.js';

export default {
  ...worker,
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === '/api/freefire/validate') {
      try { return await handleFreeFireValidate(request, env); }
      catch (error) {
        console.error('Free Fire vérification échouée :', error?.message || error);
        return Response.json({ ok: false, status: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      }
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
    return worker.scheduled(event, env, ctx);
  }
};
