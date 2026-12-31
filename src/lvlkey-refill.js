import { neon } from '@neondatabase/serverless';
import { parseKey, addressOf, checksumOk, parseUnits, transferData, signLegacyTx, toHex, fromHex } from './payout.js';
import { ntfyTopic } from './alerts.js';

// Recharge automatique du solde lvlkey : envoi d'USDT BEP20 vers l'adresse de dépôt fixe (même wallet que FowGame).
// Comme src/fowgame-refill.js : envoie seulement ce qui manque pour les commandes en attente.
// Plafonds : MAX_ONE par envoi (le reste part à l'envoi suivant) et DAILY_MAX sur 24 h.
// Mode : LVLKEY_REFILL_MODE, sinon FOW_REFILL_MODE ("LIVE" envoie ; sinon DRY_RUN).
// Table : sql/lvlkey_refills.sql. Un envoi non crédité bloque tout jusqu'à vérification :
//   UPDATE public.lvlkey_refills SET reviewed = true WHERE id = '<id>';
export const DEPOSIT = '0xCBbb0456f2d8aEEA8A86c527C1C5e0Edb7aF00e9';
const MAX_ONE = 120, DAILY_MAX = 200;
const API = 'https://lvlkey.com/api/v1';
const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955';
const RPC = 'https://bsc-dataseed.binance.org';
const MIN_BNB_WEI = 3n * 10n ** 14n;
const MIN_GAS_PRICE = 10n ** 8n;
const MAX_GAS_PRICE = 20n * 10n ** 9n;
const MAX_GAS_LIMIT = 150000n;

