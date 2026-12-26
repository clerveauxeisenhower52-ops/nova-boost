import { neon } from '@neondatabase/serverless';

// Alertes admin sur téléphone (application ntfy), comme sur Cash Boost : nouvelle commande, dépôt crédité,
// demande de retrait, livraison automatique suspendue, recharge toujours en cours après 5 min.
// Le sujet ntfy est le secret NTFY_TOPIC du Worker (à garder secret : quiconque le connaît peut lire les alertes).
// Valeurs acceptées : « nom », « ntfy.sh/nom » ou « https://ntfy.sh/nom ».
// NTFY_TOKEN (facultatif mais conseillé) : jeton d'accès d'un compte ntfy.sh (tk_…). Sans lui, ntfy.sh limite par
// adresse IP, et les Workers Cloudflare partagent leurs adresses : les envois sont souvent refusés (429).
// Sans NTFY_TOPIC, rien n'est envoyé. Chaque événement n'est alerté qu'une fois (voir nova_admin_alerts_claim).
// Diagnostic : à chaque passage, l'état (sujet présent ou non, jeton présent ou non, résultat, erreur) est noté dans
// cron_heartbeat via nova_cron_beat, si la fonction existe. Le sujet et le jeton n'y sont jamais écrits.

const htg = v => `${Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} HTG`;
const clip = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

export function ntfyTopic(raw) {
  let topic = String(raw || '').trim();
  if (/^https?:\/\//i.test(topic)) { try { topic = new URL(topic).pathname; } catch { return ''; } }
  topic = topic.replace(/^(?:www\.)?ntfy\.sh\//i, '').replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_-]{1,64}$/.test(topic) ? topic : '';
}

const ntfyToken = raw => { const t = String(raw || '').trim(); return /^tk_[A-Za-z0-9]{10,64}$/.test(t) ? t : ''; };

// Titre, texte, priorité (1 à 5) et étiquettes ntfy pour un événement.
export function formatAlert(ev) {
  const d = ev.data || {};
  const what = [d.service, d.pack].filter(Boolean).map(x => clip(x, 60)).join(' · ');
  switch (ev.kind) {
    case 'order':
      return { title: `Cash Boost - Nouvelle commande`, body: `${what || 'Commande'} - ${htg(d.amount)}\nClient : ${clip(d.client, 40)}${d.target ? `\nID : ${clip(d.target, 20)}` : ''}`, priority: 4, tags: 'shopping_cart' };
    case 'deposit':
      return { title: `Cash Boost - Dépôt crédité`, body: `${htg(d.amount)} - ${clip(d.label, 60)}\nClient : ${clip(d.client, 40)}`, priority: 3, tags: 'moneybag' };
    case 'withdrawal':
      return { title: `Cash Boost - Demande de retrait`, body: `${htg(d.amount)} via ${clip(d.network, 20)}\nClient : ${clip(d.client, 40)}`, priority: 4, tags: 'outbox_tray' };
    case 'held':
      return { title: `Cash Boost - Livraison suspendue`, body: `${what || 'Commande'}\n${clip(d.reason, 200) || 'Raison inconnue'}`, priority: 5, tags: 'warning' };
    case 'slow':
      return { title: `Cash Boost - Recharge bloquée`, body: `${what || 'Commande'} en cours depuis plus de 5 min chez FazerCards${d.provider_reference ? ` (réf. ${clip(d.provider_reference, 40)})` : ''}. Vérifie-la sur FazerCards.`, priority: 5, tags: 'warning' };
    default:
      return null;
  }
}

async function send(topic, token, alert, fetchImpl) {
  // Les en-têtes HTTP n'acceptent pas les accents : le titre passe en paramètre d'URL encodé.
  const url = `https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent(alert.title)}&priority=${alert.priority}&tags=${encodeURIComponent(alert.tags)}`;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetchImpl(url, { method: 'POST', headers, body: alert.body, signal: AbortSignal.timeout(10000) });
  return res.ok ? { ok: true } : { ok: false, status: res.status };
}

async function beat(sql, info) {
  try { await sql`SELECT public.nova_cron_beat(${JSON.stringify(info)}::jsonb) AS r`; } catch { /* diagnostic facultatif */ }
}

// Balayage appelé par le cron chaque minute.
export async function sweepAdminAlerts(env, fetchImpl = fetch, sqlImpl = null) {
  const databaseUrl = env.BACKEND_DATABASE_URL || env.DATABASE_URL;
  const sql = sqlImpl || (databaseUrl ? neon(databaseUrl) : null);
  const topic = ntfyTopic(env.NTFY_TOPIC);
  const token = ntfyToken(env.NTFY_TOKEN);
  const info = {
    topic: topic ? 'ok' : (env.NTFY_TOPIC ? 'invalid' : 'missing'),
    token: token ? 'ok' : (env.NTFY_TOKEN ? 'invalid' : 'missing'),
    db: env.BACKEND_DATABASE_URL ? 'backend' : (env.DATABASE_URL ? 'database' : 'none')
  };
  if (!topic) {
    if (env.NTFY_TOPIC) console.warn('Alertes admin : NTFY_TOPIC invalide (lettres, chiffres, - et _ seulement)');
    if (sql) await beat(sql, info);
    return { skipped: 'no_topic' };
  }
  if (!sql) return { skipped: 'not_configured' };
  let events = [];
  try {
    const rows = await sql`SELECT public.nova_admin_alerts_claim(20) AS r`;
    events = Array.isArray(rows[0]?.r) ? rows[0].r : [];
  } catch (e) {
    await beat(sql, { ...info, error: clip(e?.message || e, 200) });
    throw e;
  }
  let sent = 0, failed = 0, lastStatus = null, stop = false;
  for (const ev of events) {
    const alert = formatAlert(ev);
    if (!alert) continue;
    let r = { ok: false };
    if (!stop) {
      try { r = await send(topic, token, alert, fetchImpl); } catch (e) { r = { ok: false, status: clip(e?.message || e, 80) }; }
    }
    if (r.ok) sent++;
    else {
      failed++;
      if (!stop) lastStatus = r.status ?? null;
      // Refus pour trop d'envois : on arrête ce lot, le reste repart à la minute suivante.
      if (r.status === 429) stop = true;
      try { await sql`SELECT public.nova_admin_alerts_release(${ev.kind}::text, ${ev.ref}::uuid) AS r`; } catch { /* nouvel essai impossible */ }
    }
  }
  if (lastStatus === 429) console.warn('Alertes admin : ntfy.sh refuse les envois (429). Ajoute le secret NTFY_TOKEN (jeton de compte ntfy).');
  await beat(sql, { ...info, events: events.length, sent, failed, ntfy_status: lastStatus });
  return events.length ? { ok: true, sent, failed } : { skipped: 'nothing' };
}
