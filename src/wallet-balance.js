import { neon } from '@neondatabase/serverless';
import { verifyBearer } from './api.js';
import { parseKey, addressOf, toHex } from './payout.js';

// Solde du portefeuille d'envoi USDT (BNB Smart Chain), réservé aux administrateurs — comme check-wallet sur Cash Boost.
//   GET /api/admin/wallet → { ok, wallets: [{ label, address, usdt, bnb, level }] }
// Lecture seule : aucune transaction n'est signée ni envoyée. Les clés privées ne quittent jamais le Worker ;
// seule l'adresse publique (visible par tous sur la blockchain) est renvoyée.

const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955';
const DEFAULT_RPC = 'https://bsc-dataseed.binance.org';
const ALERT_USDT = 20; // mêmes seuils que Cash Boost
const CRITICAL_USDT = 5;
const GAS_MIN_BNB = 0.001;
const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });

// Adresse calculée une seule fois par instance du Worker (le calcul coûte du temps processeur).
const cache = new Map();
function addressFor(raw) {
  const key = parseKey(raw);
  if (!key) return null;
  const id = toHex(key);
  if (!cache.has(id)) cache.set(id, addressOf(key).toLowerCase());
  return cache.get(id);
}

async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`rpc_http_${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(String(j.error.message || 'rpc_error').slice(0, 120));
  return j.result;
}

// Montant en unités (18 décimales) → nombre lisible à 4 décimales, sans perte sur la partie entière.
const fromUnits = v => {
  const n = !v || v === '0x' ? 0n : BigInt(v);
  const whole = n / 10n ** 18n, frac = (n % 10n ** 18n).toString().padStart(18, '0').slice(0, 4);
  return `${whole}.${frac}`;
};

async function balances(address, url) {
  const data = '0x70a08231' + address.slice(2).padStart(64, '0');
  const [usdtRaw, bnbRaw] = await Promise.all([
    rpc(url, 'eth_call', [{ to: USDT_BSC, data }, 'latest']),
    rpc(url, 'eth_getBalance', [address, 'latest'])
  ]);
  const usdt = fromUnits(usdtRaw), bnb = fromUnits(bnbRaw);
  const level = Number(usdt) < CRITICAL_USDT ? 'critical' : Number(usdt) < ALERT_USDT ? 'low' : 'ok';
  return { usdt, bnb, level, gas_low: Number(bnb) < GAS_MIN_BNB };
}

export async function handleWalletBalance(request, env) {
  if (request.method !== 'GET') return reply({ ok: false, status: 'not_found' }, 404);
  let userId;
  try { userId = await verifyBearer(request, env); }
  catch (error) { return reply({ ok: false, status: error?.code || 'unauthenticated' }, error?.status || 401); }
  if (!env.API_DATABASE_URL) return reply({ ok: false, status: 'backend_not_configured' }, 503);

  // Vérification administrateur dans la même requête SQL que l'installation de l'identité (comme /api/stock/app-store).
  const sql = neon(env.API_DATABASE_URL);
  const claims = JSON.stringify({ sub: userId });
  const authz = await sql`WITH request_claims AS MATERIALIZED (
    SELECT set_config('request.jwt.claims', ${claims}, true)
  )
  SELECT public.is_active_admin() AS is_admin
  FROM request_claims`;
  if (authz[0]?.is_admin !== true) return reply({ ok: false, status: 'forbidden' }, 403);

  const list = [];
  const payout = addressFor(env.BNB_WALLET_PRIVATE_KEY);
  if (payout) list.push({ label: 'Envoi USDT aux clients', address: payout });
  const refill = addressFor(env.FAZERCARDS_WALLET_KEY);
  if (refill && refill !== payout) list.push({ label: 'Recharge FazerCards', address: refill });
  if (!list.length) return reply({ ok: false, status: 'wallet_not_configured' }, 503);

  const url = env.BNB_RPC_URL || DEFAULT_RPC;
  const wallets = [];
  for (const w of list) {
    try { wallets.push({ ...w, ...(await balances(w.address, url)) }); }
    catch (e) { wallets.push({ ...w, error: 'network' }); console.warn('Solde wallet : réseau BNB indisponible :', String(e?.message || e).slice(0, 120)); }
  }
  if (refill && refill === payout) wallets[0].label = 'Envoi USDT aux clients et recharge FazerCards';
  return reply({ ok: true, network: 'BNB Smart Chain (BEP-20)', checked_at: new Date().toISOString(), wallets });
}
