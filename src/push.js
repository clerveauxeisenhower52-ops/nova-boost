// Notifications push sur le téléphone du client (bouton « Notifications sur ce téléphone » du Compte).
// Le navigateur crée un abonnement avec la clé publique VAPID du site, puis l'abonnement est enregistré
// pour le compte connecté (/api/push/subscriptions). Le serveur envoie ensuite les alertes (dépôt crédité,
// commande livrée, remboursement…), même quand le site est fermé.
import { api, askForm } from './live.js';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

const unb64u = value => {
  const s = String(value).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0));
};

// Rend le site installable et prépare la réception des notifications.
export async function registerServiceWorker() {
  // Manifeste : nécessaire pour « Sur l'écran d'accueil » (sur iPhone, les notifications ne marchent qu'ainsi).
  if (!document.querySelector('link[rel="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest'; link.href = '/manifest.webmanifest';
    document.head.append(link);
  }
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('/sw.js'); } catch (error) { console.warn('Service worker non enregistré :', error); return null; }
}

async function currentSubscription() {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

// « on », « off », « blocked » ou « unsupported » (pour le texte de la ligne du Compte).
export async function pushState() {
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  try { return Notification.permission === 'granted' && (await currentSubscription()) ? 'on' : 'off'; } catch { return 'off'; }
}

export const PUSH_LABEL = {
  on: 'Activées sur ce téléphone · appuie pour les désactiver',
  off: 'Être prévenu quand un dépôt est crédité ou une commande livrée',
  blocked: 'Bloquées dans les réglages du navigateur',
  unsupported: 'Recevoir les alertes même quand le site est fermé'
};

export async function togglePush(auth, notify) {
  if (!supported()) {
    notify(isIos() && !isStandalone()
      ? 'Sur iPhone : ouvre Nova Boost dans Safari, touche Partager puis « Sur l’écran d’accueil ». Ouvre ensuite Nova Boost depuis l’écran d’accueil et reviens ici.'
      : 'Ce navigateur ne prend pas en charge les notifications. Essaie avec Chrome ou Safari à jour.');
    return;
  }
  const existing = await currentSubscription().catch(() => null);
  if (existing && Notification.permission === 'granted') {
    const ok = await askForm({ title: 'Notifications activées', text: 'Ce téléphone reçoit les alertes de ton compte Nova Boost. Veux-tu les désactiver ?', fields: [], submit: 'Désactiver' });
    if (!ok) return;
    await disablePush(auth);
    notify('Notifications désactivées sur ce téléphone.');
    return;
  }
  if (Notification.permission === 'denied') {
    notify('Les notifications sont bloquées pour ce site. Autorise-les dans les réglages du navigateur, puis réessaie.');
    return;
  }
  // La demande d'autorisation doit partir tout de suite après l'appui (exigence de Safari).
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') { notify('Notifications non autorisées. Tu peux réessayer quand tu veux.'); return; }
  try {
    const keyRes = await fetch('/api/push/key', { headers: { Accept: 'application/json' } });
    const key = keyRes.ok ? (await keyRes.json()).key : '';
    if (!key) { notify('Les notifications ne sont pas encore disponibles. Réessaie plus tard.'); return; }
    const reg = (await registerServiceWorker()) && (await navigator.serviceWorker.ready);
    if (!reg) throw new Error('no_service_worker');
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe().catch(() => {});
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(key) });
    const json = sub.toJSON();
    const r = await api(auth, '/api/push/subscriptions', { method: 'POST', body: { endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth } });
    if (!r.data?.ok) { await sub.unsubscribe().catch(() => {}); throw new Error(r.data?.status || 'save_failed'); }
    notify('Notifications activées. Tu seras prévenu ici dès qu’un dépôt est crédité ou qu’une commande est livrée.');
  } catch (error) {
    console.error('Activation des notifications :', error);
    notify('Impossible d’activer les notifications pour le moment. Réessaie plus tard.');
  }
}

// Retire l'abonnement de ce téléphone (aussi appelé à la déconnexion, pour qu'un autre compte
// ouvert sur le même téléphone ne reçoive pas les alertes du précédent).
export async function disablePush(auth) {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return;
  try { await api(auth, '/api/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } }); } catch { /* le serveur nettoiera à l'envoi */ }
  await sub.unsubscribe().catch(() => {});
}
