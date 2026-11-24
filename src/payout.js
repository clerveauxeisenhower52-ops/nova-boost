import { neon } from '@neondatabase/serverless';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';

// Envoi automatique d'USDT (BEP20, BNB Smart Chain) pour Plasma One, comme send-usdt-bnb sur Cash Boost.
// Cron dédié (toutes les 2 minutes, voir entry.js), une commande à la fois.
//
// Interrupteurs (wrangler) : PLASMA_AUTOPAY = "true" ET PLASMA_AUTOPAY_APPROVED = "true". Sinon rien ne part.
// Secret : BNB_WALLET_PRIVATE_KEY (clé privée du wallet d'envoi ; le même wallet que Cash Boost).
// Facultatif : BNB_RPC_URL (sinon le nœud public de Binance).
//
// Le wallet est partagé avec Cash Boost : deux envois au même moment peuvent prendre le même « nonce »
// (numéro d'ordre des transactions du wallet). Règles qui empêchent tout double paiement :
//   1. la transaction est signée ici, puis enregistrée en base (nonce, hash, transaction brute) AVANT d'être envoyée ;
//      si l'enregistrement échoue, rien n'est envoyé ;
//   2. ensuite seule la blockchain décide : reçu de la transaction trouvé → livrée ; annulée → remboursement ;
//      nonce déjà utilisé par une autre transaction et aucun reçu pour la nôtre → la nôtre ne passera jamais,
//      on recommence avec un nouveau nonce ; sinon on renvoie la même transaction (même hash, sans risque).
// Aucun remboursement n'est possible tant qu'une transaction enregistrée n'est pas prouvée annulée ou perdue.

const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955';
const USDT_DECIMALS = 18;
const CHAIN_ID = 56n;
const DEFAULT_RPC = 'https://bsc-dataseed.binance.org';
const GAS_RESERVE_WEI = 10n ** 15n; // 0,001 BNB minimum sur le wallet, comme Cash Boost
const MAX_GAS_PRICE = 20n * 10n ** 9n; // 20 gwei : au-delà, on attend (frais anormaux)
const MIN_GAS_PRICE = 10n ** 8n; // 0,1 gwei
const MAX_GAS_LIMIT = 150000n;
const DEFAULT_GAS_LIMIT = 100000n;
const CONFIRM_POLLS = 4, CONFIRM_POLL_MS = 3000;

// Fenêtre de précalcul réduite : le premier envoi coûte beaucoup moins de temps de calcul
// (limite de 10 ms par exécution du plan Workers gratuit).
try { secp256k1.ProjectivePoint.BASE._setWindowSize(4); } catch { /* version sans réglage : sans effet */ }

const enc = new TextEncoder();
export const toHex = bytes => '0x' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export const fromHex = hex => {
  const h = String(hex).replace(/^0x/, '');
  if (h.length % 2 || /[^0-9a-fA-F]/.test(h)) throw new Error('bad_hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const bigToBytes = n => {
  if (n < 0n) throw new Error('negative');
  if (n === 0n) return new Uint8Array(0);
  let h = n.toString(16);
  if (h.length % 2) h = '0' + h;
  return fromHex(h);
};
const pad32 = bytes => concat(new Uint8Array(32 - bytes.length), bytes);

// RLP (encodage des transactions Ethereum / BNB Smart Chain).
const rlpLength = (len, offset) => {
  if (len < 56) return Uint8Array.of(offset + len);
  const l = bigToBytes(BigInt(len));
  return concat(Uint8Array.of(offset + 55 + l.length), l);
};
export function rlp(item) {
  if (Array.isArray(item)) {
    const body = concat(...item.map(rlp));
    return concat(rlpLength(body.length, 0xc0), body);
  }
  if (item.length === 1 && item[0] < 0x80) return item;
  return concat(rlpLength(item.length, 0x80), item);
}

export function parseKey(raw) {
  const h = String(raw || '').trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(h)) return null;
  const key = fromHex(h);
  try { if (!secp256k1.utils.isValidPrivateKey(key)) return null; } catch { return null; }
  return key;
}

export const addressOf = key => toHex(keccak_256(secp256k1.getPublicKey(key, false).slice(1)).slice(-20));
// Adresse du wallet calculée une seule fois par instance du Worker (économise du temps de calcul à chaque passage).
let fromCache = { hex: '', address: '' };
const walletAddress = key => {
  const hex = toHex(key);
  if (fromCache.hex !== hex) fromCache = { hex, address: addressOf(key).toLowerCase() };
  return fromCache.address;
};

// Somme de contrôle EIP-55 (adresse en casse mixte) : vraie si correcte, ou si l'adresse est toute en minuscules / majuscules.
export function checksumOk(addr) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return false;
  const a = addr.slice(2);
  if (a === a.toLowerCase() || a === a.toUpperCase()) return true;
  const h = toHex(keccak_256(enc.encode(a.toLowerCase()))).slice(2);
  for (let i = 0; i < 40; i++) {
    if (/[a-f]/.test(a[i]) && parseInt(h[i], 16) >= 8) return false;
    if (/[A-F]/.test(a[i]) && parseInt(h[i], 16) < 8) return false;
  }
  return true;
}

