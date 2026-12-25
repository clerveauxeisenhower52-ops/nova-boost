// Vérification du joueur Free Fire par Shop2Topup, présentée à freefire.js sous la forme
// des réponses « validate-id » de FazerCards (freefire.js reste inchangé).
// Sans région confirmée « NA », le joueur n'est pas accepté.

const BASE = 'https://shop2topup.com/api/endpoints/v1';
const CACHE = 's2t_ff_item';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unavailable = () => json({ ok: false, error: 'validation_indisponible' }, 503);

async function s2t(env, fetchImpl, path, body) {
  const res = await fetchImpl(BASE + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(12000),
    headers: { Authorization: 'Bearer ' + env.SHOP2TOPUP_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return res.json();
}

// Un article Free Fire sert de référence à la vérification. Trouvé une fois, puis gardé en mémoire KV.
async function itemId(env, fetchImpl) {
  const fixed = Number(env.SHOP2TOPUP_FF_SUB_CATEGORY_ID) || Number(await env.WAKE?.get(CACHE));
  if (fixed) return fixed;
  const cats = (await s2t(env, fetchImpl, '/catalog/categories?bigCategoryId=1'))?.data || [];
  const ff = cats.filter(c => /free\s*fire/i.test(c.name || ''));
  const cat = ff.find(c => /latam|north america|\bna\b/i.test(c.name)) || ff.find(c => /global/i.test(c.name)) || ff[0];
  if (!cat) return 0;
  const d = await s2t(env, fetchImpl, '/catalog/subcategories?categoryId=' + cat.id);
  const id = Number((d?.subcategories || d?.data?.subcategories || d?.data || [])[0]?.item_id) || 0;
  if (id) await env.WAKE?.put(CACHE, String(id), { expirationTtl: 86400 });
  return id;
}

export const shop2topupAsFazer = (env, fetchImpl = fetch) => async (url, init = {}) => {
  if (!String(url).endsWith('/topups/validate-id')) return unavailable();
  if ((init.method || 'GET') === 'GET') return json({ ok: true, items: [{ name: 'Free Fire (LATAM)', category_id: 's2t', fields: [{ key: 'player_id' }] }] });
  try {
    const playerId = JSON.parse(init.body).fields.player_id;
    const id = env.SHOP2TOPUP_API_KEY ? await itemId(env, fetchImpl) : 0;
    if (!id) return unavailable();
    const d = await s2t(env, fetchImpl, '/player/validate', { sub_category_id: id, player_id: playerId });
    const code = d?.error?.code;
    if (code === 'PLAYER_NOT_FOUND') return json({ ok: true, valid: false });
    const found = [d?.player, d?.data?.player, d?.data, d?.error?.details, d?.error].find(p => p?.player_name);
    const region = String(found?.region || found?.player_region || '').toUpperCase();
    if (!found || !region || (d?.success !== true && code !== 'REGION_MISMATCH')) {
      console.warn('Shop2Topup Free Fire : réponse sans pseudo ou région', code || '');
      return unavailable();
    }
    return json({ ok: true, valid: true, player_name: found.player_name, region });
  } catch {
    return unavailable();
  }
};
