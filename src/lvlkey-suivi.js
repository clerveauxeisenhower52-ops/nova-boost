// Revient chercher les commandes lvlkey pas livrées tout de suite. N'achète jamais rien.
import { neon } from '@neondatabase/serverless';
import { retrieveLostLvlOrders } from './lvlkey-retrouve.js';

const API = 'https://lvlkey.com/api/v1';
const ALERT_AFTER_MS = 10 * 60 * 1000;

// false : numéro non gardé (ex. migration 0059 absente), l'appelant signale alors la commande.
export async function saveLvlToken(sql, id, token, kind) {
  if (!token) return false;
  try { await sql`SELECT public.nova_lvl_save(${id}::uuid, ${token}, ${kind}) AS r`; return true; }
  catch (e) { console.error('lvlkey numéro non gardé :', id, e?.message || e); return false; }
}

export async function sweepLvlkeyTracking(env, fetchImpl = fetch, sqlImpl = null) {
  if (!env.LVLKEY_API_KEY) return { skipped: 'no_key' };
  const sql = sqlImpl || neon(env.BACKEND_DATABASE_URL || env.DATABASE_URL);
  try { await retrieveLostLvlOrders(env, sql, fetchImpl); }
  catch (e) { console.error('lvlkey achat perdu :', e?.message || e); }
  const jobs = (await sql`SELECT public.nova_lvl_pending() AS r`)[0]?.r || [];
  let delivered = 0;
  for (const job of jobs) {
    const id = job.order_id;
    const flag = reason => sql`SELECT public.nova_gc_flag(${id}::uuid, ${reason.slice(0, 300)}) AS r`;
    try {
      const res = await fetchImpl(API + '/orders/' + encodeURIComponent(job.token), {
        headers: { 'X-API-Key': env.LVLKEY_API_KEY }, signal: AbortSignal.timeout(25000)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok !== true) throw new Error(String(data?.error || 'HTTP ' + res.status));
      const order = data.order || {};
      const codes = (order.lines || []).flatMap(l => l.codes || []).map(c => String(c).trim()).filter(c => c && c.length <= 200);
      // lvlkey a remboursé notre solde : le client est remboursé aussi.
      if (order.status === 'refunded' && !codes.length) {
        const why = 'lvlkey a remboursé la commande';
        const r = job.kind === 'gc' ? await sql`SELECT public.nova_gc_fail(${id}::uuid, ${why}) AS r`
          : job.kind === 'bs' ? await sql`SELECT public.nova_bs_fail(${id}::uuid, ${why}) AS r`
          : job.kind === 'pubg' ? await sql`SELECT public.nova_ff_fail(${id}::uuid, ${why}) AS r` : null;
        if (r?.[0]?.r?.ok !== true) await flag('lvlkey refunded, client à rembourser : ' + job.token);
        continue;
      }
      let done = false;
      if (order.status === 'refunded') {
        // Code présent mais achat remboursé : rien n'est livré, à vérifier.
      } else if (job.kind === 'gc' && codes.length) {
        done = (await sql`SELECT public.nova_gc_complete(${id}::uuid, ${'lvl:' + id}, ${JSON.stringify(codes)}::jsonb) AS r`)[0]?.r?.ok === true;
      } else if (job.kind === 'bs' && order.status === 'delivered') {
        done = (await sql`SELECT public.nova_bs_complete(${id}::uuid, ${'lvl:' + id}) AS r`)[0]?.r?.ok === true;
      } else if (job.kind === 'pubg' && order.status === 'delivered') {
        done = (await sql`SELECT public.nova_ff_complete(${id}::uuid, ${'lvl:' + id}) AS r`)[0]?.r?.ok === true;
      }
      if (done) delivered++;
      else if (order.status === 'action_required' || Date.now() - new Date(job.created_at).getTime() > ALERT_AFTER_MS) {
        await flag('lvlkey ' + (order.status || 'statut inconnu') + ', à vérifier : ' + job.token);
      }
    } catch (e) { console.error('lvlkey suivi :', id, e?.message || e); }
  }
  return { processed: jobs.length, delivered };
}