// « 2.500000 » USDT → unités du jeton (18 décimales), sans passer par les nombres à virgule.
export function parseUnits(value, decimals = USDT_DECIMALS) {
  const m = /^(\d{1,12})(?:\.(\d{1,18}))?$/.exec(String(value).trim());
  if (!m) throw new Error('bad_amount');
  const frac = (m[2] || '').padEnd(decimals, '0').slice(0, decimals);
  if ((m[2] || '').slice(decimals).replace(/0/g, '')) throw new Error('bad_amount');
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac || '0');
}

export const transferData = (to, amount) =>
  concat(fromHex('a9059cbb'), pad32(fromHex(to.slice(2).toLowerCase())), pad32(bigToBytes(amount)));

// Transaction « legacy » signée avec protection de rejeu EIP-155 (chainId 56 = BNB Smart Chain).
export function signLegacyTx({ nonce, gasPrice, gasLimit, to, value = 0n, data, chainId = CHAIN_ID }, key) {
  const fields = [bigToBytes(BigInt(nonce)), bigToBytes(gasPrice), bigToBytes(gasLimit), fromHex(to), bigToBytes(value), data];
  const digest = keccak_256(rlp([...fields, bigToBytes(chainId), new Uint8Array(0), new Uint8Array(0)]));
  const sig = secp256k1.sign(digest, key); // RFC 6979, s bas
  const v = BigInt(sig.recovery) + chainId * 2n + 35n;
  const raw = rlp([...fields, bigToBytes(v), bigToBytes(sig.r), bigToBytes(sig.s)]);
  return { raw: toHex(raw), hash: toHex(keccak_256(raw)) };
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

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const call = async (sql, q) => { const rows = await q; return rows?.[0]?.r || {}; };

// Rapproche une transaction enregistrée avec la blockchain. Renvoie 'confirmed', 'reverted', 'dropped' ou 'pending'.
async function reconcile(t, ctx) {
  const { sql, chain, from } = ctx;
  const settle = async receipt => {
    if (receipt.status === '0x1') { await call(sql, sql`SELECT public.nova_payout_confirmed(${t.order_id}::uuid, ${t.tx_hash}::text) AS r`); return 'confirmed'; }
    await call(sql, sql`SELECT public.nova_payout_fail(${t.order_id}::uuid, ${'Transaction annulée par la blockchain'}::text, ${t.tx_hash}::text) AS r`);
    return 'reverted';
  };
  let receipt = await chain('eth_getTransactionReceipt', [t.tx_hash]);
  if (receipt) return settle(receipt);
  // Ordre important : nonce d'abord, reçu ensuite. Si le nonce est consommé et que notre reçu manque encore,
  // c'est une autre transaction du wallet qui l'a pris : la nôtre ne pourra jamais être minée.
  const mined = BigInt(await chain('eth_getTransactionCount', [from, 'latest']));
  if (mined > BigInt(t.nonce)) {
    receipt = await chain('eth_getTransactionReceipt', [t.tx_hash]);
    if (receipt) return settle(receipt);
    await call(sql, sql`SELECT public.nova_payout_dropped(${t.order_id}::uuid, ${t.tx_hash}::text, ${`Nonce ${t.nonce} déjà utilisé par une autre transaction du wallet`}::text) AS r`);
    return 'dropped';
  }
  // Pas encore minée : on renvoie exactement la même transaction (même hash), ce qui ne peut pas payer deux fois.
  try { await chain('eth_sendRawTransaction', [t.raw_tx]); } catch { /* déjà connue du réseau, ou nœud indisponible */ }
  return 'pending';
}

async function sendOne(n, ctx) {
  const { sql, chain, from, key, token } = ctx;
  const id = n.order_id, to = String(n.to_address || '');
  const hold = async (reason, minutes) => { await call(sql, sql`SELECT public.nova_payout_hold(${id}::uuid, ${reason}::text, ${minutes}::int) AS r`); return 'held'; };
  const fail = async reason => { await call(sql, sql`SELECT public.nova_payout_fail(${id}::uuid, ${reason}::text, ${null}::text) AS r`); return 'refunded'; };
  if (!checksumOk(to)) return fail('Adresse invalide (faute de frappe probable)');
  if (to.toLowerCase() === from || to.toLowerCase() === token) return fail('Adresse de réception refusée');
  let amount;
  try { amount = parseUnits(n.amount_usdt); } catch { return fail('Montant invalide'); }
  if (amount <= 0n) return fail('Montant invalide');
  const data = transferData(to, amount);

  let usdtBal, bnbBal, gasPrice, gasLimit, nonce;
  try {
    const balData = toHex(concat(fromHex('70a08231'), pad32(fromHex(from.slice(2)))));
    usdtBal = BigInt(await chain('eth_call', [{ to: token, data: balData }, 'latest']));
    bnbBal = BigInt(await chain('eth_getBalance', [from, 'latest']));
    gasPrice = BigInt(await chain('eth_gasPrice', []));
  } catch (e) { return hold(`Réseau BNB indisponible (${clip(e?.message, 60)})`, 5); }
  // Wallet à recharger : nouvel essai toutes les 2 min, pour que l'envoi parte vite après la recharge.
  if (usdtBal < amount) return hold('Solde USDT insuffisant sur le wallet d\'envoi', 2);
  gasPrice = gasPrice * 12n / 10n;
  if (gasPrice < MIN_GAS_PRICE) gasPrice = MIN_GAS_PRICE;
  if (gasPrice > MAX_GAS_PRICE) return hold('Frais réseau anormalement élevés', 15);
  try {
    const est = BigInt(await chain('eth_estimateGas', [{ from, to: token, data: toHex(data) }]));
    gasLimit = est * 13n / 10n;
  } catch (e) {
    if (e?.rpc) return hold(`Envoi refusé par la simulation (${clip(e.message, 60)})`, 15);
    gasLimit = DEFAULT_GAS_LIMIT;
  }
  if (gasLimit > MAX_GAS_LIMIT) return hold('Frais réseau anormalement élevés', 15);
  const fee = gasLimit * gasPrice;
  if (bnbBal < (fee > GAS_RESERVE_WEI ? fee : GAS_RESERVE_WEI)) return hold('Solde BNB insuffisant pour les frais', 2);
  try { nonce = BigInt(await chain('eth_getTransactionCount', [from, 'pending'])); }
  catch (e) { return hold(`Réseau BNB indisponible (${clip(e?.message, 60)})`, 5); }

  const tx = signLegacyTx({ nonce, gasPrice, gasLimit, to: token, data, chainId: ctx.chainId }, key);
  // Enregistrement AVANT l'envoi. Sans « ok », on n'envoie rien.
  let saved = {};
  try { saved = await call(sql, sql`SELECT public.nova_payout_signed(${id}::uuid, ${nonce.toString()}::bigint, ${tx.hash}::text, ${tx.raw}::text) AS r`); }
  catch (e) { console.error('Envoi USDT : enregistrement impossible, rien n\'est envoyé :', clip(e?.message, 120)); return 'not_saved'; }
  if (!saved.ok) return 'not_saved';
  try { await chain('eth_sendRawTransaction', [tx.raw]); }
  catch (e) { console.warn('Envoi USDT : diffusion à vérifier au prochain passage :', clip(e?.message, 120)); }
  // Attente courte du reçu (le temps d'attente réseau ne compte pas dans la limite de calcul).
  for (let i = 0; i < CONFIRM_POLLS; i++) {
    await (ctx.sleep || sleep)(CONFIRM_POLL_MS);
    let receipt = null;
    try { receipt = await chain('eth_getTransactionReceipt', [tx.hash]); } catch { continue; }
    if (receipt) return reconcile({ order_id: id, nonce: nonce.toString(), tx_hash: tx.hash, raw_tx: tx.raw }, ctx);
  }
  return 'sent';
}

// Balayage appelé par le cron dédié.
export async function sweepPayouts(env, deps = {}) {
  if (env.PLASMA_AUTOPAY !== 'true' || env.PLASMA_AUTOPAY_APPROVED !== 'true') return { skipped: 'disabled' };
  const key = parseKey(env.BNB_WALLET_PRIVATE_KEY);
  if (!key) {
    if (env.BNB_WALLET_PRIVATE_KEY) console.warn('Envoi USDT : BNB_WALLET_PRIVATE_KEY invalide (64 caractères hexadécimaux attendus)');
    return { skipped: 'no_key' };
  }
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = deps.sql || (databaseUrl ? neon(databaseUrl) : null);
  if (!sql) return { skipped: 'not_configured' };
  const fetchImpl = deps.fetch || fetch;
  const url = env.BNB_RPC_URL || DEFAULT_RPC;
  const chainId = deps.chainId ?? CHAIN_ID;
  const token = (deps.token || USDT_BSC).toLowerCase();
  const ctx = {
    sql, key, token, chainId, sleep: deps.sleep,
    from: walletAddress(key),
    chain: (method, params) => rpc(url, method, params, fetchImpl)
  };
  const work = await call(sql, sql`SELECT public.nova_payout_work(1) AS r`);
  const out = { tracked: {}, sent: {} };
  for (const t of Array.isArray(work.track) ? work.track.slice(0, 3) : []) {
    let r;
    try { r = await reconcile(t, ctx); } catch (e) { r = 'error'; console.warn('Envoi USDT : rapprochement reporté :', clip(e?.message, 120)); }
    out.tracked[r] = (out.tracked[r] || 0) + 1;
  }
  for (const n of Array.isArray(work.new) ? work.new : []) {
    let r;
    try { r = await sendOne(n, ctx); }
    catch (e) {
      r = 'error';
      console.error('Envoi USDT : erreur, la commande sera reprise :', clip(e?.message, 120));
    }
    out.sent[r] = (out.sent[r] || 0) + 1;
  }
  const busy = Object.keys(out.tracked).length || Object.keys(out.sent).length;
  return busy ? { ok: true, ...out } : { skipped: 'nothing' };
}
