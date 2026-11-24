// Photos des cartes de services.
// 1) Affichage : la liste { code : version } est lue une fois (/api/service-images), puis chaque carte de l'onglet
//    Services (.nbh-card[data-service]) reçoit sa photo dès qu'elle est affichée. Sans photo, la carte garde sa lettre.
// 2) Espace admin : un bouton « Photos des cartes » ouvre la liste des services. Pour chacun, l'admin choisit une
//    image ; le navigateur la recadre au centre au format 3:4, la réduit à 600 x 800 et la compresse (WebP, ou JPEG
//    si le téléphone ne sait pas faire de WebP), montre un aperçu, puis l'envoie. Le serveur vérifie le rôle admin.
import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_BASE_URL } from './config.js';
import { api, esc, messageFor } from './live.js';

const W = 600, H = 800;
const MAX_BYTES = 290 * 1024;
let versions = {};
let loaded = null;
let auth = null;
const getAuth = () => (auth ||= createAuthClient(AUTH_BASE_URL));

const CSS = `
.nbh-card.service-art.has-photo .art-symbol{display:none}
.nbh-card-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
.nbh-card.has-photo:disabled .nbh-card-img{opacity:.45}
.nbh-card .nbh-card-badge,.nbh-card .nbh-card-name{z-index:1}
.nbcp{position:fixed;inset:0;z-index:930;overflow:auto;background:var(--nb-bg,#08090d);color:var(--nb-text,#f8f8fb);padding:16px 16px calc(40px + env(safe-area-inset-bottom))}
.nbcp-in{max-width:720px;margin:0 auto;display:grid;gap:12px}
.nbcp h1{margin:0;font-size:clamp(22px,6vw,28px);font-weight:850;letter-spacing:-.6px}
.nbcp-back{justify-self:start;border:0;background:none;color:#9db5d6;font:inherit;font-size:14px;padding:6px 0;cursor:pointer}
.nbcp-note{margin:0;color:#aeb4c2;font-size:13px;line-height:1.5}
.nbcp-msg{min-height:0;font-size:13px;font-weight:600;color:#ff9db3}.nbcp-msg.good{color:#63dfbd}.nbcp-msg:empty{display:none}
.nbcp-row{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:16px;border:1px solid #2b3a55;background:#10141e}
.nbcp-thumb{flex:none;width:54px;height:72px;border-radius:10px;overflow:hidden;background:#1a2133;display:grid;place-items:center;color:#7d879b;font-size:11px;font-weight:800}
.nbcp-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.nbcp-info{flex:1;min-width:0}.nbcp-info b{display:block;font-size:14px}.nbcp-info small{color:#aeb4c2;font-size:12px}
.nbcp-acts{display:flex;flex-direction:column;gap:6px}
.nbcp-btn{border:1px solid #304363;background:#15233a;color:inherit;border-radius:10px;padding:8px 12px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
.nbcp-btn.ok{border-color:#1f8f6c;background:#123a36;color:#63dfbd}.nbcp-btn.bad{border-color:#8f2f45;background:#3a1c27;color:#ff9db3}
.nbcp-btn:disabled{opacity:.5;cursor:not-allowed}
.nbcp-pv{position:fixed;inset:0;z-index:940;background:rgba(0,0,0,.78);display:flex;align-items:center;justify-content:center;padding:16px}
.nbcp-pv-box{width:min(360px,100%);display:grid;gap:12px;padding:16px;border-radius:20px;background:#10141e;border:1px solid #2b3a55}
.nbcp-pv-card{position:relative;width:62%;justify-self:center;aspect-ratio:3/4;border-radius:18px;overflow:hidden;border:1px solid #2b3a55}
.nbcp-pv-card img{width:100%;height:100%;object-fit:cover;display:block}
.nbcp-pv-card span{position:absolute;left:0;right:0;bottom:0;padding:28px 10px 10px;background:linear-gradient(to bottom,transparent,rgba(0,0,0,.82));font-weight:800;font-size:14px}
.nbcp-pv-meta{margin:0;color:#aeb4c2;font-size:12px;text-align:center}.nbcp-pv-warn{margin:0;color:#ffcf7a;font-size:12px;text-align:center}
.nbcp-pv-acts{display:flex;gap:8px}.nbcp-pv-acts .nbcp-btn{flex:1;padding:11px}
`;
function injectStyle() {
  if (document.getElementById('nbcp-style')) return;
  const s = document.createElement('style');
  s.id = 'nbcp-style';
  s.textContent = CSS;
  document.head.append(s);
}

export const photoUrl = code => (versions[code] ? `/api/service-image/${encodeURIComponent(code)}?v=${versions[code]}` : '');

export function loadPhotos(force = false) {
  if (loaded && !force) return loaded;
  loaded = fetch('/api/service-images', force ? { cache: 'no-store' } : {})
    .then(r => (r.ok ? r.json() : { versions: {} }))
    .then(d => { versions = d && typeof d.versions === 'object' && d.versions ? d.versions : {}; paintCards(); })
    .catch(error => { console.warn('Photos des cartes indisponibles :', error); });
  return loaded;
}

