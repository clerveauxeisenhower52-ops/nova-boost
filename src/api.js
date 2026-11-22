/* Client API Nova Boost - routes du Worker existant */
const API_BASE = '';
let authClient = null;

/** Injecte le client Neon Auth depuis le point d'entrée de l'application. */
export function configureAuth(client) {
  authClient = client;
}

async function getAccessToken() {
  if (!authClient || typeof authClient.getSession !== 'function') {
    throw new Error('Client Neon Auth non initialisé. Recharge la page.');
  }

  const result = await authClient.getSession();
  if (result?.error) {
    throw new Error(result.error.message || 'Impossible de vérifier la session Neon.');
  }

  const data = result?.data || result;
  const session = data?.session || data;
  const token =
    session?.accessToken ||
    session?.access_token ||
    session?.token ||
    data?.accessToken ||
    data?.access_token ||
    data?.token;

  if (!token) throw new Error('Session Neon absente ou expirée. Reconnecte-toi.');
  return token;
}

async function request(path, options = {}) {
  const token = await getAccessToken();
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || 'GET',
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store'
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error || data.message || `Erreur API ${response.status}`;
    throw new Error(message);
  }
  return data;
}

const unwrap = (data, key) => data?.[key] ?? data?.r ?? data;

export async function getWallet() {
  const w = unwrap(await request('/api/wallet'), 'wallet') || {};
  return { balance: Number(w.balance_usd ?? w.balance ?? 0), currency: w.currency || 'HTG', isFrozen: Boolean(w.is_frozen), publicCode: w.public_code };
}

export async function getTransactions(limit = 50) {
  const data = await request(`/api/transactions?limit=${encodeURIComponent(limit)}`);
  return Array.isArray(data) ? data : (data.transactions || data.r?.transactions || []);
}

export async function getServices() {
  const response = await fetch(`${API_BASE}/api/services`, {
    headers: { accept: 'application/json' },
    cache: 'no-store'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `Erreur services ${response.status}`);
  return Array.isArray(data) ? data : (data.services || data.r?.services || []);
}

export async function getPacks(service) {
  const data = await request(`/api/packs?service=${encodeURIComponent(service)}`);
  return Array.isArray(data) ? data : (data.packs || data.r?.packs || []);
}

export async function getOrders(limit = 50) {
  const data = await request(`/api/orders?limit=${encodeURIComponent(limit)}`);
  return Array.isArray(data) ? data : (data.orders || data.r?.orders || []);
}

export async function getGiftCodes() {
  const data = await request('/api/gift-codes');
  return Array.isArray(data) ? data : (data.codes || data.giftCodes || data.r?.codes || []);
}

export async function getNotifications() {
  const data = await request('/api/notifications');
  return Array.isArray(data) ? data : (data.notifications || data.r?.notifications || []);
}

export async function markNotificationRead(id) {
  return request('/api/notifications/read', { method: 'POST', body: { id } });
}

export async function getPaymentRequests() {
  const data = await request('/api/payment-requests');
  return Array.isArray(data) ? data : (data.paymentRequests || data.r?.payment_requests || []);
}

export async function getWithdrawals() {
  const data = await request('/api/withdrawals');
  return Array.isArray(data) ? data : (data.withdrawals || data.r?.withdrawals || []);
}

export async function getPinStatus() {
  const data = await request('/api/pin/status');
  return data.result || data.r || data;
}

export async function setPin(pin) {
  return request('/api/pin/set', { method: 'POST', body: { pin } });
}

export async function verifyPin(pin, action = 'purchase') {
  const data = await request('/api/pin/verify', { method: 'POST', body: { pin, action } });
  return data.result || data.r || data;
}

export async function validateBloodStrikePlayer(playerId) {
  return request('/api/bloodstrike/validate', { method: 'POST', body: { player_id: playerId } });
}

export async function createPurchase(payload) {
  return request('/api/purchase', { method: 'POST', body: payload });
}

export async function createDepositSms(provider, code) {
  return request('/api/deposit/sms', { method: 'POST', body: { provider, code } });
}

export function createRequestId() {
  return window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
