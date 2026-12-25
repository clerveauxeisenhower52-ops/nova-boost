// Vérification du joueur Free Fire par G2Bulk (API publique, sans clé), présentée à freefire.js
// sous la forme des réponses « validate-id » de FazerCards (freefire.js reste inchangé).
// G2Bulk renvoie { valid, region, name } : sans région, le joueur n'est pas accepté.
// Code du jeu G2Bulk : freefire_latam (modifiable par G2BULK_FF_GAME_CODE).

const GAME = 'freefire_latam';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unavailable = () => json({ ok: false, error: 'validation_indisponible' }, 503);

export const g2bulkAsFazer = (env, fetchImpl = fetch) => async (url, init = {}) => {
  if (!String(url).endsWith('/topups/validate-id')) return unavailable();
  if ((init.method || 'GET') === 'GET') return json({ ok: true, items: [{ name: 'Free Fire (LATAM)', category_id: 'g2', fields: [{ key: 'player_id' }] }] });
  try {
    const playerId = JSON.parse(init.body).fields.player_id;
    const base = String(env.G2BULK_API_BASE || 'https://api.g2bulk.com').replace(/\/+$/, '');
    const res = await fetchImpl(base + '/v1/games/checkPlayerId', {
      method: 'POST', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: env.G2BULK_FF_GAME_CODE || GAME, user_id: playerId })
    });
    const d = await res.json();
    if (d?.valid === 'invalid' && res.status < 500) return json({ ok: true, valid: false });
    const name = String(d?.name || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40);
    const region = String(d?.region || '').trim().toUpperCase();
    if (!res.ok || d?.valid !== 'valid' || !name || !region) {
      console.warn('G2Bulk Free Fire : réponse sans pseudo ou région', res.status);
      return unavailable();
    }
    return json({ ok: true, valid: true, player_name: name, region });
  } catch {
    return unavailable();
  }
};
