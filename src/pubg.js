import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';

// PUBG Mobile (Nova Boost) : vérification de l'ID joueur (version Global) et livraison automatique des UC.
// Porté des fonctions Supabase pubg-validate et pubg-topup de Cash Boost (FazerCards).
// - Vérification : route /api/pubg/validate (utilisateur connecté, branchée dans entry.js). La trace enregistrée
//   autorise l'achat pendant 30 min (voir nova_wallet_purchase_pack).
// - Livraison : balayage (cron) via nova_pubg_work et les fonctions communes nova_ff_hold / set_ref / complete / fail
//   (rôle nova_boost_backend). Inactif tant que PUBG_AUTOFULFIL et PUBG_AUTOFULFIL_APPROVED ne valent pas 'true'.

const FZ_API = 'https://api.fzr.cards/api/v2';
const MAX_DRIFT = 1.15; // refus si le prix FazerCards dépasse de plus de 15 % le coût prévu
const PLAYER_RE = /^[0-9]{5,20}$/;
const GLOBAL_RE = /global|international/i;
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

// Catégorie d'achat « PUBG Mobile » (Global en priorité), jamais un autre jeu ni une version régionale (KR, JP, VN, TW).
export async function getCategory(env, fetchImpl) {
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const d = await fz(env, fetchImpl, 'GET', '/topups?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    const hits = (d.items || []).filter(c => /pubg/i.test(c.name || '') && /mobile/i.test(c.name || ''));
    const hit = hits.find(c => /global/i.test(c.name || '')) || hits.find(c => !/kr|korea|japan|vietnam|tw|taiwan/i.test(c.name || ''));
    if (hit) return hit;
    if (!d.meta?.has_more || !d.meta?.next_cursor) break;
    cursor = d.meta.next_cursor;
  }
  return null;
}

// Contrôle de l'ID joueur auprès de FazerCards (espace de validation distinct de la catégorie d'achat).
async function validatePlayer(env, fetchImpl, playerId) {
  const list = await fz(env, fetchImpl, 'GET', '/topups/validate-id');
  const items = list.items || [];
  const item = items.find(i => norm(i.name) === 'pubgmobile')
    || items.find(i => /pubg/i.test(i.name || '') && /mobile/i.test(i.name || ''));
  if (!item?.category_id) return { supported: false, valid: null };
  const fields = Array.isArray(item.fields) ? item.fields : [];
  const field = fields.find(f => String(f.key || '').toLowerCase() === 'player_id')
    || fields.find(f => /player|game|account|uid|id/i.test(String(f.key || '')));
  if (!field?.key) return { supported: false, valid: null };
  const r = await fz(env, fetchImpl, 'POST', '/topups/validate-id', { category_id: item.category_id, fields: { [field.key]: playerId } });
  const name = r.player_name || r.player?.name || r.account?.name || r.nickname || r.name || null;
  const region = r.region || r.player?.region || null;
  return { supported: true, valid: r.valid === true, player_name: cleanName(name), region: region ? String(region).slice(0, 40) : null };
}

