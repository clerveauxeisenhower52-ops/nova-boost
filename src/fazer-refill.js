import { neon } from '@neondatabase/serverless';
import { parseKey, addressOf, checksumOk, parseUnits, transferData, signLegacyTx, toHex, fromHex } from './payout.js';
import { ntfyTopic } from './alerts.js';

// Recharge automatique du compte FazerCards, port de la fonction Supabase « fazercards-refill » de Cash Boost
// (même compte FazerCards, mêmes règles). Appelée par le cron d'envoi USDT (toutes les 2 minutes, voir entry.js).
//
// À chaque passage : coût des commandes FazerCards en attente (services dont la livraison automatique est ouverte)
// comparé au solde FazerCards. S'il manque de l'argent : demande « Direct Payment » BEP20 chez FazerCards
// (montant unique), contrôles, puis envoi des USDT depuis le wallet de recharge.
//
// Réglages (wrangler) : REFILL_MODE = "DRY_RUN" (défaut : calcule et note, n'envoie rien) ou "LIVE" (envoi réel).
//   REFILL_MAX_USD (90 par défaut) et REFILL_DAILY_MAX_USD (200 par défaut), comme Cash Boost.
// Secret : FAZERCARDS_WALLET_KEY (clé privée du wallet de recharge, la même que sur Cash Boost). Facultatif : BNB_RPC_URL.
// Garde-fous de Cash Boost : une seule recharge active, pause de 15 min après un échec, blocage tant qu'un échec
// survenu après l'envoi des USDT n'a pas été vérifié (SELECT public.nova_refill_review('<id>') dans le SQL Editor).
// En plus : transaction signée puis enregistrée (nonce, hash, transaction brute) AVANT l'envoi ; ensuite seule la
// blockchain décide (reçu → suivi FazerCards ; annulée ou nonce pris par une autre transaction → échec sans USDT perdu).

const FZ_API = 'https://api.fzr.cards/api/v2';
const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955';
const CHAIN_ID = 56n;
const DEFAULT_RPC = 'https://bsc-dataseed.binance.org';
const MIN_BNB_WEI = 3n * 10n ** 14n; // 0,0003 BNB, comme Cash Boost
const MAX_GAS_PRICE = 20n * 10n ** 9n;
const MIN_GAS_PRICE = 10n ** 8n;
const MAX_GAS_LIMIT = 150000n;
const DEFAULT_GAS_LIMIT = 100000n;
const MARGIN_USD = 0.02; // petite marge d'arrondi sur le manque
const ACTIVE = new Set(['creating', 'created', 'sending', 'sent']);

// Services FazerCards et interrupteur de livraison automatique de chacun.
const SERVICES = [
  ['free_fire', 'FREEFIRE'], ['pubg_mobile', 'PUBG'], ['blood_strike', 'BLOODSTRIKE'], ['poppo_live', 'POPPO'],
  ['netflix_card_usd', 'GIFTCARDS'], ['apple_gift_card', 'GIFTCARDS'], ['nintendo_eshop_usa', 'GIFTCARDS']
];
export const autoServices = env => SERVICES
  .filter(([, sw]) => env[`${sw}_AUTOFULFIL`] === 'true' && env[`${sw}_AUTOFULFIL_APPROVED`] === 'true')
  .map(([code]) => code);

const ceil2 = n => Math.ceil(n * 100 - 1e-9) / 100;
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

