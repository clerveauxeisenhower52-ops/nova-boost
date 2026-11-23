import { neon } from '@neondatabase/serverless';

// Alertes admin sur téléphone (application ntfy), comme sur Cash Boost : nouvelle commande, dépôt crédité,
// demande de retrait, livraison automatique suspendue, recharge toujours en cours après 5 min.
// Le sujet ntfy est le secret NTFY_TOPIC du Worker (à garder secret : quiconque le connaît peut lire les alertes).
// Valeurs acceptées : « nom », « ntfy.sh/nom » ou « https://ntfy.sh/nom ».
// Sans NTFY_TOPIC, rien n'est envoyé. Chaque événement n'est alerté qu'une fois (voir nova_admin_alerts_claim).

const htg = v => `${Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} HTG`;
const clip = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

export function ntfyTopic(raw) {
  let topic = String(raw || '').trim();
  if (/^https?:\/\//i.test(topic)) { try { topic = new URL(topic).pathname; } catch { return ''; } }
  topic = topic.replace(/^(?:www\.)?ntfy\.sh\//i, '').replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_-]{1,64}$/.test(topic) ? topic : '';
}

// Titre, texte, priorité (1 à 5) et étiquettes ntfy pour un événement.
export function formatAlert(ev) {
  const d = ev.data || {};
  const what = [d.service, d.pack].filter(Boolean).map(x => clip(x, 60)).join(' · ');
  switch (ev.kind) {
    case 'order':
      return { title: `Nova Boost - Nouvelle commande`, body: `${what || 'Commande'} - ${htg(d.amount)}\nClient : ${clip(d.client, 40)}${d.target ? `\nID : ${clip(d.target, 20)}` : ''}`, priority: 4, tags: 'shopping_cart' };
    case 'deposit':
      return { title: `Nova Boost - Dépôt crédité`, body: `${htg(d.amount)} - ${clip(d.label, 60)}\nClient : ${clip(d.client, 40)}`, priority: 3, tags: 'moneybag' };
    case 'withdrawal':
      return { title: `Nova Boost - Demande de retrait`, body: `${htg(d.amount)} via ${clip(d.network, 20)}\nClient : ${clip(d.client, 40)}`, priority: 4, tags: 'outbox_tray' };
    case 'held':
      return { title: `Nova Boost - Livraison suspendue`, body: `${what || 'Commande'}\n${clip(d.reason, 200) || 'Raison inconnue'}`, priority: 5, tags: 'warning' };
    case 'slow':
      return { title: `Nova Boost - Recharge bloquée`, body: `${what || 'Commande'} en cours depuis plus de 5 min chez FazerCards${d.provider_reference ? ` (réf. ${clip(d.provider_reference, 40)})` : ''}. Vérifie-la sur FazerCards.`, priority: 5, tags: 'warning' };
    default:
      return null;
  }
}

async function send(topic, alert, fetchImpl) {
  // Les en-têtes HTTP n'acceptent pas les accents : le titre passe en paramètre d'URL encodé.
  const url = `https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent(alert.title)}&priority=${alert.priority}&tags=${encodeURIComponent(alert.tags)}`;
  const res = await fetchImpl(url, { method: 'POST', body: alert.body, signal: AbortSignal.timeout(10000) });
  return res.ok;
}

// Balayage appelé par le cron chaque minute.
export async function sweepAdminAlerts(env, fetchImpl = fetch, sqlImpl = null) {
  const topic = ntfyTopic(env.NTFY_TOPIC);
  if (!topic) {
    if (env.NTFY_TOPIC) console.warn('Alertes admin : NTFY_TOPIC invalide (lettres, chiffres, - et _ seulement)');
    return { skipped: 'no_topic' };
  }
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  if (!sqlImpl && !databaseUrl) return { skipped: 'not_configured' };
  const sql = sqlImpl || neon(databaseUrl);
  const rows = await sql`SELECT public.nova_admin_alerts_claim(20) AS r`;
  const events = Array.isArray(rows[0]?.r) ? rows[0].r : [];
  let sent = 0, failed = 0;
  for (const ev of events) {
    const alert = formatAlert(ev);
    if (!alert) continue;
    let ok = false;
    try { ok = await send(topic, alert, fetchImpl); } catch { ok = false; }
    if (ok) sent++;
    else {
      failed++;
      try { await sql`SELECT public.nova_admin_alerts_release(${ev.kind}::text, ${ev.ref}::uuid) AS r`; } catch { /* nouvel essai impossible */ }
    }
  }
  return events.length ? { ok: true, sent, failed } : { skipped: 'nothing' };
}
