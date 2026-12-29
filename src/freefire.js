import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

// Free Fire (Nova Boost) : vérification de l'ID joueur (compte du serveur NA) et livraison automatique.
// Porté des fonctions Supabase freefire-validate et freefire-topup de Cash Boost (FazerCards, catégorie « Free Fire (LATAM) »).
// - La vérification est appelée par l'utilisateur connecté (route /api/freefire/validate, branchée dans entry.js).
//   Elle est faite côté serveur auprès de FazerCards ; la trace enregistrée autorise ensuite l'achat (30 min, voir
//   nova_wallet_purchase_pack). Seuls les comptes du serveur NA sont acceptés.
// - La livraison est un balayage (cron + Worker) qui lit les commandes via les fonctions SQL nova_ff_* du rôle
//   nova_boost_backend (secret BACKEND_DATABASE_URL ou DATABASE_URL). Elle reste inactive tant que
//   FREEFIRE_AUTOFULFIL et FREEFIRE_AUTOFULFIL_APPROVED ne valent pas tous deux 'true'.

const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX_DRIFT = 1.15; // on refuse de commander si le prix FazerCards dépasse de plus de 15 % le coût prévu
const PLAYER_RE = /^[0-9]{5,15}$/;
const REGION = 'NA';
const NO_STORE = { 'Cache-Control': 'no-store' };
const FAIL_STATUSES = new Set(['failed', 'failure', 'canceled', 'cancelled', 'rejected', 'refunded', 'error', 'declined', 'expired']);

const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanName = v => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) : null);

export const cleanPlayerId = v => String(v ?? '').replace(/\s/g, '');
export const isPlayerId = v => PLAYER_RE.test(v);

class FzError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function fz(env, fetchImpl, method, path, body, idem) {
  const key = env.FAZERCARDS_API_KEY || '';
  if (!key) throw new FzError(401, 'FAZERCARDS_API_KEY manquante');
  const headers = { 'X-API-Key': key, 'Content-Type': 'application/json' };
  if (idem) headers['Idempotency-Key'] = idem;
  let res;
  try {
    res = await fetchImpl(FZ_API + path, {
      method, headers, signal: AbortSignal.timeout(20000),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (e) { throw new FzError(0, String(e?.message || e)); }
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok || data?.ok === false) throw new FzError(res.status, String(data?.error || 'HTTP ' + res.status));
  return data;
}

// Catégorie « Free Fire (LATAM) » du catalogue des recharges, jamais une autre région ni un autre jeu.
async function getCategory(env, fetchImpl) {
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const d = await fz(env, fetchImpl, 'GET', '/topups?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    const hit = (d.items || []).find(c => /free\s*fire/i.test(c.name || '') && /latam/i.test(c.name || ''));
    if (hit) return hit;
    if (!d.meta?.has_more || !d.meta?.next_cursor) break;
    cursor = d.meta.next_cursor;
  }
  return null;
}

// Contrôle du Player ID auprès de FazerCards. supported = false si FazerCards ne propose pas ce contrôle.
async function validatePlayer(env, fetchImpl, playerId) {
  const list = await fz(env, fetchImpl, 'GET', '/topups/validate-id');
  const items = (list.items || []).filter(i => /free\s*fire/i.test(i.name || ''));
  const item = items.find(i => /latam/i.test(i.name || '')) || items[0];
  if (!item) return { supported: false, valid: null };
  const key = item.fields?.[0]?.key || 'player_id';
  const r = await fz(env, fetchImpl, 'POST', '/topups/validate-id', { category_id: item.category_id, fields: { [key]: playerId } });
  return { supported: true, valid: r.valid === true, player_name: cleanName(r.player_name), region: String(r.region || '').toUpperCase() };
}

// Retourne { status, player_name, region } avec status : valid | invalid | wrong_region | unavailable.
export async function checkPlayerWithProvider(env, playerId, fetchImpl = fetch) {
  try {
    const v = await validatePlayer(env, fetchImpl, playerId);
    if (!v.supported) return { status: 'unavailable' };
    if (!v.valid) return { status: 'invalid' };
    if (v.region !== REGION) return { status: 'wrong_region', region: v.region || null };
    return v.player_name ? { status: 'valid', player_name: v.player_name, region: v.region } : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

// ---------- Route /api/freefire/validate ----------

// Mêmes règles que api.js : exécution sous le rôle nova_boost_api, avec les claims du JWT vérifié, dans une seule transaction.
export async function runAs(env, userId, build) {
  if (!env.API_DATABASE_URL) throw new Error('backend_not_configured');
  const sql = neon(env.API_DATABASE_URL);
  const results = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return results[2];
}

export async function readPlayerId(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > 1024) return '';
  try { const b = await request.json(); return cleanPlayerId(b?.player_id); } catch { return ''; }
}

// Vérification de l'ID joueur (ne déplace pas d'argent). Limite de requêtes par compte ; la trace enregistrée autorise l'achat.
export async function handleFreeFireValidate(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return Response.json({ ok: false, status: 'method_not_allowed' }, { status: 405, headers: NO_STORE });
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return Response.json({ ok: false, status: error?.code || 'unauthenticated' }, { status: error?.status || 401, headers: NO_STORE }); }

  const playerId = await readPlayerId(request);
  if (!isPlayerId(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });

  const allowed = await runAs(env, userId, sql => sql`SELECT public.nova_freefire_allow_request(${userId}::uuid) AS r`);
  if (allowed?.[0]?.r !== true) return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });

