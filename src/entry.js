// Point d'entrée du Worker : worker.js tel quel + balayage de livraison des cartes cadeaux (cron chaque minute).
import worker from './worker.js';
import { sweepGiftCards } from './giftcards.js';

export default {
  ...worker,
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sweepGiftCards(env).then(
      r => { if (r && !r.skipped) console.log('Cartes cadeaux balayage :', JSON.stringify(r)); },
      e => console.error('Cartes cadeaux balayage échoué :', e?.message || e)
    ));
    return worker.scheduled(event, env, ctx);
  }
};