// Masquage des secrets dans tout texte noté en base ou envoyé en alerte (clé de wallet, clé API, URL du nœud privé).
function redactor(env) {
  const frags = new Set();
  const add = v => { const s = String(v || '').trim(); if (s.length >= 8) frags.add(s); };
  add(env.FAZERCARDS_WALLET_KEY); add(String(env.FAZERCARDS_WALLET_KEY || '').replace(/^0x/i, ''));
  add(env.FAZERCARDS_API_KEY); add(env.BNB_RPC_URL);
  try { const u = new URL(env.BNB_RPC_URL); add(u.hostname); for (const s of u.pathname.split('/')) add(s); for (const [, v] of u.searchParams) add(v); } catch { /* pas d'URL privée */ }
  const list = [...frags].sort((a, b) => b.length - a.length);
  return input => {
    let s = String(input ?? '');
    for (const f of list) s = s.split(f).join('[masqué]');
    return s.replace(/https?:\/\/[^\s"'<>)\]]+/gi, '[url masquée]');
  };
}

async function rpc(url, method, params, fetchImpl) {
  const res = await fetchImpl(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`rpc_http_${res.status}`);
  const j = await res.json();
  if (j.error) { const e = new Error(String(j.error.message || 'rpc_error').slice(0, 200)); e.rpc = true; throw e; }
  return j.result;
}

async function fz(env, fetchImpl, method, path, body) {
  const key = env.FAZERCARDS_API_KEY || '';
  if (!key) throw new Error('FAZERCARDS_API_KEY manquante');
  const res = await fetchImpl(FZ_API + path, {
    method, headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok || data?.ok === false) throw new Error(`FazerCards ${res.status} : ${String(data?.error || 'erreur')}`);
  return data;
}

async function bep20Network(env, fetchImpl) {
  const r = await fz(env, fetchImpl, 'GET', '/payments/direct/networks');
  const list = [r, r?.networks, r?.items, r?.data?.networks, r?.data?.items, r?.data].find(Array.isArray);
  if (!list) throw new Error('format_reseaux_directs_inattendu');
  const net = list.find(x => String(x?.code || '').toLowerCase() === 'bep20');
  if (!net) throw new Error('bep20_indisponible');
  return net;
}

const balanceData = addr => toHex(Uint8Array.from([...fromHex('70a08231'), ...new Uint8Array(12), ...fromHex(addr.slice(2))]));

export async function sweepRefill(env, deps = {}) {
  const mode = String(env.REFILL_MODE || 'DRY_RUN').toUpperCase() === 'LIVE' ? 'LIVE' : 'DRY_RUN';
  const maxRefill = num(env.REFILL_MAX_USD, 90), maxDaily = num(env.REFILL_DAILY_MAX_USD, 200);
  if (!env.FAZERCARDS_API_KEY) return { skipped: 'no_api_key' };
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = deps.sql || (databaseUrl ? neon(databaseUrl) : null);
  if (!sql) return { skipped: 'not_configured' };
  const fetchImpl = deps.fetch || fetch;
  const redact = redactor(env);
  const errMsg = e => redact(e?.message || e);
  const one = async q => (await q)?.[0]?.r;
  const rpcUrl = env.BNB_RPC_URL || DEFAULT_RPC;
  const chain = (method, params) => rpc(rpcUrl, method, params, fetchImpl);
  const token = (deps.token || USDT_BSC).toLowerCase();
  const chainId = deps.chainId ?? CHAIN_ID;

  // Alertes sur téléphone (ntfy), toujours masquées. Facultatives : sans NTFY_TOPIC, rien n'est envoyé.
  const alertAdmin = async (title, body) => {
    const topic = ntfyTopic(env.NTFY_TOPIC);
    if (!topic) return;
    const tk = String(env.NTFY_TOKEN || '').trim();
    const url = `https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent('Nova Boost - ' + redact(title))}&priority=5&tags=warning`;
    try { await fetchImpl(url, { method: 'POST', headers: /^tk_[A-Za-z0-9]{10,64}$/.test(tk) ? { Authorization: `Bearer ${tk}` } : {}, body: redact(body), signal: AbortSignal.timeout(10000) }); }
    catch (e) { console.warn('Recharge FazerCards : alerte non envoyée :', errMsg(e)); }
  };
  const throttled = async (key, title, body, minutes = 60) => {
    if (await one(sql`SELECT public.nova_refill_throttle(${key}::text, ${minutes}::int) AS r`)) await alertAdmin(title, body);
  };
  const alertOnce = async (row, title, body) => {
    if (await one(sql`SELECT public.nova_refill_alert_once(${row.id}::uuid) AS r`)) await alertAdmin(title, body);
  };
  const fail = async (row, status, reason, title, noUsdtLeft = false) => {
    const clean = redact(reason);
    await sql`SELECT public.nova_refill_fail(${row.id}::uuid, ${status}::text, ${clean.slice(0, 500)}::text, ${noUsdtLeft}::boolean) AS r`;
    if (title) await alertAdmin(title, clean);
  };
  const note = async info => { try { await sql`SELECT public.nova_refill_note(${JSON.stringify({ mode, ...info })}::jsonb)`; } catch { /* diagnostic facultatif */ } };

  const wallet = () => {
    const key = parseKey(env.FAZERCARDS_WALLET_KEY);
    if (!key) throw new Error('FAZERCARDS_WALLET_KEY absente ou invalide : une clé privée fait 64 caractères hexadécimaux (pas la phrase de 12 mots)');
    return { key, from: addressOf(key).toLowerCase() };
  };
  const balances = async from => ({
    usdt: BigInt(await chain('eth_call', [{ to: token, data: balanceData(from) }, 'latest'])),
    bnb: BigInt(await chain('eth_getBalance', [from, 'latest']))
  });

  // Envoi des USDT d'une recharge « created » (jamais deux fois : verrou created → sending, puis enregistrement avant envoi).
  async function sendUsdt(row) {
    if (mode !== 'LIVE') return { skipped: 'DRY_RUN' };
    const claimed = await one(sql`SELECT public.nova_refill_claim(${row.id}::uuid) AS r`);
    if (!claimed?.ok) return { skipped: 'deja_pris_ou_expire' };
    const unclaim = async reason => { await sql`SELECT public.nova_refill_unclaim(${row.id}::uuid, ${redact(reason)}::text) AS r`; };
    let w, amount, to = String(row.address || '');
    try { w = wallet(); } catch (e) { await unclaim(errMsg(e)); await throttled('wallet_key', 'FAZERCARDS : clé du wallet de recharge', errMsg(e)); return { ok: false, error: 'cle_wallet' }; }
    try { amount = parseUnits(String(row.send_amount)); } catch { await fail(row, 'failed', 'Montant FazerCards illisible (aucun envoi effectué)', 'FAZERCARDS : recharge refusée par sécurité', true); return { ok: false, error: 'montant' }; }
    if (!checksumOk(to) || to.toLowerCase() === w.from || to.toLowerCase() === token) {
      await fail(row, 'failed', 'Adresse FazerCards refusée (aucun envoi effectué)', 'FAZERCARDS : recharge refusée par sécurité', true);
      return { ok: false, error: 'adresse' };
    }
    const data = transferData(to, amount);
    let bal, gasPrice, gasLimit, nonce;
    try { bal = await balances(w.from); gasPrice = BigInt(await chain('eth_gasPrice', [])); }
    catch (e) { await unclaim('Réseau BNB indisponible : ' + errMsg(e)); return { ok: false, error: 'reseau' }; }
    if (bal.usdt < amount) {
      await fail(row, 'failed', `USDT insuffisant sur BSC pour ${row.send_amount} USDT. Aucun envoi effectué.`, 'FAZERCARDS : RECHARGE IMPOSSIBLE (USDT BSC insuffisant)', true);
      return { ok: false, error: 'usdt_insuffisant' };
    }
    gasPrice = gasPrice * 12n / 10n;
    if (gasPrice < MIN_GAS_PRICE) gasPrice = MIN_GAS_PRICE;
    if (gasPrice > MAX_GAS_PRICE) { await unclaim('Frais réseau anormalement élevés'); return { ok: false, error: 'frais' }; }
    try { gasLimit = BigInt(await chain('eth_estimateGas', [{ from: w.from, to: token, data: toHex(data) }])) * 13n / 10n; }
    catch (e) {
      if (e?.rpc) { await unclaim('Envoi refusé par la simulation : ' + errMsg(e)); return { ok: false, error: 'simulation' }; }
      gasLimit = DEFAULT_GAS_LIMIT;
    }
    if (gasLimit > MAX_GAS_LIMIT) { await unclaim('Frais réseau anormalement élevés'); return { ok: false, error: 'frais' }; }
    const fee = gasLimit * gasPrice;
    if (bal.bnb < (fee > MIN_BNB_WEI ? fee : MIN_BNB_WEI)) {
      await fail(row, 'failed', 'BNB insuffisant pour les frais. Aucun envoi effectué.', 'FAZERCARDS : RECHARGE IMPOSSIBLE (BNB manquant)', true);
      return { ok: false, error: 'bnb_insuffisant' };
    }
    try { nonce = BigInt(await chain('eth_getTransactionCount', [w.from, 'pending'])); }
    catch (e) { await unclaim('Réseau BNB indisponible : ' + errMsg(e)); return { ok: false, error: 'reseau' }; }
    const tx = signLegacyTx({ nonce, gasPrice, gasLimit, to: token, data, chainId }, w.key);
    let saved;
    try { saved = await one(sql`SELECT public.nova_refill_signed(${row.id}::uuid, ${nonce.toString()}::bigint, ${tx.hash}::text, ${tx.raw}::text) AS r`); }
    catch (e) { console.error('Recharge FazerCards : enregistrement impossible, rien n\'est envoyé :', errMsg(e)); return { ok: false, error: 'non_enregistre' }; }
    if (!saved?.ok) return { ok: false, error: 'non_enregistre' };
    try { await chain('eth_sendRawTransaction', [tx.raw]); }
    catch (e) { console.warn('Recharge FazerCards : diffusion à vérifier au prochain passage :', errMsg(e)); }
    return { ok: true, tx: tx.hash };
  }

  // Suivi d'une recharge active (mêmes étapes que Cash Boost).
  async function advance(row) {
    const age = Date.now() - new Date(row.created_at).getTime();
    if (row.status === 'creating') {
      if (age > 3 * 60 * 1000) await fail(row, 'failed', 'Création de la recharge interrompue (aucun envoi effectué)', 'FAZERCARDS : recharge interrompue', true);
      return { id: row.id, status: row.status };
    }
    if (row.status === 'created') {
      if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
        await fail(row, 'expired', 'Demande de recharge expirée avant envoi', null, true);
        return { id: row.id, status: 'expired' };
      }
      return { id: row.id, status: 'created', send: await sendUsdt(row) };
    }
    if (row.status === 'sending') {
      if (age > 5 * 60 * 1000) await alertOnce(row, 'FAZERCARDS : ENVOI USDT BLOQUE',
        `La recharge ${String(row.id).slice(0, 8)} est restée en « envoi » depuis plus de 5 min. Vérifie le wallet sur BscScan : ne relance rien avant d'avoir vérifié.`);
      return { id: row.id, status: 'sending' };
    }
    if (row.status === 'sent') {
      try {
        const d = await fz(env, fetchImpl, 'GET', '/payments/' + encodeURIComponent(row.payment_id));
        const st = String(d.payment?.status || d.data?.payment?.status || '').toLowerCase();
        if (/complet/.test(st)) { await sql`SELECT public.nova_refill_completed(${row.id}::uuid) AS r`; return { id: row.id, status: 'completed' }; }
        if (/cancel|expire|fail|reject/.test(st)) {
          await fail(row, 'failed', `FazerCards indique « ${st} » pour la recharge ${row.payment_id}. USDT envoyés (tx ${row.tx_hash}) : contacte le support FazerCards.`, 'FAZERCARDS : recharge non créditée');
          return { id: row.id, status: 'failed' };
        }
      } catch (e) { console.warn('Recharge FazerCards : suivi du paiement reporté :', errMsg(e)); }
      // Côté blockchain : annulée, jamais minée (nonce pris par une autre transaction du wallet), ou à renvoyer.
      try {
        const receipt = await chain('eth_getTransactionReceipt', [row.tx_hash]);
        if (receipt && receipt.status !== '0x1') {
          await fail(row, 'failed', `La transaction ${row.tx_hash} a échoué sur la blockchain (aucun USDT débité).`, 'FAZERCARDS : transaction échouée', true);
          return { id: row.id, status: 'failed' };
        }
        if (!receipt) {
          const from = wallet().from;
          const mined = BigInt(await chain('eth_getTransactionCount', [from, 'latest']));
          if (mined > BigInt(row.nonce)) {
            const again = await chain('eth_getTransactionReceipt', [row.tx_hash]);
            if (!again) {
              await fail(row, 'failed', `Nonce ${row.nonce} pris par une autre transaction du wallet : la recharge n'est jamais partie (aucun USDT débité).`, 'FAZERCARDS : recharge non partie', true);
              return { id: row.id, status: 'failed' };
            }
          } else {
            try { await chain('eth_sendRawTransaction', [row.raw_tx]); } catch { /* déjà connue du réseau */ }
          }
        }
      } catch (e) { console.warn('Recharge FazerCards : vérification blockchain reportée :', errMsg(e)); }
      if (age > 30 * 60 * 1000) await alertOnce(row, 'FAZERCARDS : recharge longue',
        `Recharge ${row.payment_id} envoyée (tx ${row.tx_hash}) mais pas créditée depuis plus de 30 min.`);
      return { id: row.id, status: 'sent' };
    }
    return { id: row.id, status: row.status };
  }

  async function createRefill(shortfall, orders, spent) {
    const net = await bep20Network(env, fetchImpl);
    const min = Number(net.minAmountUsd) || 0, max = Number(net.maxAmountUsd) || Infinity;
    const amount = ceil2(Math.max(shortfall + MARGIN_USD, min));
    if (amount > maxRefill || amount > max) {
      await throttled('over_cap', 'FAZERCARDS : recharge au-dessus du plafond',
        `Il manque ${shortfall.toFixed(2)} $ (recharge de ${amount} $), au-dessus du plafond de ${maxRefill} $. Recharge à la main.`);
      return { ok: false, error: 'au_dessus_du_plafond', amount };
    }
    if (spent + amount > maxDaily) {
      await throttled('daily_cap', 'FAZERCARDS : plafond journalier atteint',
        `${spent.toFixed(2)} $ déjà rechargés sur 24 h, plafond ${maxDaily} $. Recharge automatique suspendue.`);
      return { ok: false, error: 'plafond_journalier', spent };
    }
    if (mode !== 'LIVE') return { ok: true, dry_run: true, would_refill_usd: amount, shortfall: Number(shortfall.toFixed(4)), orders, min_recharge_usd: min };

    // Vérification du wallet AVANT de créer la demande chez FazerCards (évite des demandes inutiles).
    try {
      const w = wallet();
      const bal = await balances(w.from);
      if (bal.usdt < parseUnits((amount + 0.5).toFixed(2))) {
        await throttled('wallet_usdt', 'FAZERCARDS : RECHARGE IMPOSSIBLE (USDT BSC insuffisant)', `Le wallet de recharge n'a pas ${amount} USDT (+0,5 de marge). Alimente le wallet.`);
        return { ok: false, error: 'usdt_insuffisant' };
      }
      if (bal.bnb < MIN_BNB_WEI) {
        await throttled('wallet_bnb', 'FAZERCARDS : RECHARGE IMPOSSIBLE (BNB manquant)', 'Le wallet de recharge n\'a pas assez de BNB pour les frais. Ajoute un peu de BNB.');
        return { ok: false, error: 'bnb_insuffisant' };
      }
    } catch (e) {
      await throttled('wallet_error', 'FAZERCARDS : wallet BSC illisible', errMsg(e));
      return { ok: false, error: 'wallet_illisible' };
    }

    const created = await one(sql`SELECT public.nova_refill_create(${amount}::numeric, ${orders}::int) AS r`);
    if (!created?.ok) return { ok: true, skipped: 'recharge_deja_active' };
    const row = { id: created.id, created_at: new Date().toISOString() };
    let payment;
    try {
      const r = await fz(env, fetchImpl, 'POST', '/payments/direct', { network: 'bep20', amount });
      payment = r.payment ?? r.data?.payment;
    } catch (e) {
      await fail(row, 'failed', 'Création de la recharge refusée : ' + errMsg(e), 'FAZERCARDS : création de recharge refusée', true);
      return { ok: false, error: 'creation_refusee' };
    }
    // Contrôles avant tout envoi (Direct Payment : seul uniqueAmount est accepté).
    const sendAmount = String(payment?.uniqueAmount ?? ''), sendNum = Number(sendAmount);
    const network = String(payment?.network || ''), address = String(payment?.address || ''), paymentId = String(payment?.id || '');
    const expiry = payment?.expiresAt ? new Date(payment.expiresAt).getTime() : NaN;
    const memo = payment?.memo;
    const problems = [];
    if (!paymentId) problems.push('identifiant paiement absent');
    if (!/bep20|bsc/i.test(network)) problems.push(`réseau inattendu (${clip(network, 20)})`);
    if (!/^0x[0-9a-fA-F]{40}$/.test(address) || !checksumOk(address)) problems.push('adresse invalide');
    if (!/^[0-9]{1,6}(\.[0-9]{1,18})?$/.test(sendAmount) || !(sendNum > 0)) problems.push('uniqueAmount invalide');
    if (sendNum < amount) problems.push('uniqueAmount inférieur au montant demandé');
    if (sendNum > maxRefill) problems.push(`uniqueAmount dépasse le plafond (${clip(sendAmount, 20)})`);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) problems.push('expiration absente ou invalide');
    if (payment?.memoRequired === true || net.memoRequired === true || (memo !== null && memo !== undefined && String(memo).trim() !== '')) problems.push('memo présent ou requis : stockage non configuré');
    if (problems.length) {
      await fail(row, 'failed', 'Recharge refusée avant envoi : ' + problems.join(', '), 'FAZERCARDS : recharge refusée par sécurité', true);
      return { ok: false, error: 'controle_securite', problems };
    }
    const set = await one(sql`SELECT public.nova_refill_created(${row.id}::uuid, ${paymentId}::text, ${address}::text, ${sendAmount}::text, ${new Date(expiry).toISOString()}::timestamptz) AS r`);
    if (!set?.ok) return { ok: false, error: 'etat_inattendu' };
    const sent = await sendUsdt({ ...row, address, send_amount: sendAmount, expires_at: new Date(expiry).toISOString(), payment_id: paymentId, status: 'created' });
    return { ok: true, refill: row.id, amount, send: sent };
  }

  const services = autoServices(env);
  const state = await one(sql`SELECT public.nova_refill_state(${services}::text[]) AS r`) || {};
  let out;
  if (state.active && ACTIVE.has(state.active.status)) out = { active: await advance(state.active) };
  else if (state.stuck) {
    await throttled('manual_review', 'FAZERCARDS : VERIFICATION MANUELLE REQUISE',
      `Recharge ${state.stuck.id} en échec malgré une transaction ${state.stuck.tx_hash}. Vérifie sur BscScan et FazerCards, puis lance SELECT public.nova_refill_review('${state.stuck.id}'); dans le SQL Editor de Neon pour reprendre les recharges automatiques.`);
    out = { blocked: true, reason: 'verification_manuelle', refill_id: state.stuck.id };
  } else if (state.last_fail_at && Date.now() - new Date(state.last_fail_at).getTime() < 15 * 60 * 1000) out = { cooldown: true };
  else {
    const needed = Number(state.needed_usd) || 0;
    if (Number(state.orders_without_cost) > 0) {
      await throttled('missing_cost', 'FAZERCARDS : coût de pack manquant',
        `${state.orders_without_cost} commande(s) en attente sans coût configuré : le besoin de recharge est peut-être sous-estimé.`, 360);
    }
    if (needed <= 0) out = { idle: true, services };
    else {
      const balance = Number((await fz(env, fetchImpl, 'GET', '/balance')).balance);
      if (!Number.isFinite(balance)) out = { ok: false, error: 'solde_illisible' };
      else {
        const shortfall = needed - balance;
        out = shortfall <= 0.0001 ? { enough: true, balance, needed }
          : { balance, needed, orders: state.orders, ...(await createRefill(shortfall, Number(state.orders) || 0, Number(state.spent_24h) || 0)) };
      }
    }
  }
  await note(out);
  return out;
}