  const check = await checkPlayerWithProvider(env, playerId, fetchImpl);
  const name = check.player_name || null;
  const region = check.region || null;
  const rec = await runAs(env, userId, sql => sql`SELECT public.nova_freefire_record_check(${userId}::uuid, ${playerId}::text, ${check.status}::text, ${name}::text, ${region}::text) AS r`);
  // Une vérification réussie doit être enregistrée : c'est elle qui autorise l'achat.
  if (rec?.[0]?.r !== true) return Response.json({ ok: false, status: 'unavailable' }, { headers: NO_STORE });
  if (check.status === 'valid') return Response.json({ ok: true, status: 'valid', player_name: name }, { headers: NO_STORE });
  const status = check.status === 'invalid' ? 'player_not_found' : check.status === 'wrong_region' ? 'region_not_supported' : 'id_not_verified';
  return Response.json({ ok: false, status }, { headers: NO_STORE });
}

// ---------- Livraison (FazerCards) ----------

// Garde-fou : l'offre fournisseur doit correspondre au pack acheté (jamais livrer un autre montant).
function offerMatchesPack(offerName, job) {
  const n = String(offerName || '');
  if (job.pack_kind === 'diamonds') {
    const want = String(job.pack_quantity ?? '').trim();
    const got = n.match(/\d+/)?.[0];
    return !!want && want === got && !/pass|member|week|month/i.test(n);
  }
  const a = norm(n), b = norm(job.fazer_product);
  return !!a && !!b && a === b;
}

