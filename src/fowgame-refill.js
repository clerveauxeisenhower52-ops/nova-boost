import { neon } from '@neondatabase/serverless';
import { parseKey, addressOf, checksumOk, parseUnits, transferData, signLegacyTx, toHex, fromHex } from './payout.js';
import { ntfyTopic } from './alerts.js';

// Recharge automatique du solde FowGame en USDT BEP20, sur le modèle de src/fazer-refill.js (même wallet).
// Appelée par entry-fow.js aux minutes impaires (le cron USDT / FazerCards passe aux minutes paires).
// FOW_REFILL_MODE = "DRY_RUN" (défaut : calcule, n'envoie rien) ou "LIVE".
// FOW_REFILL_MAX_USD (90) et FOW_REFILL_DAILY_MAX_USD (200).
// Secrets : FOWGAME_API_KEY (droit « Purchases ») et FAZERCARDS_WALLET_KEY.
// La transaction est signée et enregistrée AVANT l'envoi. Un échec après envoi bloque tout jusqu'à vérification :
//   UPDATE public.fowgame_refills SET reviewed = true WHERE id = '<id>';

const API = 'https://b2b.fowgame.net/api/v1';
const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955';
const RPC = 'https://bsc-dataseed.binance.org';
const MIN_BNB_WEI = 3n * 10n ** 14n;
const MIN_GAS_PRICE = 10n ** 8n;
const MAX_GAS_PRICE = 20n * 10n ** 9n;
const MAX_GAS_LIMIT = 150000n;
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