export async function sweepLvlkeyRefill(env, deps = {}) {
  const dbUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = deps.sql || (dbUrl ? neon(dbUrl) : null);
  if (!sql || !env.LVLKEY_API_KEY) return { skipped: 'not_configured' };
  const fetchImpl = deps.fetch || fetch;
  const live = String(env.LVLKEY_REFILL_MODE || env.FOW_REFILL_MODE || '').toUpperCase() === 'LIVE';

  const alert = async (key, body) => {
    console.warn('Recharge lvlkey :', body);
    const topic = ntfyTopic(env.NTFY_TOPIC);
    if (!topic || !(await sql`SELECT public.nova_refill_throttle(${'lvl_' + key}::text, 60) AS r`)[0]?.r) return;
    const tk = String(env.NTFY_TOKEN || '').trim();
    try {
      await fetchImpl(`https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent('Nova Boost - lvlkey')}&priority=5&tags=warning`,
        { method: 'POST', headers: tk ? { Authorization: 'Bearer ' + tk } : {}, body, signal: AbortSignal.timeout(10000) });
    } catch { /* alerte non envoyée */ }
  };

  async function lvl(path) {
    const res = await fetchImpl(API + path, { headers: { 'X-API-Key': env.LVLKEY_API_KEY }, signal: AbortSignal.timeout(20000) });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok !== true) throw new Error('lvlkey ' + res.status);
    return data;
  }

  async function chain(method, params) {
    const res = await fetchImpl(env.BNB_RPC_URL || RPC, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error('rpc_http_' + res.status);
    const j = await res.json();
    if (j.error) throw new Error('rpc_error');
    return j.result;
  }

  const wallet = () => {
    const key = parseKey(env.FAZERCARDS_WALLET_KEY);
    if (!key) throw new Error('FAZERCARDS_WALLET_KEY absente ou invalide');
    return { key, from: addressOf(key).toLowerCase() };
  };

  const end = (id, status, error, reviewed) =>
    sql`UPDATE public.lvlkey_refills SET status = ${status}, error = ${error}, reviewed = ${reviewed}, updated_at = now() WHERE id = ${id}::uuid AND status IN ('sending','sent')`;

  async function advance(row) {
    const age = Date.now() - new Date(row.created_at).getTime();
    if (row.status === 'sending') {
      if (age > 3 * 60000) await end(row.id, 'failed', 'Création interrompue, rien envoyé', true);
      return { status: 'sending' };
    }
    const receipt = await chain('eth_getTransactionReceipt', [row.tx_hash]);
    if (receipt && receipt.status !== '0x1') {
      await end(row.id, 'failed', 'Transaction échouée, aucun USDT débité', true);
      return { status: 'failed' };
    }
    if (receipt) {
      // Crédité si solde actuel + achats depuis l'envoi couvrent l'ancien solde + le dépôt.
      const balance = Number((await lvl('/balance')).balance);
      const spent = ((await lvl('/orders')).orders || [])
        .filter(o => Date.parse(o.created_at) >= new Date(row.created_at).getTime())
        .reduce((s, o) => s + (Number(o.total) || 0), 0);
      if (balance + spent >= Number(row.balance_before) + Number(row.amount) - 0.01) {
        await end(row.id, 'completed', null, true);
        // L'argent est là : les commandes en attente repartent sans attendre les 2 minutes (migration 0073).
        try { await sql`SELECT public.nova_lvl_release() AS r`; }
        catch (e) { if (e?.code !== '42883') console.error('lvlkey commandes non relancées :', e?.message || e); }
        return { status: 'completed' };
      }
      if (age > 60 * 60000) {
        await end(row.id, 'failed', 'USDT envoyés mais non crédités', false);
        await alert('echec', `USDT envoyés (tx ${row.tx_hash}) mais non crédités : contacte lvlkey.`);
      }
      return { status: 'sent' };
    }
    const mined = BigInt(await chain('eth_getTransactionCount', [wallet().from, 'latest']));
    if (mined > BigInt(row.nonce)) {
      if (!(await chain('eth_getTransactionReceipt', [row.tx_hash]))) await end(row.id, 'failed', 'Nonce pris, recharge jamais partie', true);
    } else if (live) {
      try { await chain('eth_sendRawTransaction', [row.raw_tx]); } catch { /* déjà connue */ }
    }
    return { status: 'sent' };
  }

  const active = (await sql`SELECT * FROM public.lvlkey_refills WHERE status IN ('sending','sent') OR (status = 'failed' AND NOT reviewed) LIMIT 1`)[0];
  if (active?.status === 'failed') {
    await alert('verification', `Recharge ${active.id} à vérifier sur BscScan avant de débloquer.`);
    return { blocked: active.id };
  }
  if (active) return advance(active);
  if (deps.confirmOnly) return { idle: true };

  const needed = Number((await sql`SELECT public.nova_lvl_needed() AS r`)[0]?.r) || 0;
  if (needed <= 0) return { idle: true };
  const balance = Number((await lvl('/balance')).balance);
  if (!Number.isFinite(balance)) return { error: 'solde_illisible' };
  if (needed - balance <= 0.0001) return { enough: true };
  // Même calcul que FowGame : le manque, 1 $ au minimum.
  const missing = Math.max(1, Math.ceil((needed - balance + 0.02) * 100 - 1e-9) / 100);
  const recent = (await sql`SELECT
    coalesce(sum(amount) FILTER (WHERE tx_hash IS NOT NULL AND created_at > now() - interval '24 hours'), 0) AS spent,
    coalesce(bool_or(status = 'failed' AND updated_at > now() - interval '15 minutes'), false) AS cooldown
    FROM public.lvlkey_refills`)[0];
  if (recent.cooldown) return { cooldown: true };
  const left = Math.floor((DAILY_MAX - Number(recent.spent || 0)) * 100 + 1e-9) / 100;
  if (left < 1) { await alert('jour', `Plafond de ${DAILY_MAX} $ par 24 h atteint.`); return { error: 'plafond_journalier' }; }
  const amount = Math.min(missing, MAX_ONE, left);
  const other = (await sql`SELECT public.nova_fow_refill_state() AS r`)[0]?.r || {};
  if (other.active || other.fazer_busy) return { waiting: true };
  if (!live) return { dry_run: true, would_refill_usd: amount };

  if (!checksumOk(DEPOSIT)) return { error: 'adresse_invalide' };
  const w = wallet();
  const usdt = BigInt(await chain('eth_call', [{ to: USDT_BSC, data: toHex(Uint8Array.from([...fromHex('70a08231'), ...new Uint8Array(12), ...fromHex(w.from.slice(2))])) }, 'latest']));
  const bnb = BigInt(await chain('eth_getBalance', [w.from, 'latest']));
  let gasPrice = BigInt(await chain('eth_gasPrice', [])) * 12n / 10n;
  if (gasPrice < MIN_GAS_PRICE) gasPrice = MIN_GAS_PRICE;
  if (gasPrice > MAX_GAS_PRICE) return { error: 'frais_reseau' };
  const value = parseUnits(amount.toFixed(2));
  const maxFee = MAX_GAS_LIMIT * gasPrice;
  if (usdt < value || bnb < (maxFee > MIN_BNB_WEI ? maxFee : MIN_BNB_WEI)) {
    await alert('wallet', `Wallet insuffisant : il faut ${amount} USDT (BEP20) et un peu de BNB.`);
    return { error: 'wallet_insuffisant' };
  }

  // Un index unique empêche deux recharges en même temps.
  const id = (await sql`INSERT INTO public.lvlkey_refills (amount, balance_before) VALUES (${amount}, ${balance}) ON CONFLICT DO NOTHING RETURNING id`)[0]?.id;
  if (!id) return { skipped: 'recharge_deja_active' };
  let tx;
  try {
    const data = transferData(DEPOSIT, value);
    const gasLimit = BigInt(await chain('eth_estimateGas', [{ from: w.from, to: USDT_BSC, data: toHex(data) }])) * 13n / 10n;
    if (gasLimit > MAX_GAS_LIMIT) throw new Error('frais anormaux');
    const nonce = BigInt(await chain('eth_getTransactionCount', [w.from, 'pending']));
    tx = signLegacyTx({ nonce, gasPrice, gasLimit, to: USDT_BSC, data, chainId: 56n }, w.key);
    // Enregistrée AVANT l'envoi.
    const saved = await sql`UPDATE public.lvlkey_refills SET status = 'sent', nonce = ${nonce.toString()}::bigint, tx_hash = ${tx.hash}, raw_tx = ${tx.raw}, updated_at = now() WHERE id = ${id}::uuid AND status = 'sending' RETURNING id`;
    if (!saved.length) return { error: 'non_enregistre' };
  } catch {
    await end(id, 'failed', 'Préparation impossible, rien envoyé', true);
    return { error: 'preparation' };
  }
  try { await chain('eth_sendRawTransaction', [tx.raw]); }
  catch { console.warn('Recharge lvlkey : diffusion à vérifier au prochain passage'); }
  return { sent: tx.hash, amount };
}