const hold = (sql, job, reason) => sql`SELECT public.nova_ff_hold(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ held: true, reason }));
const fail = (sql, job, reason) => sql`SELECT public.nova_ff_fail(${job.order_id}::uuid, ${reason}) AS r`.then(() => ({ refunded: true, reason }));
const complete = (sql, job, ref) => sql`SELECT public.nova_ff_complete(${job.order_id}::uuid, ${ref}) AS r`.then(() => ({ done: true }));

async function checkOrder(env, sql, fetchImpl, job, ref) {
  try {
    const d = await fz(env, fetchImpl, 'GET', '/orders/' + encodeURIComponent(ref));
    const st = String(d.order?.status || '').toLowerCase();
    if (st === 'completed') return complete(sql, job, ref);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    return { done: false, status: st || 'processing' };
  } catch {
    return { done: false, status: 'check_error' };
  }
}

export async function fulfil(env, sql, fetchImpl, job) {
  if (!job.pack_code || !Number(job.cost_usd)) return hold(sql, job, 'Pack ou coût FazerCards non configuré (freefire_pack_costs)');
  const pid = cleanPlayerId(job.player_id);
  if (!isPlayerId(pid)) return fail(sql, job, 'ID joueur Free Fire invalide');

  // 1) Contrôle du compte (obligatoire) : ID existant ET serveur NA.
  //    Si le contrôle est impossible (panne, erreur), on ne livre pas : la commande est remise en attente et réessayée.
  let v;
  try { v = await validatePlayer(env, fetchImpl, pid); }
  catch (e) { return hold(sql, job, 'Vérification du compte impossible (' + e.message + ') : nouvelle tentative automatique'); }
  if (!v.supported) return hold(sql, job, 'Contrôle du serveur indisponible chez FazerCards : commande suspendue');
  if (!v.valid) return fail(sql, job, 'Player ID introuvable chez Free Fire');
  if (v.region !== REGION) return fail(sql, job, 'Compte hors serveur NA (serveur : ' + (v.region || 'inconnu') + ')');

  // 2) Catégorie et offre
  let cat;
  try { cat = await getCategory(env, fetchImpl); } catch (e) { return hold(sql, job, 'Catalogue FazerCards indisponible : ' + e.message); }
  if (!cat) return hold(sql, job, 'Catégorie Free Fire (LATAM) introuvable chez FazerCards');

  let catalog;
  try { catalog = await fz(env, fetchImpl, 'GET', '/topups/offers?category_id=' + encodeURIComponent(String(cat.category_id))); }
  catch (e) { return hold(sql, job, 'Offres Free Fire indisponibles : ' + e.message); }
  const offers = catalog.offers || [];
  let offer = job.fazer_offer_id ? offers.find(x => String(x.offer_id) === String(job.fazer_offer_id)) : null;
  if (!offer && job.fazer_product) offer = offers.find(x => norm(x.name) === norm(job.fazer_product));
  if (!offer) return hold(sql, job, 'Offre FazerCards introuvable pour ' + job.pack_label + ' ; configuration manuelle requise');
  if (!offerMatchesPack(offer.name, job)) return hold(sql, job, 'Offre « ' + offer.name + ' » ne correspond pas au pack ' + job.pack_label + ' ; commande suspendue');

  // 3) Garde-fou prix : on ne commande pas si le prix d'achat a trop monté
  const price = Number(offer.price_usd);
  if (!Number.isFinite(price) || price <= 0) return hold(sql, job, 'Prix FazerCards invalide pour ' + job.pack_label);
  if (price > Number(job.cost_usd) * MAX_DRIFT) return hold(sql, job, 'Prix FazerCards ' + price + ' USD supérieur au seuil autorisé (coût ' + job.cost_usd + ' USD)');

  // Le solde fournisseur doit couvrir la commande : sinon on attend au lieu d'échouer et de rembourser le client.
  let balance;
  try { balance = Number((await fz(env, fetchImpl, 'GET', '/balance')).balance); }
  catch (e) { return hold(sql, job, 'Solde FazerCards illisible : ' + e.message); }
  if (!Number.isFinite(balance) || balance < price) return hold(sql, job, 'Solde FazerCards insuffisant pour ' + price + ' USD');

  // 4) Commande (clé d'idempotence = id de la commande : FazerCards ne recharge jamais deux fois la même commande)
  const fieldKey = catalog.fields?.[0]?.key || 'player_id';
  try {
    const r = await fz(env, fetchImpl, 'POST', '/topups/order',
      { category_id: cat.category_id, offer_id: offer.offer_id, fields: { [fieldKey]: pid } }, job.order_id);
    const ref = String(r.order?.id || '');
    if (!ref) return hold(sql, job, 'Réponse FazerCards sans identifiant de commande');
    await sql`SELECT public.nova_ff_set_ref(${job.order_id}::uuid, ${ref}) AS r`;
    const st = String(r.order?.status || '').toLowerCase();
    if (st === 'completed') return complete(sql, job, ref);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
    // 5) Suivi rapide ; la suite est reprise chaque minute par le balayage
    for (let i = 0; i < 4; i++) {
      await sleep(2500);
      const res = await checkOrder(env, sql, fetchImpl, job, ref);
      if (res.done || res.refunded) return res;
    }
    return { done: false, status: 'processing', ref };
  } catch (e) {
    const blob = String(e?.message || '').toLowerCase();
    if (/balance|insufficient|funds|top.?up|solde/.test(blob)) return hold(sql, job, 'Solde FazerCards insuffisant : recharge ton compte FazerCards');
    if (e.status === 401 || e.status === 403) return hold(sql, job, 'Accès FazerCards refusé (' + e.status + ') : vérifie la clé API et le plan');
    // Aucune commande n'a été créée chez FazerCards : on rembourse le client
    if (e.status === 400 || e.status === 404) return fail(sql, job, 'FazerCards a refusé la commande : ' + e.message);
    // Réseau, 429, 5xx, 409 : résultat incertain, on réessaie avec la même clé d'idempotence
    return hold(sql, job, 'Erreur temporaire FazerCards (' + (e.status || 'réseau') + ') : nouvelle tentative automatique');
  }
}

// Balayage appelé par le cron. Ne fait rien tant que FREEFIRE_AUTOFULFIL et FREEFIRE_AUTOFULFIL_APPROVED ne valent pas tous deux 'true'.
export async function sweepFreeFire(env, fetchImpl = fetch, sqlImpl = null) {
  if (env.FREEFIRE_AUTOFULFIL !== 'true' || env.FREEFIRE_AUTOFULFIL_APPROVED !== 'true') return { skipped: 'disabled' };
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!sqlImpl && (!databaseUrl || !env.FAZERCARDS_API_KEY)) return { skipped: 'not_configured' };
  const sql = sqlImpl || neon(databaseUrl);
  const rows = await sql`SELECT public.nova_ff_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) {
    try { out.push({ id: job.order_id, ...(await fulfil(env, sql, fetchImpl, job)) }); }
    catch (e) { console.error('Free Fire livraison :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  for (const job of work.track || []) {
    try { out.push({ id: job.order_id, ...(await checkOrder(env, sql, fetchImpl, job, job.provider_reference)) }); }
    catch (e) { console.error('Free Fire suivi :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  return { ok: true, processed: out.length };
}
