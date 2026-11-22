/* Client API Nova Boost - routes du Worker existant */
const API_BASE = '';

let authClient = null;

export function configureAuth(client) {
  if (!client || typeof client.getSession !== 'function') {
    throw new TypeError('Client Neon Auth invalide.');
  }
  authClient = client;
}

async function getAccessToken() {
  if (!authClient) throw new Error('Authentification Neon non initialisée. Recharge la page.');
  const result = await authClient.getSession();
  if (result?.error) throw new Error(result.error.message || 'Session Neon indisponible.');
  const data = result?.data ?? result;
  const session = data?.session ?? data?.data?.session ?? null;
  const token = session?.accessToken
    || session?.access_token
    || data?.accessToken
    || data?.access_token
    || data?.token;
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
  const items = data?.items ?? data?.r?.items ?? data?.orders ?? data?.r?.orders ?? data;
  return Array.isArray(items) ? items : [];
}

export async function getGiftCodes() {
  const data = await request('/api/gift-codes');
  const items = data?.items ?? data?.r?.items ?? data?.codes ?? data?.giftCodes ?? data?.r?.codes ?? data;
  if (!Array.isArray(items)) return [];
  return items.flatMap(item => {
    if (Array.isArray(item?.codes)) {
      return item.codes.map(code => ({
        order_id: item.order_id,
        service_name: item.service_name,
        created_at: item.created_at,
        code: String(code)
      }));
    }
    return item?.code == null ? [] : [item];
  });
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
