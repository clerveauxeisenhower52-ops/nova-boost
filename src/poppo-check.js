// Poppo Live (Nova Boost) : vérification de l'ID utilisateur avant l'achat, via l'API publique de G2Bulk
// (POST /v1/games/checkPlayerId, sans clé API, limitée à 120 appels par minute et par IP).
// Même principe que Blood Strike (Shop2Topup) : la vérification est appelée par l'utilisateur connecté
// (route /api/poppo/validate dans api.js) et la trace enregistrée sert de contrôle à l'achat.
// La livraison reste faite par FazerCards (src/poppo.js) : G2Bulk ne sert qu'à vérifier l'ID.
//
// Réglages (wrangler) : POPPO_ID_CHECK = "true" pour activer (désactivé par défaut),
//   G2BULK_POPPO_GAME_CODE (défaut « poppolive »), G2BULK_API_BASE (défaut https://api.g2bulk.com).

const USER_RE = /^[0-9]{5,20}$/;

export const cleanPoppoUserId = v => String(v ?? '').replace(/\s/g, '');
export const isPoppoUserId = v => USER_RE.test(v);

// Nom de joueur reçu d'un tiers : une seule ligne, 40 caractères, sans caractères de contrôle.
// Côté écran, l'afficher uniquement avec textContent (jamais innerHTML).
const cleanName = v => (typeof v === 'string'
  ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
  : '');

// Retourne { status, player_name } avec status : valid | invalid | unavailable.
// « valid » exige le nom du joueur ; « invalid » seulement si G2Bulk répond explicitement invalid.
// Toute autre réponse (panne, limite atteinte, format inattendu) donne « unavailable » : on ne bloque jamais l'achat.
export async function checkPoppoPlayer(env, userId, fetchImpl = fetch) {
  const base = String(env.G2BULK_API_BASE || 'https://api.g2bulk.com').replace(/\/+$/, '');
  const game = String(env.G2BULK_POPPO_GAME_CODE || 'poppolive').trim();
  if (!/^[a-z0-9_]{1,40}$/i.test(game)) return { status: 'unavailable' };
  try {
    const response = await fetchImpl(base + '/v1/games/checkPlayerId', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, user_id: userId })
    });
    let data = null;
    try { data = await response.json(); } catch { /* réponse vide */ }
    if (response.ok && data?.valid === 'valid') {
      const name = cleanName(data?.name);
      return name ? { status: 'valid', player_name: name } : { status: 'unavailable' };
    }
    if (response.ok && data?.valid === 'invalid') return { status: 'invalid' };
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}
