/* Client API Nova Boost - routes du Worker existant */
const API_BASE = '';

async function getAccessToken() {
  const session = await auth.getSession();
  const data = session?.data || session;
  const token = data?.session?.accessToken || data?.session?.access_token || data?.accessToken || data?.access_token;
  if (!token) throw new Error('Session Neon absente. Reconnecte-toi.');
  return token;
}

async function request(path, options = {}) {
  const token = await getAccessToken();
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || 'GET',
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
      ...(options.body ? { 'content-type': 'application/json' } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `Erreur API ${response.status}`);
  return data;
}

const unwrap = (data, key) => data?.[key] ?? data?.r ?? data;

export async function getWallet() {
  const w = unwrap(await request('/api/wallet'), 'wallet') || {};
  return { balance: Number(w.balance_usd ?? w.balance ?? 0), currency: w.currency || 'HTG', isFrozen: Boolean(w.is_frozen), publicCode: w.public_code };
}

export async function getTransactions(limit = 50) {
  const data = await request(`/api/transactions?limit=${limit}`);
  return Array.isArray(data) ? data : (data.transactions || data.r?.transactions || []);
}

export async function getServices() {
  const data = await request('/api/services');
  return Array.isArray(data) ? data : (data.services || data.r?.services || []);
}

export async function getPacks(service) {
  const data = await request(`/api/packs?service=${encodeURIComponent(service)}`);
  return Array.isArray(data) ? data : (data.packs || data.r?.packs || []);
}

export async function getOrders(limit = 50) {
  const data = await request(`/api/orders?limit=${limit}`);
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

export async function createPurchase(payload) {
  return request('/api/purchase', { method: 'POST', body: payload });
}

export async function createDepositSms(provider, code) {
  return request('/api/deposit/sms', { method: 'POST', body: { provider, code } });
}

export function createRequestId() {
  return window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
