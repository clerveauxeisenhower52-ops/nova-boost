// Vérification du joueur Free Fire par G2Bulk (même API publique que Poppo Live), présentée à freefire.js
// sous la forme des réponses « validate-id » de FazerCards (freefire.js reste inchangé).
// ATTENTION : G2Bulk ne confirme pas le serveur du compte. La région « NA » est SUPPOSÉE (choix du propriétaire).
// Le code du jeu est lu dans la liste publique G2Bulk (Free Fire LATAM uniquement), ou fixé par G2BULK_FF_GAME_CODE.
import { checkPoppoPlayer } from './poppo-validate.js';

const CACHE = 'g2_ff_code';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unavailable = () => json({ ok: false, error: 'validation_indisponible' }, 503);

async function gameCode(env, fetchImpl) {
  const fixed = env.G2BULK_FF_GAME_CODE || await env.WAKE?.get(CACHE);
  if (fixed) return fixed;
  const base = String(env.G2BULK_API_BASE || 'https://api.g2bulk.com').replace(/\/+$/, '');
  const d = await (await fetchImpl(base + '/v1/games', { signal: AbortSignal.timeout(12000) })).json();
  const list = Array.isArray(d) ? d : d?.games || d?.data || [];
  const code = list.find(g => /free\s*fire.*latam/i.test(g?.name || ''))?.code;
  if (!code) { console.warn('G2Bulk : code Free Fire LATAM introuvable'); return ''; }
  await env.WAKE?.put(CACHE, code, { expirationTtl: 86400 });
  return code;
}

export const g2bulkAsFazer = (env, fetchImpl = fetch) => async (url, init = {}) => {
  if (!String(url).endsWith('/topups/validate-id')) return unavailable();
  if ((init.method || 'GET') === 'GET') return json({ ok: true, items: [{ name: 'Free Fire (LATAM)', category_id: 'g2', fields: [{ key: 'player_id' }] }] });
  try {
    const playerId = JSON.parse(init.body).fields.player_id;
    const code = await gameCode(env, fetchImpl);
    if (!code) return unavailable();
    const r = await checkPoppoPlayer({ ...env, G2BULK_POPPO_GAME_CODE: code }, playerId, fetchImpl);
    if (r.status === 'invalid') return json({ ok: true, valid: false });
    if (r.status !== 'valid') { console.warn('G2Bulk Free Fire :', r.reason, r.http || '', r.detail || ''); return unavailable(); }
    return json({ ok: true, valid: true, player_name: r.player_name, region: 'NA' });
  } catch {
    return unavailable();
  }
};
