// Refus passagers de lvlkey à l'achat : 402 (solde insuffisant) et 429 (trop de requêtes). Rien n'est débité :
// la commande repasse en attente au lieu d'être remboursée, et sera rachetée avec la même référence (client_ref).
export const isTemporary = status => status === 402 || status === 429;

// false : commande non remise en attente (migration 0074 absente ou état inattendu), l'appelant garde l'ancien comportement.
export async function retryLater(sql, id, status) {
  const reason = status === 402 ? 'Solde lvlkey insuffisant' : 'lvlkey : trop de requêtes, nouvel essai';
  try { return (await sql`SELECT public.nova_lvl_retry(${id}::uuid, ${reason}) AS r`)[0]?.r === true; }
  catch (e) { console.error('lvlkey nouvel essai impossible :', id, e?.message || e); return false; }
}
