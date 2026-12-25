// Vérification du joueur Free Fire par G2Bulk (même API publique que Poppo Live), présentée à freefire.js
// sous la forme des réponses « validate-id » de FazerCards (freefire.js reste inchangé).
// ATTENTION : G2Bulk ne confirme pas le serveur du compte. La région « NA » est SUPPOSÉE (choix du propriétaire).
// Code du jeu G2Bulk : freefire_latam (modifiable par G2BULK_FF_GAME_CODE).
import { checkPoppoPlayer } from './poppo-validate.js';

const GAME = 'freefire_latam';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unavailable = () => json({ ok: false, error: 'validation_indisponible' }, 503);

export const g2bulkAsFazer = (env, fetchImpl = fetch) => async (url, init = {}) => {
  if (!String(url).endsWith('/topups/validate-id')) return unavailable();
  if ((init.method || 'GET') === 'GET') return json({ ok: true, items: [{ name: 'Free Fire (LATAM)', category_id: 'g2', fields: [{ key: 'player_id' }] }] });
  try {
    const playerId = JSON.parse(init.body).fields.player_id;
    const r = await checkPoppoPlayer({ ...env, G2BULK_POPPO_GAME_CODE: env.G2BULK_FF_GAME_CODE || GAME }, playerId, fetchImpl);
    if (r.status === 'invalid') return json({ ok: true, valid: false });
    if (r.status !== 'valid') { console.warn('G2Bulk Free Fire :', r.reason, r.http || '', r.detail || ''); return unavailable(); }
    return json({ ok: true, valid: true, player_name: r.player_name, region: 'NA' });
  } catch {
    return unavailable();
  }
};
