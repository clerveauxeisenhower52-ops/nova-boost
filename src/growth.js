// Parrainage, avis clients et statistiques de confiance (repris de Cash Boost, adaptés à Neon).
// Toute la logique sensible est côté serveur (fonctions SQL nova_referral_*, nova_submit_order_review,
// nova_public_stats). Ce module ne fait que l'affichage et les appels /api.
import * as live from './live.js';

const CSS = `
.nbr-hero{position:relative;overflow:hidden;margin-top:18px;padding:22px 18px;border-radius:22px;border:1px solid #2b3a55;background:radial-gradient(120% 140% at 100% 0%,#1d3d7a55 0%,transparent 55%),#10141e}
.nbr-hero small{display:block;font-size:12px;font-weight:800;letter-spacing:.12em;color:#65a2ff;text-transform:uppercase}
.nbr-code{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px;padding:14px 16px;border-radius:16px;background:#0a0d14;border:1px dashed #3b5c94}
.nbr-code strong{font-size:24px;letter-spacing:.14em;font-variant-numeric:tabular-nums;word-break:break-all}
.nbr-btn{flex:none;padding:11px 14px;border-radius:12px;border:0;background:#2f7bff;color:#fff;font:inherit;font-size:14px;font-weight:700;cursor:pointer}
.nbr-btn.ghost{background:transparent;border:1px solid #304363;color:#f8f8fb}
.nbr-btn:disabled{opacity:.55;cursor:not-allowed}
.nbr-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
.nbr-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:14px}
.nbr-grid div{padding:14px 10px;border-radius:16px;background:#10141e;border:1px solid #ffffff14;text-align:center}
.nbr-grid strong{display:block;font-size:18px}
.nbr-grid span{font-size:12px;color:#aeb4c2}
.nbr-steps{display:grid;gap:10px;margin-top:10px}
.nbr-steps div{display:flex;gap:12px;align-items:flex-start;padding:14px;border-radius:16px;background:#10141e;border:1px solid #ffffff14}
.nbr-steps b{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:#2f7bff22;color:#65a2ff;font-size:14px}
.nbr-steps p{margin:2px 0 0;font-size:14px;line-height:1.5;color:#d3d8e3}
.nbr-apply{margin-top:12px;padding:16px;border-radius:18px;background:#10141e;border:1px solid #2b3a55}
.nbr-apply label{display:block;font-size:13px;color:#aeb4c2;margin-bottom:6px}
.nbr-apply-row{display:flex;gap:10px}
.nbr-apply input{flex:1;min-width:0;padding:12px;border-radius:12px;border:1px solid #304363;background:#0a0d14;color:#fff;font:inherit;font-size:16px;text-transform:uppercase;letter-spacing:.08em}
.nbr-msg{margin-top:10px;font-size:14px;color:#d3d8e3}
.nbr-msg.error{color:#ff8a8a}.nbr-msg.success{color:#4ade80}
.nbr-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-bottom:1px solid #ffffff10}
.nbr-row small{display:block;color:#aeb4c2;font-size:12px}
.nb-review-btn{margin-top:6px;padding:7px 12px;border-radius:999px;border:1px solid #f5b94266;background:#f5b94214;color:#f5c66b;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.nb-review-done{display:inline-block;margin-top:6px;font-size:13px;color:#f5c66b}
.nbt-wrap{margin-top:26px}
.nbt-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:12px}
.nbt-stats div{padding:16px 10px;border-radius:18px;background:#10141e;border:1px solid #ffffff14;text-align:center}
.nbt-stats strong{display:block;font-size:22px}
.nbt-stats span{font-size:12px;color:#aeb4c2}
.nbt-reviews{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:12px 2px 6px}
.nbt-review{flex:0 0 78%;max-width:320px;scroll-snap-align:start;padding:16px;border-radius:18px;background:#10141e;border:1px solid #ffffff14}
.nbt-review p{margin:8px 0;font-size:14px;line-height:1.5;color:#e6e9f0}
.nbt-review small{color:#aeb4c2;font-size:12px}
.nbt-stars{color:#f5c66b;letter-spacing:2px}
.nbv-stars{display:flex;justify-content:center;gap:6px}
.nbv-stars button{width:46px;height:46px;border-radius:12px;border:1px solid #304363;background:#0a0d14;color:#56607a;font-size:26px;cursor:pointer}
.nbv-stars button.on{color:#f5c66b;border-color:#f5b94299;background:#f5b9421a}
`;
if (typeof document !== 'undefined' && !document.getElementById('nb-growth-css')) {
  const style = document.createElement('style'); style.id = 'nb-growth-css'; style.textContent = CSS; document.head.append(style);
}