// Pose (ou retire) la photo sur chaque carte affichée.
function paintCards(root = document) {
  root.querySelectorAll?.('.nbh-card[data-service]').forEach(card => {
    const url = photoUrl(card.dataset.service);
    let img = card.querySelector('.nbh-card-img');
    if (!url) { if (img) img.remove(); card.classList.remove('has-photo'); return; }
    if (img && img.getAttribute('src') === url) return;
    if (!img) {
      img = document.createElement('img');
      img.className = 'nbh-card-img';
      img.alt = '';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.onerror = () => { img.remove(); card.classList.remove('has-photo'); };
      card.prepend(img);
    }
    img.src = url;
    card.classList.add('has-photo');
  });
}

// ---- Espace admin ----
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image_illisible')); };
    img.src = url;
  });
}

const toBlob = (canvas, type, q) => new Promise(r => canvas.toBlob(b => r(b), type, q));

// Recadrage au centre au format 3:4, puis réduction à 600 x 800 et compression sous ~290 Ko.
export async function prepareCardImage(file) {
  const { img, url } = await loadImage(file);
  try {
    const sw = img.naturalWidth, sh = img.naturalHeight;
    if (!sw || !sh) throw new Error('image_illisible');
    const target = W / H;
    let cw = sw, ch = sh;
    if (sw / sh > target) cw = Math.round(sh * target); else ch = Math.round(sw / target);
    const cx = Math.round((sw - cw) / 2), cy = Math.round((sh - ch) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.fillStyle = '#10141e'; g.fillRect(0, 0, W, H);
    g.drawImage(img, cx, cy, cw, ch, 0, 0, W, H);
    let blob = null;
    for (const q of [0.85, 0.75, 0.65, 0.55, 0.45]) {
      blob = await toBlob(canvas, 'image/webp', q);
      if (!blob || blob.type !== 'image/webp') { blob = await toBlob(canvas, 'image/jpeg', q); }
      if (blob && blob.size <= MAX_BYTES) break;
    }
    if (!blob || blob.size > MAX_BYTES || !['image/webp', 'image/jpeg'].includes(blob.type)) throw new Error('image_trop_lourde');
    return { blob, small: cw < W || ch < H, source: `${sw} × ${sh}` };
  } finally { URL.revokeObjectURL(url); }
}

const blobToB64 = blob => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

function preview(name, prepared) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(prepared.blob);
    const box = document.createElement('div');
    box.className = 'nbcp-pv';
    box.innerHTML = `<div class="nbcp-pv-box" role="dialog" aria-modal="true" aria-label="Aperçu de la carte"><strong>Aperçu de la carte</strong><div class="nbcp-pv-card"><img alt="" src="${url}"><span>${esc(name)}</span></div><p class="nbcp-pv-meta">Image d’origine : ${esc(prepared.source)} px · enregistrée en 600 × 800 px · ${Math.round(prepared.blob.size / 1024)} Ko</p>${prepared.small ? '<p class="nbcp-pv-warn">Image plus petite que 600 × 800 : elle peut paraître floue.</p>' : ''}<div class="nbcp-pv-acts"><button type="button" class="nbcp-btn" data-pv="no">Annuler</button><button type="button" class="nbcp-btn ok" data-pv="yes">Enregistrer</button></div></div>`;
    document.body.append(box);
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-pv]');
      if (!b && e.target !== box) return;
      box.remove(); URL.revokeObjectURL(url);
      resolve(b?.dataset.pv === 'yes');
    });
  });
}

const MSG = {
  forbidden: 'Accès admin refusé : seul un compte « owner » ou « admin » peut changer les photos.',
  invalid_input: 'Image refusée : utilise une photo JPEG, PNG ou WebP.',
  not_found: 'Service introuvable.',
  image_illisible: 'Cette image ne peut pas être lue. Essaie une autre photo.',
  image_trop_lourde: 'Image trop lourde même après compression. Essaie une autre photo.'
};
const msgOf = code => MSG[code] || messageFor(code);

