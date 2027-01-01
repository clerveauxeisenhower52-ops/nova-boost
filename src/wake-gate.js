// Mode économie : la base Neon ne doit plus être réveillée chaque minute par les balayages (cron) quand rien ne se passe.
//
// Principe : une petite mémoire hors base (Cloudflare KV, liaison WAKE) retient « jusqu'à quand il peut y avoir du travail ».
//  - Une action de client qui écrit (commande, dépôt, etc.) ou le suivi d'un envoi USDT ouvre une fenêtre (par défaut 15 min).
//  - Pendant la fenêtre, les balayages tournent comme avant (chaque minute, et toutes les 2 minutes pour les USDT).
//  - Hors fenêtre, ils sont sautés, SANS toucher à la base, sauf un balayage de secours à heures fixes (par défaut
//    toutes les 30 min) qui rattrape tout ce qui aurait été oublié. Tous les balayages passent dans le même créneau,
//    pour que la base ne soit réveillée qu'une fois.
//  - En cas de doute (mode éteint, KV absent ou en panne), on balaye comme avant : on préfère consommer que retarder une livraison.
//
// Interrupteur : ECONOMY_MODE = "true" dans wrangler.jsonc (éteint par défaut). Réglages : ECONOMY_WAKE_MINUTES, ECONOMY_BACKUP_MINUTES.

const WAKE_KEY = 'wake_until';
// Durée du créneau commun : couvre une minute paire et une minute impaire.
const BACKUP_SLOT_MS = 2 * 60000;

const minutes = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const wakeWindowMs = env => minutes(env?.ECONOMY_WAKE_MINUTES, 15) * 60000;
export const backupEveryMs = env => minutes(env?.ECONOMY_BACKUP_MINUTES, 30) * 60000;

// Le mode ne s'applique que s'il est allumé ET que la mémoire KV est branchée.
export function economyEnabled(env) {
  return String(env?.ECONOMY_MODE || '').toLowerCase() === 'true' && !!env?.WAKE;
}

// Quelles requêtes indiquent qu'il peut y avoir du travail à traiter ?
// Toute écriture sur l'API, et le suivi d'un envoi USDT (même en lecture : le client attend le prochain passage).
export function wakesGate(method, path) {
  if (path.startsWith('/api/payout/')) return true;
  if (!path.startsWith('/api/')) return false;
  const m = String(method || 'GET').toUpperCase();
  return m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS';
}

// Ouvre (ou prolonge) la fenêtre. On n'écrit que si elle expire bientôt, pour rester loin des limites d'écriture de KV.
export async function touchWake(env, now = Date.now()) {
  if (!economyEnabled(env)) return;
  try {
    const win = wakeWindowMs(env);
    const current = Number(await env.WAKE.get(WAKE_KEY)) || 0;
    if (current - now > win / 2) return;
    await env.WAKE.put(WAKE_KEY, String(now + win), { expirationTtl: 3600 });
  } catch (e) {
    console.error('Mode économie : fenêtre non écrite :', e?.message || e);
  }
}

// kind : 'main', 'payout', 'stars' ou 'fowrefill' (même règle pour tous). Renvoie true si ce passage doit balayer.
export async function shouldRunSweep(env, kind, now = Date.now()) {
  if (!economyEnabled(env)) return true;
  try {
    const until = Number(await env.WAKE.get(WAKE_KEY)) || 0;
    if (until > now) return true;
    return now % backupEveryMs(env) < BACKUP_SLOT_MS;
  } catch (e) {
    console.error('Mode économie : lecture impossible, balayage normal :', e?.message || e);
    return true;
  }
}