const REF_MESSAGES = {
  invalid_code: 'Code de parrainage introuvable. Vérifie-le (CASH, ou ancien code NOVA, suivi de 6 caractères).',
  self: 'Tu ne peux pas utiliser ton propre code.',
  already_referred: 'Un code de parrainage est déjà associé à ton compte.',
  circular: 'Ce membre est déjà ton filleul : le parrainage croisé n’est pas permis.',
  too_late: 'Le code doit être ajouté avant ton premier dépôt.',
  unauthenticated: 'Session expirée. Reconnecte-toi.'
};
const REVIEW_MESSAGES = {
  invalid_rating: 'Choisis une note entre 1 et 5 étoiles.',
  comment_too_long: 'Le commentaire est limité à 300 caractères.',
  order_not_eligible: 'Seules les commandes livrées peuvent recevoir un avis.',
  already_reviewed: 'Tu as déjà laissé un avis pour cette commande.'
};
const stars = n => '★'.repeat(Math.max(0, Math.min(5, n))) + '☆'.repeat(5 - Math.max(0, Math.min(5, n)));

// ---------- Parrainage ----------
export const referralState = { status: 'idle', data: null, error: '', applyMsg: '', applyType: '', busy: false };

export async function loadReferral(auth) {
  referralState.status = 'loading';
  try {
    const r = await live.api(auth, '/api/referral');
    if (r.status === 200 && r.data?.ok) { referralState.data = r.data; referralState.status = 'ready'; }
    else { referralState.status = 'error'; referralState.error = live.messageFor(r.data?.status); }
  } catch (e) { console.error('Parrainage non chargé :', e); referralState.status = 'error'; referralState.error = live.messageFor('server_error'); }
}