export async function sweepFowRefill(env, deps = {}) {
  const mode = String(env.FOW_REFILL_MODE || '').toUpperCase() === 'LIVE' ? 'LIVE' : 'DRY_RUN';
  const maxOne = num(env.FOW_REFILL_MAX_USD, 90), maxDay = num(env.FOW_REFILL_DAILY_MAX_USD, 200);
  const dbUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = deps.sql || (dbUrl ? neon(dbUrl) : null);
  if (!sql || !env.FOWGAME_API_KEY) return { skipped: 'not_configured' };
  const fetchImpl = deps.fetch || fetch;
  const one = async q => (await q)?.[0]?.r;
  const redact = v => {
    let s = String(v?.message || v);
    for (const secret of [env.FAZERCARDS_WALLET_KEY, env.FOWGAME_API_KEY]) if (secret) s = s.split(secret).join('[masqué]');
    return s.replace(/https?:\/\/\S+/g, '[url masquée]');
  };

  const alert = async (key, title, body) => {
    const topic = ntfyTopic(env.NTFY_TOPIC);
    if (!topic || !(await one(sql`SELECT public.nova_refill_throttle(${'fow_' + key}::text, 60) AS r`))) return;
    const tk = String(env.NTFY_TOKEN || '').trim();
    try {
      await fetchImpl(`https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent('Cash Boost - ' + title)}&priority=5&tags=warning`,
        { method: 'POST', headers: tk ? { Authorization: 'Bearer ' + tk } : {}, body: redact(body), signal: AbortSignal.timeout(10000) });
    } catch (e) { console.warn('Recharge FowGame : alerte non envoyée :', redact(e)); }
  };

  async function fow(method, path, body) {
    const res = await fetchImpl(API + path, {
      method, signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + env.FOWGAME_API_KEY, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let data = null;
    try { data = await res.json(); } catch { /* réponse vide */ }
    if (!res.ok || !data) throw new Error('FowGame ' + res.status + ' ' + (data?.code || data?.error?.code || ''));
    return data;
  }

  async function chain(method, params) {
    const res = await fetchImpl(env.BNB_RPC_URL || RPC, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error('rpc_http_' + res.status);
    const j = await res.json();
    if (j.error) throw new Error(String(j.error.message || 'rpc_error').slice(0, 200));
    return j.result;
  }

  const wallet = () => {
    const key = parseKey(env.FAZERCARDS_WALLET_KEY);
    if (!key) throw new Error('FAZERCARDS_WALLET_KEY absente ou invalide');
    return { key, from: addressOf(key).toLowerCase() };
  };

  const end = (id, status, error, noUsdtLeft) =>
    sql`SELECT public.nova_fow_refill_end(${id}::uuid, ${status}::text, ${error === null ? null : redact(error)}::text, ${noUsdtLeft}::boolean) AS r`;
  const fail = async (row, reason, noUsdtLeft) => {
    await end(row.id, 'failed', reason, noUsdtLeft);
    await alert(noUsdtLeft ? 'echec' : 'echec_apres_envoi', 'FOWGAME : recharge en échec', `${redact(reason)} (recharge ${row.id})`);
    return { id: row.id, status: 'failed', reason: redact(reason) };
  };

  // Suivi d'une recharge en cours.
  async function advance(row) {
    const age = Date.now() - new Date(row.created_at).getTime();
    if (row.status === 'creating') {
      return age > 3 * 60000 ? fail(row, 'Création interrompue, rien envoyé', true) : { id: row.id, status: 'creating' };
    }
    let request;
    try { ({ request } = await fow('GET', '/topup/usdt/' + encodeURIComponent(row.payment_id))); }
    catch (e) { console.warn('Recharge FowGame : suivi reporté :', redact(e)); }
    if (request?.status === 'credited') { await end(row.id, 'completed', null, false); return { id: row.id, status: 'completed' }; }
    try {
      const receipt = await chain('eth_getTransactionReceipt', [row.tx_hash]);
      if (receipt && receipt.status !== '0x1') return fail(row, 'Transaction échouée sur la blockchain, aucun USDT débité', true);
      if (receipt) {
        const late = Date.parse(request?.checkUntil || '') || new Date(row.expires_at).getTime() + 30 * 60000;
        if (request && request.status !== 'open' && Date.now() > late) return fail(row, `USDT envoyés (tx ${row.tx_hash}) mais non crédités : contacte le support FowGame`, false);
      } else {
        const mined = BigInt(await chain('eth_getTransactionCount', [wallet().from, 'latest']));
        if (mined > BigInt(row.nonce)) {
          if (!(await chain('eth_getTransactionReceipt', [row.tx_hash]))) return fail(row, 'Nonce pris par une autre transaction, recharge jamais partie', true);
        } else if (mode === 'LIVE' && new Date(row.expires_at).getTime() - Date.now() > 60000) {
          try { await chain('eth_sendRawTransaction', [row.raw_tx]); } catch { /* déjà connue du réseau */ }
        }
      }
    } catch (e) { console.warn('Recharge FowGame : vérification blockchain reportée :', redact(e)); }
    if (age > 30 * 60000) await alert('longue', 'FOWGAME : recharge longue', `Tx ${row.tx_hash} pas encore créditée.`);
    return { id: row.id, status: 'sent' };
  }

  async function create(shortfall, spent) {
    const amount = Math.max(1, Math.ceil((shortfall + 0.02) * 100 - 1e-9) / 100);
    if (amount > maxOne) { await alert('plafond', 'FOWGAME : plafond dépassé', `Il manque ${amount} $, plafond ${maxOne} $. Recharge à la main.`); return { error: 'plafond', amount }; }
    if (spent + amount > maxDay) { await alert('jour', 'FOWGAME : plafond journalier', `${spent} $ déjà envoyés sur 24 h, plafond ${maxDay} $.`); return { error: 'plafond_journalier', amount }; }
    if (mode !== 'LIVE') return { dry_run: true, would_refill_usd: amount };

    // Tout ce qui peut échouer côté wallet est vérifié avant de créer la demande (10 demandes par heure au maximum).
    let w, gasPrice;
    try {
      w = wallet();
      const usdt = BigInt(await chain('eth_call', [{ to: USDT_BSC, data: toHex(Uint8Array.from([...fromHex('70a08231'), ...new Uint8Array(12), ...fromHex(w.from.slice(2))])) }, 'latest']));
      const bnb = BigInt(await chain('eth_getBalance', [w.from, 'latest']));
      gasPrice = BigInt(await chain('eth_gasPrice', [])) * 12n / 10n;
      if (gasPrice < MIN_GAS_PRICE) gasPrice = MIN_GAS_PRICE;
      if (gasPrice > MAX_GAS_PRICE) return { error: 'frais_reseau' };
      const maxFee = MAX_GAS_LIMIT * gasPrice;
      if (usdt < parseUnits(amount.toFixed(2)) || bnb < (maxFee > MIN_BNB_WEI ? maxFee : MIN_BNB_WEI)) {
        await alert('wallet', 'FOWGAME : wallet insuffisant', `Il faut ${amount} USDT (BEP20) et un peu de BNB.`);
        return { error: 'wallet_insuffisant', amount };
      }
    } catch (e) { await alert('wallet_erreur', 'FOWGAME : wallet illisible', redact(e)); return { error: 'wallet_illisible' }; }

    const id = await one(sql`SELECT public.nova_fow_refill_create(${amount}::numeric) AS r`);
    if (!id) return { skipped: 'recharge_deja_active' };
    const row = { id };
    let tx;
    try {
      const { request } = await fow('POST', '/topup/usdt', { usd: amount, network: 'bep20' });
      const { networks } = await fow('GET', '/topup/usdt');
      const official = String(networks?.find(n => n.id === 'bep20')?.address || '').toLowerCase();
      const to = String(request?.address || '');
      const expires = Date.parse(request?.expiresAt || '');
      if (!request?.id || request.status !== 'open' || request.network !== 'bep20' || Number(request.usd) !== amount
        || !checksumOk(to) || !official || to.toLowerCase() !== official || [w.from, USDT_BSC].includes(to.toLowerCase())
        || !(expires - Date.now() > 3 * 60000)) return fail(row, 'Demande FowGame refusée par sécurité, rien envoyé', true);

      const data = transferData(to, parseUnits(amount.toFixed(2)));
      const gasLimit = BigInt(await chain('eth_estimateGas', [{ from: w.from, to: USDT_BSC, data: toHex(data) }])) * 13n / 10n;
      if (gasLimit > MAX_GAS_LIMIT) return fail(row, 'Frais anormaux, rien envoyé', true);
      const nonce = BigInt(await chain('eth_getTransactionCount', [w.from, 'pending']));
      tx = signLegacyTx({ nonce, gasPrice, gasLimit, to: USDT_BSC, data, chainId: 56n }, w.key);
      const saved = await one(sql`SELECT public.nova_fow_refill_signed(${id}::uuid, ${request.id}::text, ${to}::text, ${new Date(expires).toISOString()}::timestamptz, ${nonce.toString()}::bigint, ${tx.hash}::text, ${tx.raw}::text) AS r`);
      if (!saved) return { error: 'non_enregistre' };
    } catch (e) { return fail(row, 'Préparation impossible, rien envoyé : ' + redact(e), true); }
    try { await chain('eth_sendRawTransaction', [tx.raw]); }
    catch (e) { console.warn('Recharge FowGame : diffusion à vérifier au prochain passage :', redact(e)); }
    return { sent: tx.hash, amount };
  }

  const state = await one(sql`SELECT public.nova_fow_refill_state() AS r`) || {};
  if (state.active) return { mode, ...(await advance(state.active)) };
  if (state.stuck) {
    await alert('verification', 'FOWGAME : vérification requise', `Recharge ${state.stuck} en échec après envoi. Vérifie sur BscScan avant de débloquer.`);
    return { blocked: state.stuck };
  }
  const needed = Number(state.needed_usd) || 0;
  if (needed <= 0) return { idle: true };
  if (state.fazer_busy) return { waiting: 'fazercards' };
  if (state.last_fail_at && Date.now() - new Date(state.last_fail_at).getTime() < 15 * 60000) return { cooldown: true };
  const balance = await fow('GET', '/balance');
  const available = Number(balance.availableUsd);
  if (!Number.isFinite(available) || balance.paused) return { error: 'solde_illisible_ou_suspendu' };
  if (needed - available <= 0.0001) return { enough: true, needed, available };
  return { mode, needed, available, ...(await create(needed - available, Number(state.spent_24h) || 0)) };
}