// Retourne { status, player_name, region } avec status : valid | invalid | wrong_region | unavailable.
export async function checkPlayerWithProvider(env, playerId, fetchImpl = fetch) {
  try {
    const v = await validatePlayer(env, fetchImpl, playerId);
    if (!v.supported) return { status: 'unavailable' };
    if (!v.valid) return { status: 'invalid' };
    if (v.region && !GLOBAL_RE.test(v.region)) return { status: 'wrong_region', region: v.region };
    return v.player_name ? { status: 'valid', player_name: v.player_name, region: v.region } : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

// ---------- Route /api/pubg/validate ----------

async function runAs(env, userId, build) {
  if (!env.API_DATABASE_URL) throw new Error('backend_not_configured');
  const sql = neon(env.API_DATABASE_URL);
  const results = await sql.transaction([
    sql`SET LOCAL ROLE nova_boost_api`,
    sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId })}, true)`,
    build(sql)
  ]);
  return results[2];
}

async function readPlayerId(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > 1024) return '';
  try { const b = await request.json(); return cleanPlayerId(b?.player_id); } catch { return ''; }
}

// Vérification de l'ID joueur (ne déplace pas d'argent). Limite par compte ; la trace enregistrée autorise l'achat.
export async function handlePubgValidate(request, env, fetchImpl = fetch, runAsImpl = runAs) {
  if (request.method !== 'POST') return Response.json({ ok: false, status: 'method_not_allowed' }, { status: 405, headers: NO_STORE });
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return Response.json({ ok: false, status: error?.code || 'unauthenticated' }, { status: error?.status || 401, headers: NO_STORE }); }

  const playerId = await readPlayerId(request);
  if (!isPlayerId(playerId)) return Response.json({ ok: false, status: 'invalid_format' }, { headers: NO_STORE });

  const allowed = await runAsImpl(env, userId, sql => sql`SELECT public.nova_pubg_allow_request(${userId}::uuid) AS r`);
  if (allowed?.[0]?.r !== true) return Response.json({ ok: false, status: 'rate_limited' }, { status: 429, headers: NO_STORE });

  const check = await checkPlayerWithProvider(env, playerId, fetchImpl);
  const name = check.player_name || null;
  const region = check.region || null;
  const rec = await runAsImpl(env, userId, sql => sql`SELECT public.nova_pubg_record_check(${userId}::uuid, ${playerId}::text, ${check.status}::text, ${name}::text, ${region}::text) AS r`);
  if (rec?.[0]?.r !== true) return Response.json({ ok: false, status: 'unavailable' }, { headers: NO_STORE });
  if (check.status === 'valid') return Response.json({ ok: true, status: 'valid', player_name: name }, { headers: NO_STORE });
  const status = check.status === 'invalid' ? 'player_not_found' : check.status === 'wrong_region' ? 'pubg_region_not_supported' : 'id_not_verified';
  return Response.json({ ok: false, status }, { headers: NO_STORE });
}

// ---------- Livraison (FazerCards) ----------

// Seules les offres « N UC » sont acceptées (jamais WOW Coins ni les passes), et N doit être celui du pack acheté.
export function offerUcCount(name) {
  const m = String(name || '').match(/^\s*(\d+)\s*(?:uc|unknown cash|unknown cashes)\s*$/i);
  return m ? Number(m[1]) : null;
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
  if (!job.pack_code || !Number(job.cost_usd)) return hold(sql, job, 'Pack ou coût FazerCards non configuré (pubg_pack_costs)');
  const uc = Number(job.pack_quantity);
  if (!Number.isInteger(uc) || uc <= 0) return hold(sql, job, 'Quantité d’UC inconnue pour ' + job.pack_label);
  const pid = cleanPlayerId(job.player_id);
  if (!isPlayerId(pid)) return fail(sql, job, 'ID joueur PUBG invalide');

  // 1) Contrôle du compte (obligatoire) : ID existant et version Global. En cas de panne : commande remise en attente.
  let v;
  try { v = await validatePlayer(env, fetchImpl, pid); }
  catch (e) { return hold(sql, job, 'Vérification du compte impossible (' + e.message + ') : nouvelle tentative automatique'); }
  if (!v.supported) return hold(sql, job, 'Validation d’ID PUBG indisponible chez FazerCards : commande suspendue');
  if (!v.valid) return fail(sql, job, 'ID joueur introuvable chez PUBG Mobile');
  if (v.region && !GLOBAL_RE.test(v.region)) return fail(sql, job, 'Compte PUBG hors version Global (région : ' + v.region + ')');

  // 2) Catégorie et offre
  let cat;
  try { cat = await getCategory(env, fetchImpl); } catch (e) { return hold(sql, job, 'Catalogue FazerCards indisponible : ' + e.message); }
  if (!cat) return hold(sql, job, 'Catégorie PUBG Mobile introuvable chez FazerCards');

  let catalog;
  try { catalog = await fz(env, fetchImpl, 'GET', '/topups/offers?category_id=' + encodeURIComponent(String(cat.category_id))); }
  catch (e) { return hold(sql, job, 'Offres PUBG indisponibles : ' + e.message); }
  const offers = catalog.offers || [];
  let offer = job.fazer_offer_id ? offers.find(x => String(x.offer_id) === String(job.fazer_offer_id)) : null;
  if (!offer && job.fazer_product) offer = offers.find(x => norm(x.name) === norm(job.fazer_product));
  if (!offer) {
    const byUc = offers.filter(x => offerUcCount(x.name) === uc);
    if (byUc.length === 1) offer = byUc[0];
  }
  if (!offer) return hold(sql, job, 'Offre FazerCards introuvable ou ambiguë pour ' + job.pack_label + ' ; configuration manuelle requise');
  if (offerUcCount(offer.name) !== uc) return hold(sql, job, 'Offre « ' + offer.name + ' » ne correspond pas au pack ' + job.pack_label + ' ; commande suspendue');

  // 3) Garde-fou prix
  const price = Number(offer.price_usd);
  if (!Number.isFinite(price) || price <= 0) return hold(sql, job, 'Prix FazerCards invalide pour ' + job.pack_label);
  if (price > Number(job.cost_usd) * MAX_DRIFT) return hold(sql, job, 'Prix FazerCards ' + price + ' USD supérieur au seuil autorisé (coût ' + job.cost_usd + ' USD)');

  // Solde fournisseur insuffisant : on attend au lieu d'échouer et de rembourser.
  let balance;
  try { balance = Number((await fz(env, fetchImpl, 'GET', '/balance')).balance); }
  catch (e) { return hold(sql, job, 'Solde FazerCards illisible : ' + e.message); }
  if (!Number.isFinite(balance) || balance < price) return hold(sql, job, 'Solde FazerCards insuffisant pour ' + price + ' USD');

  // 4) Commande (clé d'idempotence = id de la commande : jamais deux recharges pour la même commande)
  const fields = Array.isArray(catalog.fields) ? catalog.fields : [];
  const fieldKey = fields.find(f => /player|game|account|uid|id/i.test(String(f.key || '')))?.key || fields[0]?.key || 'player_id';
  try {
    const r = await fz(env, fetchImpl, 'POST', '/topups/order',
      { category_id: cat.category_id, offer_id: offer.offer_id, fields: { [fieldKey]: pid } }, job.order_id);
    const ref = String(r.order?.id || '');
    if (!ref) return hold(sql, job, 'Réponse FazerCards sans identifiant de commande');
    await sql`SELECT public.nova_ff_set_ref(${job.order_id}::uuid, ${ref}) AS r`;
    const st = String(r.order?.status || '').toLowerCase();
    if (st === 'completed') return complete(sql, job, ref);
    if (FAIL_STATUSES.has(st)) return fail(sql, job, 'FazerCards : ' + st);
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
    if (e.status === 400 || e.status === 404) return fail(sql, job, 'FazerCards a refusé la commande : ' + e.message);
    return hold(sql, job, 'Erreur temporaire FazerCards (' + (e.status || 'réseau') + ') : nouvelle tentative automatique');
  }
}

// Balayage appelé par le cron. Inactif tant que PUBG_AUTOFULFIL et PUBG_AUTOFULFIL_APPROVED ne valent pas tous deux 'true'.
export async function sweepPubg(env, fetchImpl = fetch, sqlImpl = null) {
  if (env.PUBG_AUTOFULFIL !== 'true' || env.PUBG_AUTOFULFIL_APPROVED !== 'true') return { skipped: 'disabled' };
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!sqlImpl && (!databaseUrl || !env.FAZERCARDS_API_KEY)) return { skipped: 'not_configured' };
  const sql = sqlImpl || neon(databaseUrl);
  const rows = await sql`SELECT public.nova_pubg_work(5) AS r`;
  const work = rows[0]?.r || {};
  const out = [];
  for (const job of work.new || []) {
    try { out.push({ id: job.order_id, ...(await fulfil(env, sql, fetchImpl, job)) }); }
    catch (e) { console.error('PUBG livraison :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  for (const job of work.track || []) {
    try { out.push({ id: job.order_id, ...(await checkOrder(env, sql, fetchImpl, job, job.provider_reference)) }); }
    catch (e) { console.error('PUBG suivi :', job.order_id, e?.message || e); out.push({ id: job.order_id, error: true }); }
  }
  return { ok: true, processed: out.length };
}
