// Vérification du joueur PUBG Mobile par G2Bulk (API publique, sans clé), présentée à pubg.js
// sous la forme des réponses « validate-id » de FazerCards (comme src/g2-ff.js pour Free Fire).
// Les autres appels (FowGame, FazerCards) passent tels quels.
// Code du jeu G2Bulk : pubgm (modifiable par G2BULK_PUBG_GAME_CODE).

const GAME = 'pubgm';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unavailable = () => json({ ok: false, error: 'validation_indisponible' }, 503);

// pubg.js exige une clé FazerCards non vide pour la vérification ; elle n'est envoyée nulle part ici.
export const pubgViaG2Bulk = env => ({ ...env, FAZERCARDS_API_KEY: 'g2bulk' });

export const g2bulkPubg = (env, fetchImpl = fetch) => async (url, init = {}) => {
  if (!String(url).endsWith('/topups/validate-id')) return fetchImpl(url, init);
  if ((init.method || 'GET') === 'GET') return json({ ok: true, items: [{ name: 'PUBG Mobile', category_id: 'g2', fields: [{ key: 'player_id' }] }] });
  try {
    const playerId = JSON.parse(init.body).fields.player_id;
    const base = String(env.G2BULK_API_BASE || 'https://api.g2bulk.com').replace(/\/+$/, '');
    const res = await fetchImpl(base + '/v1/games/checkPlayerId', {
      method: 'POST', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: env.G2BULK_PUBG_GAME_CODE || GAME, user_id: playerId })
    });
    const d = await res.json();
    if (d?.valid === 'invalid' && res.status < 500) return json({ ok: true, valid: false });
    const name = String(d?.name || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40);
    if (!res.ok || d?.valid !== 'valid' || !name) {
      console.warn('G2Bulk PUBG : réponse sans pseudo', res.status);
      return unavailable();
    }
    return json({ ok: true, valid: true, player_name: name });
  } catch {
    return unavailable();
  }
};