export function referralPage(esc) {
  const s = referralState, d = s.data;
  if (s.status !== 'ready' || !d) {
    return `<div class="page-shell"><button class="deposit-back" data-go="account">‹ Retour au compte</button><div class="eyebrow">Parrainage</div><h1 class="page-title">Invite tes amis</h1><div class="nb-empty">${esc(s.status === 'error' ? s.error : 'Chargement…')}</div></div>`;
  }
  const invited = (d.invited || []).map(i => `<div class="nbr-row"><span><strong>${esc(i.name)}</strong><small>Inscrit le ${esc(live.date(i.joined_at))}</small></span><strong>+${esc(live.htg(i.bonus_htg))}</strong></div>`).join('');
  const rate = (Number(d.rate || 0.005) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  const apply = d.can_apply ? `<section class="nbr-apply"><label for="refCode">Tu as été invité ? Saisis le code de ton parrain (avant ton premier dépôt).</label><div class="nbr-apply-row"><input id="refCode" maxlength="10" autocomplete="off" placeholder="CASH······" value=""><button class="nbr-btn" id="refApply" ${s.busy ? 'disabled' : ''}>${s.busy ? '…' : 'Valider'}</button></div><div class="nbr-msg ${esc(s.applyType)}" id="refMsg" role="status" aria-live="polite" ${s.applyMsg ? '' : 'hidden'}>${esc(s.applyMsg)}</div></section>`
    : d.referred_by ? `<section class="nbr-apply"><span class="nbr-msg success">Parrain associé à ton compte : ${esc(d.referred_by)}</span></section>` : '';
  return `<div class="page-shell">
    <button class="deposit-back" data-go="account">‹ Retour au compte</button>
    <div class="eyebrow">Parrainage</div><h1 class="page-title">Invite tes amis</h1>
    <p class="sub">Partage ton code. Tu reçois ${esc(rate)} % de chaque dépôt de tes filleuls, crédité automatiquement sur ton portefeuille.</p>
    <section class="nbr-hero"><small>Ton code de parrainage</small>
      <div class="nbr-code"><strong id="refMine">${esc(d.code)}</strong><button class="nbr-btn" id="refCopy" data-code="${esc(d.code)}">Copier</button></div>
      <div class="nbr-actions"><button class="nbr-btn ghost" id="refShare" data-code="${esc(d.code)}">Partager le lien</button></div>
    </section>
    <div class="nbr-grid"><div><strong>${esc(String(d.count ?? 0))}</strong><span>Filleuls</span></div><div><strong>${esc(live.htg(d.total_bonus))}</strong><span>Bonus gagnés</span></div><div><strong>${esc(rate)} %</strong><span>Par dépôt</span></div></div>
    ${apply}
    <h2 class="section-title">Comment ça marche</h2>
    <div class="nbr-steps">
      <div><b>1</b><p>Ton ami crée son compte Cash Boost et saisit ton code dans Compte › Parrainage, avant son premier dépôt.</p></div>
      <div><b>2</b><p>À chaque dépôt MonCash ou NatCash vérifié de ton filleul, ${esc(rate)} % du montant t’est versé.</p></div>
      <div><b>3</b><p>Le bonus apparaît dans ton historique (« Bonus parrainage »). Le compte du filleul n’est jamais débité.</p></div>
    </div>
    <h2 class="section-title">Mes filleuls</h2>
    <div class="nb-list">${invited || '<div class="nb-empty">Aucun filleul pour le moment.</div>'}</div>
  </div>`;
}

export function bindReferral(app, auth, rerender) {
  const copy = async (value, btn) => {
    try { await navigator.clipboard.writeText(value); btn.textContent = 'Copié'; setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copier'; }, 1800); }
    catch { btn.textContent = 'Copie impossible'; }
  };
  app.querySelector('#refCopy')?.addEventListener('click', e => copy(e.currentTarget.dataset.code, e.currentTarget));
  app.querySelector('#refShare')?.addEventListener('click', async e => {
    const code = e.currentTarget.dataset.code;
    const url = `${location.origin}/?ref=${encodeURIComponent(code)}`;
    // Le lien est déjà dans le texte : on ne l'envoie pas aussi dans le champ « url », sinon WhatsApp l'affiche deux fois.
    const text = `Rejoins-moi sur Cash Boost avec mon code ${code} : ${url}`;
    if (navigator.share) { try { await navigator.share({ title: 'Cash Boost', text }); return; } catch { /* annulé */ } }
    copy(text, e.currentTarget);
  });
  const input = app.querySelector('#refCode');
  try { const pending = localStorage.getItem('nova_ref'); if (input && pending) input.value = pending; } catch { /* stockage indisponible */ }
  app.querySelector('#refApply')?.addEventListener('click', async () => {
    const code = (input?.value || '').replace(/\s/g, '').toUpperCase();
    if (!/^(?:NOVA|CASH)[A-HJ-NP-Z2-9]{6}$/.test(code)) { referralState.applyMsg = REF_MESSAGES.invalid_code; referralState.applyType = 'error'; rerender(); return; }
    referralState.busy = true; rerender();
    try {
      const r = await live.api(auth, '/api/referral/apply', { method: 'POST', body: { code } });
      if (r.data?.ok) { referralState.applyMsg = 'Code appliqué. Ton parrain recevra son bonus sur tes dépôts.'; referralState.applyType = 'success'; try { localStorage.removeItem('nova_ref'); } catch { /* */ } await loadReferral(auth); }
      else { referralState.applyMsg = REF_MESSAGES[r.data?.status] || live.messageFor(r.data?.status); referralState.applyType = 'error'; }
    } catch (e) { console.error(e); referralState.applyMsg = live.messageFor('server_error'); referralState.applyType = 'error'; }
    finally { referralState.busy = false; rerender(); }
  });
}

// Mémorise ?ref=CODE d'un lien d'invitation pour le proposer après inscription.
export function captureReferralFromUrl() {
  try {
    const u = new URL(location.href); const code = (u.searchParams.get('ref') || '').toUpperCase();
    if (/^(?:NOVA|CASH)[A-HJ-NP-Z2-9]{6}$/.test(code)) { localStorage.setItem('nova_ref', code); u.searchParams.delete('ref'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
  } catch { /* */ }
}
export const hasPendingReferral = () => { try { return !!localStorage.getItem('nova_ref'); } catch { return false; } };

// ---------- Avis ----------
export function reviewControl(order, esc) {
  if (order.status !== 'completed') return '';
  if (order.reviewed) return `<span class="nb-review-done" aria-label="Note ${esc(String(order.review_rating || ''))} sur 5">${stars(Number(order.review_rating) || 0)} Avis envoyé</span>`;
  return `<button class="nb-review-btn" data-review="${esc(order.id)}">★ Laisser un avis</button>`;
}

export function openReviewDialog(auth, orderId, serviceName) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px';
    const form = document.createElement('form');
    form.style.cssText = 'width:100%;max-width:400px;background:#10141e;border:1px solid #2b3a55;border-radius:18px;padding:20px;color:#fff;display:grid;gap:14px;font-family:inherit';
    const h = document.createElement('strong'); h.textContent = 'Ton avis compte'; h.style.fontSize = '19px';
    const p = document.createElement('p'); p.textContent = `Comment s’est passée ta commande${serviceName ? ` ${serviceName}` : ''} ?`; p.style.cssText = 'margin:0;color:#aeb4c2;font-size:14px';
    const starsBox = document.createElement('div'); starsBox.className = 'nbv-stars'; starsBox.setAttribute('role', 'radiogroup'); starsBox.setAttribute('aria-label', 'Note');
    let rating = 0;
    const paint = () => [...starsBox.children].forEach((b, i) => { b.classList.toggle('on', i < rating); b.setAttribute('aria-checked', String(i + 1 === rating)); });
    for (let i = 1; i <= 5; i++) { const b = document.createElement('button'); b.type = 'button'; b.textContent = '★'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', `${i} étoile${i > 1 ? 's' : ''}`); b.addEventListener('click', () => { rating = i; paint(); }); starsBox.append(b); }
    const ta = document.createElement('textarea'); ta.maxLength = 300; ta.rows = 3; ta.placeholder = 'Un commentaire (facultatif, 300 caractères max.)';
    ta.style.cssText = 'padding:12px;border-radius:12px;border:1px solid #304363;background:#0a0d14;color:#fff;font:inherit;font-size:15px;resize:vertical';
    const showLabel = document.createElement('label'); showLabel.style.cssText = 'display:flex;gap:8px;align-items:center;font-size:13px;color:#aeb4c2';
    const show = document.createElement('input'); show.type = 'checkbox'; show.checked = true; showLabel.append(show, 'Afficher mon prénom avec l’avis');
    const err = document.createElement('div'); err.style.cssText = 'color:#ff8a8a;font-size:13px;min-height:16px'; err.setAttribute('role', 'status');
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:10px';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Plus tard';
    cancel.style.cssText = 'flex:1;padding:12px;border-radius:12px;border:1px solid #304363;background:transparent;color:#fff;font-size:15px';
    const ok = document.createElement('button'); ok.type = 'submit'; ok.textContent = 'Envoyer';
    ok.style.cssText = 'flex:1;padding:12px;border-radius:12px;border:0;background:#2f7bff;color:#fff;font-weight:700;font-size:15px';
    row.append(cancel, ok); form.append(h, p, starsBox, ta, showLabel, err, row); overlay.append(form); document.body.append(overlay);
    const close = v => { document.removeEventListener('keydown', onKey); overlay.remove(); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(false); };
    document.addEventListener('keydown', onKey);
    cancel.addEventListener('click', () => close(false));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!rating) { err.textContent = REVIEW_MESSAGES.invalid_rating; return; }
      ok.disabled = true; ok.textContent = 'Envoi…';
      try {
        const r = await live.api(auth, '/api/reviews', { method: 'POST', body: { order_id: orderId, rating, comment: ta.value.trim() || null, show_name: show.checked } });
        if (r.data?.ok) { close(true); return; }
        err.textContent = REVIEW_MESSAGES[r.data?.status] || live.messageFor(r.data?.status);
      } catch (x) { console.error(x); err.textContent = live.messageFor('server_error'); }
      ok.disabled = false; ok.textContent = 'Envoyer';
    });
    starsBox.firstElementChild?.focus();
  });
}