export async function openCardPhotos() {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'nbcp';
  document.body.append(root);
  const close = () => { document.removeEventListener('keydown', onKey); root.remove(); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.nbcp-pv, form')) close(); };
  document.addEventListener('keydown', onKey);
  let list = [], note = '', good = false, busy = false;
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*'; input.hidden = true;
  root.append(input);
  let target = null;

  function paint() {
    const rows = list.map(s => {
      const url = photoUrl(s.code);
      return `<div class="nbcp-row"><div class="nbcp-thumb">${url ? `<img alt="" src="${esc(url)}">` : 'Aucune'}</div><div class="nbcp-info"><b>${esc(s.name)}</b><small>${url ? 'Photo en ligne' : 'Lettre et couleurs par défaut'}</small></div><div class="nbcp-acts"><button type="button" class="nbcp-btn ok" data-pick="${esc(s.code)}" ${busy ? 'disabled' : ''}>Choisir une photo</button>${url ? `<button type="button" class="nbcp-btn bad" data-del="${esc(s.code)}" ${busy ? 'disabled' : ''}>Retirer</button>` : ''}</div></div>`;
    }).join('');
    root.querySelector('.nbcp-in')?.remove();
    root.insertAdjacentHTML('afterbegin', `<div class="nbcp-in"><button type="button" class="nbcp-back" data-close>← Retour à l’espace admin</button><h1>Photos des cartes</h1><p class="nbcp-note">Image en hauteur conseillée, au moins 600 × 800 px, sujet au centre. Elle est recadrée au format de la carte et allégée automatiquement. Évite le texte tout en bas : le nom du service y est écrit.</p><div class="nbcp-msg${good ? ' good' : ''}" role="status">${esc(note)}</div>${rows || '<p class="nbcp-note">Chargement…</p>'}</div>`);
  }

  root.addEventListener('click', async e => {
    if (e.target.closest('[data-close]')) return close();
    const pick = e.target.closest('[data-pick]');
    if (pick && !busy) { target = list.find(s => s.code === pick.dataset.pick) || null; input.value = ''; input.click(); return; }
    const del = e.target.closest('[data-del]');
    if (del && !busy) {
      const s = list.find(x => x.code === del.dataset.del);
      if (!window.confirm(`Retirer la photo de ${s?.name || 'ce service'} ? La carte reprendra sa lettre et ses couleurs.`)) return;
      busy = true; paint();
      try {
        const r = await api(getAuth(), `/api/admin/service-image/${encodeURIComponent(del.dataset.del)}`, { method: 'DELETE' });
        if (r.data?.ok) { note = 'Photo retirée.'; good = true; await loadPhotos(true); }
        else { note = msgOf(r.data?.status); good = false; }
      } catch (error) { console.error('Photo de carte :', error); note = messageFor('server_error'); good = false; }
      busy = false; paint();
    }
  });

  input.addEventListener('change', async () => {
    const file = input.files?.[0], s = target;
    if (!file || !s) return;
    busy = true; note = 'Préparation de l’image…'; good = true; paint();
    try {
      const prepared = await prepareCardImage(file);
      busy = false; note = ''; paint();
      if (!(await preview(s.name, prepared))) return;
      busy = true; note = 'Envoi de la photo…'; good = true; paint();
      const data = await blobToB64(prepared.blob);
      const r = await api(getAuth(), `/api/admin/service-image/${encodeURIComponent(s.code)}`, { method: 'POST', body: { mime: prepared.blob.type, data } });
      if (r.data?.ok) { note = `Photo de ${s.name} enregistrée.`; good = true; await loadPhotos(true); }
      else { note = msgOf(r.data?.status || (r.status === 413 ? 'image_trop_lourde' : 'server_error')); good = false; }
    } catch (error) {
      console.error('Photo de carte :', error);
      note = msgOf(error?.message || 'server_error'); good = false;
    }
    busy = false; paint();
  });

  paint();
  try {
    const [q] = await Promise.all([api(getAuth(), '/api/admin/queue'), loadPhotos(true)]);
    if (!q.data?.ok) { note = msgOf(q.data?.status); good = false; }
    list = (q.data?.services || []).map(s => ({ code: s.code, name: s.name }));
  } catch (error) { console.error('Photos des cartes :', error); note = messageFor('server_error'); good = false; }
  paint();
}

// Bouton dans l'espace admin (src/admin.js) : ajouté sous le titre « Espace admin » à chaque affichage.
function ensureAdminButton() {
  const h1 = [...document.querySelectorAll('.nba .nba-in > h1')].find(h => h.textContent.trim() === 'Espace admin');
  if (!h1 || h1.parentElement.querySelector('#nbcpOpen')) return;
  if (!h1.parentElement.querySelector('.nba-top')) return; // écran d'erreur : pas de bouton
  const card = document.createElement('div');
  card.className = 'nba-card';
  card.innerHTML = '<div class="nba-line"><div><b>Photos des cartes</b><div class="nba-meta">Ajouter ou changer l’image de chaque service (onglet Services)</div></div><button type="button" class="nba-btn ok" id="nbcpOpen">Gérer</button></div>';
  card.querySelector('#nbcpOpen').addEventListener('click', () => openCardPhotos());
  h1.after(card);
}

if (typeof document !== 'undefined') {
  injectStyle();
  loadPhotos();
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches?.('.nbh-card') || n.querySelector?.('.nbh-card')) paintCards(n.matches?.('.nbh-card') ? n.parentElement : n);
      if (n.matches?.('.nba, .nba-in, .nba-card') || n.querySelector?.('.nba-in')) ensureAdminButton();
    }
  }).observe(document.body, { childList: true, subtree: true });
}