// ---------- Statistiques publiques (accueil) ----------
export let publicStats = null;
export async function loadPublicStats() {
  try { const r = await fetch('/api/public/stats', { headers: { Accept: 'application/json' } }); if (r.ok) publicStats = await r.json(); }
  catch (e) { console.warn('Statistiques Cash Boost indisponibles :', e); }
  return publicStats;
}

export function trustSection(esc) {
  const s = publicStats;
  if (!s) return '';
  const delivered = Number(s.delivered_count) || 0, reviews = Number(s.reviews_count) || 0;
  if (!delivered && !reviews) return '';
  const avg = s.average_rating != null ? Number(s.average_rating).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : '—';
  const median = s.median_delivery_minutes != null ? (Number(s.median_delivery_minutes) < 1 ? '< 1 min' : `${Number(s.median_delivery_minutes)} min`) : '—';
  const cards = (s.recent_reviews || []).map(r => `<article class="nbt-review"><span class="nbt-stars" aria-label="${esc(String(r.rating))} sur 5">${stars(Number(r.rating))}</span><p>${esc(r.comment)}</p><small>${esc(r.name)}${r.service ? ` · ${esc(r.service)}` : ''}</small></article>`).join('');
  return `<section class="nbt-wrap"><div class="eyebrow">Ils nous font confiance</div><h2>Des commandes livrées, des clients satisfaits.</h2>
    <div class="nbt-stats"><div><strong>${esc(delivered.toLocaleString('fr-FR'))}</strong><span>Commandes livrées</span></div><div><strong>${esc(avg)}${reviews ? ' ★' : ''}</strong><span>${esc(reviews.toLocaleString('fr-FR'))} avis</span></div><div><strong>${esc(median)}</strong><span>Délai médian</span></div></div>
    ${cards ? `<div class="nbt-reviews">${cards}</div>` : ''}</section>`;
}
